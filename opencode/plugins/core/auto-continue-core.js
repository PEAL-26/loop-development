// Lógica pura e testável do plugin de auto-continuação. Sem I/O e sem
// dependências do opencode: o wrapper em auto-continue.ts lê os ficheiros e o
// stream de eventos e delega aqui a decisão.
import { parseJson } from "./jsonc.js";

export const AUTO_CONTINUE_PHASES = ["execute", "verify", "review"];
export const AUTO_CONTINUE_PHASES_LABEL = AUTO_CONTINUE_PHASES.join(", ");

export function defaultConfig() {
  return {
    enabled: true,
    agents: ["loop-development"],
    cooldownMs: 2000,
    maxNoProgress: 3,
    debug: false,
  };
}

function positiveInteger(value, fallback) {
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

export function mergeConfig(partial) {
  const base = defaultConfig();
  const incoming = partial && typeof partial === "object" ? partial : {};
  const agents = Array.isArray(incoming.agents)
    ? incoming.agents.filter((agent) => typeof agent === "string" && agent.length > 0)
    : base.agents;
  return {
    enabled: typeof incoming.enabled === "boolean" ? incoming.enabled : base.enabled,
    agents: agents.length > 0 ? agents : base.agents,
    cooldownMs: Number.isInteger(incoming.cooldownMs) && incoming.cooldownMs >= 0 ? incoming.cooldownMs : base.cooldownMs,
    maxNoProgress: positiveInteger(incoming.maxNoProgress, base.maxNoProgress),
    debug: typeof incoming.debug === "boolean" ? incoming.debug : base.debug,
  };
}

export function parseConfig(text) {
  try {
    return mergeConfig(parseJson(text));
  } catch {
    return defaultConfig();
  }
}

export function activePlanId(state) {
  if (!state || typeof state !== "object") return null;
  const value = state.active_plan ?? state.activePlan ?? null;
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function normalizePlanState(value) {
  const state = value && typeof value === "object" ? value : {};
  return {
    phase: typeof state.phase === "string" ? state.phase : null,
    autoContinue: state.auto_continue === true,
    stop: state.stop ?? null,
    tasksApprovedAt: state.tasks_approved_at ?? null,
    currentTask: state.current_task ?? null,
    tasksDone: Array.isArray(state.tasks_done) ? state.tasks_done.length : 0,
    tasksPending: Array.isArray(state.tasks_pending) ? state.tasks_pending.length : 0,
    lastUpdated: state.last_updated ?? null,
  };
}

export function progressKey(planId, planState) {
  const plan = normalizePlanState(planState);
  return `${planId ?? "no-plan"}:${plan.phase ?? "no-phase"}:${plan.currentTask ?? "-"}:${plan.tasksDone}`;
}

export function emptyState() {
  return { version: 1, sessions: {} };
}

export function normalizeState(value) {
  if (value == null || typeof value !== "object") return emptyState();
  const sessions = value.sessions != null && typeof value.sessions === "object" ? { ...value.sessions } : {};
  return { version: 1, sessions };
}

function withSession(state, sessionID, session) {
  const base = normalizeState(state);
  return {
    version: 1,
    sessions: { ...base.sessions, [sessionID]: session },
  };
}

function skip(reason, state) {
  return { action: "skip", reason, message: null, state: normalizeState(state) };
}

export function buildContinueMessage(planId, planState) {
  const plan = normalizePlanState(planState);
  const target = plan.currentTask ?? (plan.phase === "execute" ? "próxima tarefa pendente" : "verificação final");
  return [
    `RETOMA AUTOMÁTICA do plano ativo \`${planId}\` (fase \`${plan.phase}\`, ${target}).`,
    "Lê o estado persistido em `.loop-development/` e continua exatamente de onde ficaste.",
    "Não é um pedido novo: não repitas o Intake, o Grill-Me, a aprovação do plano nem a geração de tarefas.",
    "Não peças confirmação.",
    "Se encontrares um bloqueio real, regista `stop` via state-manager (`AÇÃO: set-stop`) e termina.",
  ].join(" ");
}

export function buildGuardMessage(count) {
  const limit = positiveInteger(count, 3);
  return [
    `A auto-continuação foi suspensa após ${limit} retomas sem progresso.`,
    `Regista \`stop: { kind: "blocker", reason: "sem progresso após ${limit} retomas automáticas" }\` via state-manager (\`AÇÃO: set-stop\`),`,
    "não peças confirmação e termina com um resumo do que falta.",
  ].join(" ");
}

/**
 * @typedef {Object} AutoContinueSession
 * @property {string} id
 * @property {string | null | undefined} [parentID]
 * @property {string | undefined} [outcome]
 */

/**
 * @typedef {Object} AutoContinueInput
 * @property {unknown} [config]
 * @property {string} [agent]
 * @property {AutoContinueSession | null} [session]
 * @property {Record<string, unknown> | null} [projectState]
 * @property {Record<string, unknown> | null} [planState]
 * @property {unknown} [pluginState]
 * @property {number} [now]
 * @property {boolean} [pendingForm]
 * @property {boolean} [pendingPermission]
 */

/**
 * @param {AutoContinueInput} [input]
 * @returns {{ action: string, reason: string, message: string | null, state: Record<string, unknown> }}
 */
export function evaluateAutoContinue({
  config,
  agent,
  session,
  projectState,
  planState,
  pluginState,
  now = Date.now(),
  pendingForm = false,
  pendingPermission = false,
} = {}) {
  const cfg = mergeConfig(config);

  if (!cfg.enabled) return skip("disabled", pluginState);
  if (!cfg.agents.includes(agent)) return skip("agent", pluginState);
  if (!session || typeof session !== "object" || typeof session.id !== "string" || session.id.length === 0) {
    return skip("no-session", pluginState);
  }
  if (session.parentID) return skip("child-session", pluginState);
  if (session.outcome !== "succeeded") return skip("outcome", pluginState);

  const planId = activePlanId(projectState);
  if (!planId) return skip("no-plan", pluginState);
  if (projectState.auto_continue !== true) return skip("project-disabled", pluginState);

  const plan = normalizePlanState(planState);
  if (!plan.autoContinue) return skip("plan-disabled", pluginState);
  if (plan.stop != null) return skip("stopped", pluginState);
  if (!AUTO_CONTINUE_PHASES.includes(plan.phase)) return skip("phase", pluginState);
  if (!plan.tasksApprovedAt) return skip("not-approved", pluginState);
  if (pendingForm) return skip("pending-form", pluginState);
  if (pendingPermission) return skip("pending-permission", pluginState);

  const state = normalizeState(pluginState);
  const previous = state.sessions[session.id] ?? {
    progressKey: null,
    noProgress: 0,
    lastContinueAt: 0,
    guardTripped: false,
  };
  const key = progressKey(planId, planState);
  const progressChanged = previous.progressKey !== key;
  const noProgress = progressChanged ? 0 : Number(previous.noProgress) || 0;
  const lastContinueAt = Number(previous.lastContinueAt) || 0;
  const guardTripped = progressChanged ? false : previous.guardTripped === true;
  const baseSession = {
    planId,
    progressKey: key,
    noProgress,
    lastContinueAt,
    guardTripped,
  };

  if (guardTripped) {
    return skip("guard-tripped", withSession(state, session.id, baseSession));
  }

  if (now - lastContinueAt < cfg.cooldownMs) {
    return skip("cooldown", withSession(state, session.id, baseSession));
  }

  if (noProgress >= cfg.maxNoProgress) {
    const next = withSession(state, session.id, {
      ...baseSession,
      guardTripped: true,
      lastContinueAt: now,
    });
    return {
      action: "guard",
      reason: "no-progress",
      message: buildGuardMessage(cfg.maxNoProgress),
      state: next,
    };
  }

  const next = withSession(state, session.id, {
    ...baseSession,
    noProgress: noProgress + 1,
    lastContinueAt: now,
  });
  return {
    action: "continue",
    reason: progressChanged ? "progress" : "retry",
    message: buildContinueMessage(planId, planState),
    state: next,
  };
}
