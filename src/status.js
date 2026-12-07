import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { resolveConfigDir } from "./config-dir.js";
import { loadManifest } from "./manifest.js";
import { findConfigFile, parseConfig, getPath } from "./merge-config.js";
import { readPackageJson } from "./install.js";
import { countMdFiles } from "./util.js";
import { loadAllowedFolders } from "./access.js";
import { inspectSkill, SKILL_NAME } from "./skills.js";

export async function getStatus({ configDir, projectDir = process.cwd() } = {}) {
  const dir = resolveConfigDir(configDir);
  const manifest = await loadManifest(dir);
  const pkg = await readPackageJson();

  const agentsDir = join(dir, "agents");
  const commandsDir = join(dir, "commands");
  const agents = existsSync(agentsDir) ? await countMdFiles(agentsDir) : 0;
  const commands = existsSync(commandsDir) ? await countMdFiles(commandsDir) : 0;

  const configFile = findConfigFile(dir);
  let configEntries = null;
  let legacyKeys = [];
  if (existsSync(configFile)) {
    try {
      const config = parseConfig(await readFile(configFile, "utf8"));
      // Permissões V2 são uma lista ordenada; as regras do orquestrador sobre
      // subagents é o que interessa para dizer se o config está povoado.
      const rules = config?.agents?.["loop-development"]?.permissions;
      const managed = (manifest.configAdded?.length ?? 0) + (manifest.configConflicts?.length ?? 0);
      configEntries =
        managed > 0
          ? managed
          : Array.isArray(rules)
            ? rules.filter((r) => r?.action === "subagent").length
            : 0;
      if (config?.agent != null) legacyKeys.push("agent");
      if (config?.permission != null) legacyKeys.push("permission");
    } catch {
      configEntries = "erro de leitura";
    }
  }

  const stateFile = join(projectDir, ".loop-development", "state.json");
  let projectState = null;
  if (existsSync(stateFile)) {
    try {
      const state = JSON.parse(await readFile(stateFile, "utf8"));
      projectState = {
        activePlan: state.active_plan ?? null,
        plans: Array.isArray(state.plans) ? state.plans : [],
        minCoverage: state.min_coverage ?? null,
        defaultMode: state.default_mode === "simple" ? "simple" : "complete",
        autoContinue: state.auto_continue === true,
        maxFixAttempts: Number.isInteger(state.max_fix_attempts) ? state.max_fix_attempts : 3,
        version: state.version ?? null,
        parent: state.parent ?? null,
        children: Array.isArray(state.children) ? state.children : [],
      };
    } catch {
      projectState = "erro de leitura";
    }
  }

  let allowedFolders = 0;
  if (projectState && projectState !== "erro de leitura") {
    try {
      const list = await loadAllowedFolders(projectDir);
      allowedFolders = list.folders.length;
    } catch {
      allowedFolders = -1;
    }
  }

  let activePlanState = null;
  if (projectState && projectState !== "erro de leitura" && projectState.activePlan) {
    const planStateFile = join(projectDir, ".loop-development", "plans", projectState.activePlan, "state.json");
    if (existsSync(planStateFile)) {
      try {
        const s = JSON.parse(await readFile(planStateFile, "utf8"));
        activePlanState = {
          phase: s.phase ?? "desconhecida",
          mode: s.mode === "simple" ? "simple" : "complete",
          autoContinue: s.auto_continue === true,
          stop: s.stop ?? null,
          currentTask: s.current_task ?? null,
          tasksDone: Array.isArray(s.tasks_done) ? s.tasks_done.length : 0,
          tasksPending: Array.isArray(s.tasks_pending) ? s.tasks_pending.length : 0,
        };
      } catch {
        activePlanState = "erro de leitura";
      }
    }
  }

  const skill = await inspectSkill({ configDir: dir, name: SKILL_NAME });

  return { configDir: dir, packageVersion: pkg.version, installedVersion: manifest.version, agents, commands, configEntries, configRemoved: manifest.configRemoved ?? [], legacyKeys, projectState, activePlanState, manifestExists: (manifest.files?.length ?? 0) > 0, allowedFolders, skill };
}

export async function status(opts) {
  const data = await getStatus(opts);
  const lines = [];
  lines.push(`Diretório de config: ${data.configDir}`);
  lines.push(`Versão do pacote: ${data.packageVersion}${data.installedVersion ? ` (instalada: ${data.installedVersion})` : " — não instalado"}`);
  if (data.manifestExists) {
    lines.push(`Agentes instalados: ${data.agents}`);
    lines.push(`Comandos instalados: ${data.commands}`);
    lines.push(`Entradas geridas no config: ${data.configEntries === null ? "nenhuma" : data.configEntries}`);
    if ((data.legacyKeys?.length ?? 0) > 0) {
      lines.push(
        `Config ainda em formato V1 (${data.legacyKeys.join(", ")}) — corre 'npx loop-development update' para migrar, ou 'doctor'`,
      );
    }
    const removed = data.configRemoved?.length ?? 0;
    if (removed > 0) lines.push(`Entries stale removidos: ${removed}`);
  } else {
    lines.push("Agentes instalados: nenhum (corre 'npx loop-development init')");
  }
  const skill = data.skill;
  if (!skill?.entry) {
    lines.push(`Skill ${SKILL_NAME}: não instalada (corre 'npx loop-development skills ensure')`);
  } else {
    const state = skill.ok
      ? "íntegra"
      : [skill.missing.length > 0 ? `${skill.missing.length} em falta` : null, skill.modified.length > 0 ? `${skill.modified.length} editado(s)` : null]
          .filter(Boolean)
          .join(", ");
    lines.push(`Skill ${SKILL_NAME}: ${skill.entry.repo}@${skill.entry.requestedRef} — ${state} em ${skill.entry.path}`);
  }
  const planLine = (() => {
    if (!data.projectState || data.projectState === "erro de leitura") {
      return `Projeto: sem .loop-development/ válido (corre 'npx loop-development init --project')`;
    }
    if (data.activePlanState === "erro de leitura") {
      return `Projeto: erro de leitura do estado do plano ativo (${data.projectState.activePlan})`;
    }
    if (!data.projectState.activePlan) {
      const inProgress = data.projectState.plans.filter((p) => p?.status === "in-progress");
      const done = data.projectState.plans.filter((p) => p?.status === "done").length;
      const total = data.projectState.plans.length;
      return `Projeto: sem plano ativo (${total} planos registados; ${inProgress.length} em curso; ${done} concluídos)`;
    }
    if (!data.activePlanState) {
      return `Projeto: plano ativo "${data.projectState.activePlan}" sem state.json (corre 'npx loop-development migrate' se estiveres num formato antigo)`;
    }
    const parts = [`plano ativo "${data.projectState.activePlan}"`, `fase "${data.activePlanState.phase}"`, `modo "${data.activePlanState.mode}"`];
    if (data.activePlanState.currentTask) parts.push(`tarefa em curso: ${data.activePlanState.currentTask}`);
    parts.push(`${data.activePlanState.tasksDone} tarefas concluídas`);
    parts.push(`${data.activePlanState.tasksPending} pendentes`);
    return `Projeto: ${parts.join("; ")}`;
  })();
  lines.push(planLine);
  if (data.projectState && data.projectState !== "erro de leitura") {
    const parts = [`auto-continue: ${data.projectState.autoContinue ? "on" : "off"}`];
    if (data.activePlanState && data.activePlanState !== "erro de leitura") {
      parts.push(`plano ativo: ${data.activePlanState.autoContinue ? "on" : "off"}`);
    }
    parts.push(`máx. correções: ${data.projectState.maxFixAttempts}`);
    lines.push(
      `Autonomia: ${parts.join(" · ")} — muda com 'npx loop-development set-auto-continue <on|off>'`,
    );
  }
  if (data.activePlanState && data.activePlanState !== "erro de leitura" && data.activePlanState.stop) {
    const stop = data.activePlanState.stop;
    const task = stop.task ? ` (tarefa ${stop.task})` : "";
    lines.push(`Paragem registada: ${stop.kind ?? "desconhecida"} — ${stop.reason ?? "sem motivo"}${task}`);
  }
  if (data.projectState && data.projectState !== "erro de leitura") {
    lines.push(`Modo de execução default (planos novos): ${data.projectState.defaultMode} — muda com 'npx loop-development set-mode <simple|complete>'`);
  }

  if (data.projectState && data.projectState !== "erro de leitura") {
    const parts = [];
    if (data.projectState.parent) parts.push(`main: ${data.projectState.parent.path}`);
    if (data.projectState.children.length > 0) parts.push(`children: ${data.projectState.children.length}`);
    if (data.allowedFolders > 0) parts.push(`${data.allowedFolders} pasta(s) externa(s) permitida(s)`);
    if (parts.length > 0) lines.push(`Ligações: ${parts.join("; ")}`);
  }

  (opts?.log ?? ((s) => console.log(s)))(lines.join("\n"));
  return data;
}
