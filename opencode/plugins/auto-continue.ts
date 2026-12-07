import { join } from "node:path";
import { homedir } from "node:os";
import { readFile } from "node:fs/promises";
import type { Plugin } from "@opencode/plugin";
import * as core from "./core/auto-continue-core.js";
import { eventSessionID, isLocalEvent } from "./core/events.js";

// Plugin: retoma automaticamente uma sessão do Loop Development quando ela fica
// idle com um plano aprovado e ainda há trabalho. É opt-in: o projeto e o plano
// têm de ter `auto_continue: true`. Sem essa configuração o plugin é inerte.
//
// A decisão vive em core/auto-continue-core.js (puro e testável). Este ficheiro
// só lê o estado, mantém forms/permissões pendentes e envia a mensagem sintética.
//
// Config global opcional em ~/.config/opencode/auto-continue.jsonc:
//   { "enabled": true, "agents": ["loop-development"],
//     "cooldownMs": 2000, "maxNoProgress": 3, "debug": false }

const STORAGE_KEY = "sessions";

function configDir() {
  if (process.env.OPENCODE_CONFIG_DIR) return process.env.OPENCODE_CONFIG_DIR;
  if (process.env.XDG_CONFIG_HOME) return join(process.env.XDG_CONFIG_HOME, "opencode");
  return join(homedir(), ".config", "opencode");
}

const CONFIG_FILE = join(configDir(), "auto-continue.jsonc");

async function readJson(file: string) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return null;
  }
}

async function readConfig() {
  try {
    return core.parseConfig(await readFile(CONFIG_FILE, "utf8"));
  } catch {
    return core.defaultConfig();
  }
}

async function readProjectState(directory: string) {
  return readJson(join(directory, ".loop-development", "state.json"));
}

async function readPlanState(directory: string, planId: string) {
  return readJson(join(directory, ".loop-development", "plans", planId, "state.json"));
}

const plugin: Plugin.Plugin = {
  id: "loop-development.auto-continue",

  async setup(ctx) {
    const config = await readConfig();
    if (config.debug) console.error(`[auto-continue] config: ${JSON.stringify(config)}`);

    const directory = ctx.location.directory;
    const agentsBySession = new Map<string, string>();
    const pendingForms = new Set<string>();
    const pendingPermissions = new Set<string>();

    await ctx.session.hook("context", (event) => {
      if (event.sessionID && event.agent) agentsBySession.set(event.sessionID, event.agent);
    });

    const readState = async () => {
      try {
        return core.normalizeState(await ctx.storage.get(STORAGE_KEY));
      } catch {
        return core.emptyState();
      }
    };

    const controller = new AbortController();
    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({ signal: controller.signal })) {
          try {
            if (!isLocalEvent(event, directory)) continue;
            const sessionID = eventSessionID(event);
            if (!sessionID) continue;

            if (event.type === "form.created") {
              pendingForms.add(sessionID);
              continue;
            }
            if (event.type === "form.replied" || event.type === "form.cancelled") {
              pendingForms.delete(sessionID);
              continue;
            }
            if (event.type === "permission.asked") {
              pendingPermissions.add(sessionID);
              continue;
            }
            if (event.type === "permission.replied") {
              pendingPermissions.delete(sessionID);
              continue;
            }
            if (event.type !== "session.idle") continue;

            const info = await ctx.session.get({ sessionID });
            const agent = info?.agent ?? agentsBySession.get(sessionID) ?? "";
            if (!config.agents.includes(agent)) continue;

            const projectState = await readProjectState(directory);
            const planId = core.activePlanId(projectState);
            const planState = planId ? await readPlanState(directory, planId) : null;
            const pluginState = await readState();

            const decision = core.evaluateAutoContinue({
              config,
              agent,
              session: {
                id: info?.id ?? sessionID,
                parentID: info?.parentID,
                outcome: info?.outcome,
              },
              projectState,
              planState,
              pluginState,
              pendingForm: pendingForms.has(sessionID),
              pendingPermission: pendingPermissions.has(sessionID),
            });

            if (config.debug) {
              console.error(
                `[auto-continue] ${sessionID} agent=${agent} plan=${planId ?? "-"} action=${decision.action} reason=${decision.reason}`,
              );
            }

            if (decision.action === "continue" || decision.action === "guard") {
              if (typeof ctx.session.synthetic !== "function") {
                if (config.debug) console.error("[auto-continue] session.synthetic indisponível; a ignorar");
                continue;
              }
              await ctx.session.synthetic({
                sessionID,
                text: decision.message ?? "",
                delivery: "queue",
                resume: true,
              });
            }

            await ctx.storage.set(STORAGE_KEY, decision.state as unknown as Parameters<typeof ctx.storage.set>[1]);
          } catch (err) {
            if (config.debug) console.error("[auto-continue] evento:", err);
          }
        }
      } catch (err) {
        if (config.debug) console.error("[auto-continue] stream:", err);
      }
    })();

    return () => controller.abort();
  },
};

export default plugin;
