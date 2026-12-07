import { test } from "node:test";
import assert from "node:assert/strict";
import {
  defaultConfig,
  mergeConfig,
  parseConfig,
  activePlanId,
  normalizePlanState,
  progressKey,
  emptyState,
  normalizeState,
  buildContinueMessage,
  buildGuardMessage,
  evaluateAutoContinue,
} from "../opencode/plugins/core/auto-continue-core.js";

const PROJECT = { active_plan: "20261206.2327-auth", auto_continue: true };
const PLAN = {
  phase: "execute",
  auto_continue: true,
  stop: null,
  tasks_approved_at: "2026-12-06T23:00:00.000Z",
  current_task: "001-setup",
  tasks_done: [],
  tasks_pending: ["001-setup", "002-token"],
};
const SESSION = { id: "ses_test", parentID: null, outcome: "succeeded" };

function baseArgs(overrides = {}) {
  return {
    config: {},
    agent: "loop-development",
    session: SESSION,
    projectState: PROJECT,
    planState: PLAN,
    pluginState: undefined,
    now: 10_000,
    ...overrides,
  };
}

test("defaultConfig e mergeConfig validam valores", () => {
  assert.deepEqual(defaultConfig(), {
    enabled: true,
    agents: ["loop-development"],
    cooldownMs: 2000,
    maxNoProgress: 3,
    debug: false,
  });
  assert.equal(mergeConfig({ enabled: false }).enabled, false);
  assert.deepEqual(mergeConfig({ agents: ["outro"] }).agents, ["outro"]);
  assert.equal(mergeConfig({ cooldownMs: -1 }).cooldownMs, 2000);
  assert.equal(mergeConfig({ maxNoProgress: 0 }).maxNoProgress, 3);
  assert.equal(mergeConfig({ maxNoProgress: 5 }).maxNoProgress, 5);
  assert.equal(mergeConfig(null).enabled, true);
});

test("parseConfig tolera JSONC e lixo", () => {
  assert.equal(parseConfig('{ // comentário\n "enabled": false }').enabled, false);
  assert.deepEqual(parseConfig("não é json"), defaultConfig());
});

test("activePlanId lê active_plan e activePlan", () => {
  assert.equal(activePlanId({ active_plan: "p1" }), "p1");
  assert.equal(activePlanId({ activePlan: "p2" }), "p2");
  assert.equal(activePlanId(null), null);
  assert.equal(activePlanId({}), null);
});

test("normalizePlanState e progressKey derivam o estado relevante", () => {
  const plan = normalizePlanState(PLAN);
  assert.equal(plan.phase, "execute");
  assert.equal(plan.autoContinue, true);
  assert.equal(plan.tasksDone, 0);
  assert.equal(plan.tasksPending, 2);
  assert.equal(progressKey("p1", PLAN), "p1:execute:001-setup:0");
  assert.equal(progressKey("p1", { ...PLAN, tasks_done: ["001-setup"] }), "p1:execute:001-setup:1");
});

test("normalizeState tolera lixo e preserva sessões", () => {
  assert.deepEqual(normalizeState(undefined), emptyState());
  assert.deepEqual(normalizeState("lixo"), emptyState());
  const stored = { version: 1, sessions: { ses_1: { noProgress: 1 } } };
  assert.deepEqual(normalizeState(stored), stored);
});

test("buildContinueMessage não pergunta e identifica o plano", () => {
  const message = buildContinueMessage("p1", PLAN);
  assert.match(message, /RETOMA AUTOMÁTICA/);
  assert.match(message, /p1/);
  assert.match(message, /Não peças confirmação/);
  assert.doesNotMatch(message, /\?/);
});

test("buildGuardMessage pede stop e não pergunta", () => {
  const message = buildGuardMessage(3);
  assert.match(message, /3 retomas sem progresso/);
  assert.match(message, /set-stop/);
  assert.match(message, /kind: "blocker"/);
  assert.doesNotMatch(message, /\?/);
});

test("evaluateAutoContinue ignora configurações e estados inválidos", () => {
  assert.equal(evaluateAutoContinue(baseArgs({ config: { enabled: false } })).reason, "disabled");
  assert.equal(evaluateAutoContinue(baseArgs({ agent: "implementer" })).reason, "agent");
  assert.equal(evaluateAutoContinue(baseArgs({ session: null })).reason, "no-session");
  assert.equal(evaluateAutoContinue(baseArgs({ session: { ...SESSION, parentID: "ses_parent" } })).reason, "child-session");
  assert.equal(evaluateAutoContinue(baseArgs({ session: { ...SESSION, outcome: "interrupted" } })).reason, "outcome");
  assert.equal(evaluateAutoContinue(baseArgs({ projectState: { ...PROJECT, active_plan: null } })).reason, "no-plan");
  assert.equal(evaluateAutoContinue(baseArgs({ projectState: { ...PROJECT, auto_continue: false } })).reason, "project-disabled");
  assert.equal(evaluateAutoContinue(baseArgs({ planState: { ...PLAN, auto_continue: false } })).reason, "plan-disabled");
  assert.equal(evaluateAutoContinue(baseArgs({ planState: { ...PLAN, stop: { kind: "blocker" } } })).reason, "stopped");
  assert.equal(evaluateAutoContinue(baseArgs({ planState: { ...PLAN, phase: "plan" } })).reason, "phase");
  assert.equal(evaluateAutoContinue(baseArgs({ planState: { ...PLAN, tasks_approved_at: null } })).reason, "not-approved");
  assert.equal(evaluateAutoContinue(baseArgs({ pendingForm: true })).reason, "pending-form");
  assert.equal(evaluateAutoContinue(baseArgs({ pendingPermission: true })).reason, "pending-permission");
});

test("evaluateAutoContinue retoma quando o plano está aprovado", () => {
  const decision = evaluateAutoContinue(baseArgs());
  assert.equal(decision.action, "continue");
  assert.equal(decision.reason, "progress");
  assert.equal(decision.state.sessions.ses_test.noProgress, 1);
  assert.equal(decision.state.sessions.ses_test.progressKey, "20261206.2327-auth:execute:001-setup:0");
});

test("evaluateAutoContinue reinicia o contador quando há progresso", () => {
  const first = evaluateAutoContinue(baseArgs());
  const progressed = {
    ...PLAN,
    tasks_done: ["001-setup"],
    current_task: "002-token",
    tasks_pending: ["002-token"],
  };
  const decision = evaluateAutoContinue(
    baseArgs({ planState: progressed, pluginState: first.state, now: 20_000 }),
  );
  assert.equal(decision.action, "continue");
  assert.equal(decision.reason, "progress");
  assert.equal(decision.state.sessions.ses_test.noProgress, 1);
});

test("evaluateAutoContinue respeita o cooldown", () => {
  const first = evaluateAutoContinue(baseArgs());
  const cooled = evaluateAutoContinue(baseArgs({ pluginState: first.state, now: 10_500 }));
  assert.equal(cooled.action, "skip");
  assert.equal(cooled.reason, "cooldown");
  const ready = evaluateAutoContinue(baseArgs({ pluginState: first.state, now: 12_000 }));
  assert.equal(ready.action, "continue");
});

test("evaluateAutoContinue dispara a guarda após o máximo sem progresso", () => {
  let state;
  let now = 10_000;
  for (let i = 0; i < 3; i++) {
    const decision = evaluateAutoContinue(baseArgs({ pluginState: state, now }));
    assert.equal(decision.action, "continue");
    state = decision.state;
    now += 3_000;
  }
  const guard = evaluateAutoContinue(baseArgs({ pluginState: state, now }));
  assert.equal(guard.action, "guard");
  assert.match(guard.message, /3 retomas sem progresso/);
  assert.equal(guard.state.sessions.ses_test.guardTripped, true);

  const again = evaluateAutoContinue(baseArgs({ pluginState: guard.state, now: now + 10_000 }));
  assert.equal(again.action, "skip");
  assert.equal(again.reason, "guard-tripped");
});

test("a guarda volta a permitir retoma quando o estado progride", () => {
  let state;
  let now = 10_000;
  for (let i = 0; i < 4; i++) {
    const decision = evaluateAutoContinue(baseArgs({ pluginState: state, now }));
    state = decision.state;
    now += 3_000;
  }
  assert.equal(state.sessions.ses_test.guardTripped, true);

  const progressed = { ...PLAN, tasks_done: ["001-setup"], current_task: "002-token", tasks_pending: ["002-token"] };
  const decision = evaluateAutoContinue(
    baseArgs({ planState: progressed, pluginState: state, now: now + 3_000 }),
  );
  assert.equal(decision.action, "continue");
  assert.equal(decision.state.sessions.ses_test.guardTripped, false);
});
