import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { loadProjectState, saveProjectState, STATE_FILE } from "./link.js";

export const AUTO_CONTINUE_VALUES = ["on", "off"];

export function isValidAutoContinue(value) {
  return value === "on" || value === "off";
}

function planStateFile(projectDir, planId) {
  return join(projectDir, ".loop-development", "plans", planId, "state.json");
}

async function loadPlanState(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return null;
  }
}

// Ativa/desativa o auto-continue do projeto e, com --active, do plano ativo.
// O valor do projeto é o interruptor principal; o valor do plano é o snapshot
// criado no Intake (ou atualizado explicitamente com --active).
export async function setAutoContinue(
  value,
  { projectDir = process.cwd(), active = false, dryRun = false, log = () => {} } = {},
) {
  if (!isValidAutoContinue(value)) {
    throw new Error(`valor inválido "${value}" — usa "on" ou "off"`);
  }

  const enabled = value === "on";
  const state = await loadProjectState(projectDir);
  if (!state) {
    throw new Error(`Sem ${STATE_FILE} em ${projectDir} — corre 'npx loop-development init --project' primeiro.`);
  }

  const previous = state.auto_continue === true;
  const activePlan = typeof state.active_plan === "string" && state.active_plan.length > 0 ? state.active_plan : null;
  const projectChanged = previous !== enabled;

  let planState = null;
  let planFile = null;
  let activePrevious = null;
  let activeChanged = false;

  if (active && activePlan) {
    planFile = planStateFile(projectDir, activePlan);
    planState = await loadPlanState(planFile);
    if (planState) {
      activePrevious = planState.auto_continue === true;
      activeChanged = activePrevious !== enabled;
    } else {
      log(`aviso: state.json do plano "${activePlan}" não encontrado ou inválido — --active ignorado.`);
    }
  } else if (active) {
    log("aviso: sem plano ativo — --active ignorado.");
  }

  if (!projectChanged && !activeChanged) {
    log(`auto_continue do projeto já é "${value}". Nada a alterar.`);
    return {
      changed: false,
      previous,
      enabled,
      activePlan,
      activePrevious,
      activeChanged: false,
      dryRun,
    };
  }

  if (dryRun) {
    if (projectChanged) log(`dry-run: auto_continue do projeto "${previous}" → "${enabled}".`);
    if (activeChanged) log(`dry-run: auto_continue do plano "${activePlan}" "${activePrevious}" → "${enabled}".`);
    return {
      changed: true,
      previous,
      enabled,
      activePlan,
      activePrevious,
      activeChanged,
      dryRun: true,
    };
  }

  const now = new Date().toISOString();
  const nextPlans =
    activeChanged && Array.isArray(state.plans)
      ? state.plans.map((plan) =>
          plan && plan.id === activePlan ? { ...plan, last_updated: now } : plan,
        )
      : state.plans;

  if (projectChanged || activeChanged) {
    await saveProjectState(projectDir, { ...state, auto_continue: enabled, plans: nextPlans });
    if (projectChanged) log(`auto_continue do projeto: "${previous}" → "${enabled}".`);
  }

  if (activeChanged && planState && planFile) {
    const next = { ...planState, auto_continue: enabled, last_updated: now };
    await writeFile(planFile, JSON.stringify(next, null, 2) + "\n", "utf8");
    log(`auto_continue do plano "${activePlan}": "${activePrevious}" → "${enabled}".`);
  }

  if (!active) {
    log("Afeta apenas planos novos. Para o plano ativo, usa --active.");
  }

  return {
    changed: projectChanged || activeChanged,
    previous,
    enabled,
    activePlan,
    activePrevious,
    activeChanged,
    dryRun: false,
  };
}
