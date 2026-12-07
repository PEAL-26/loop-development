import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { getStatus, status } from "../src/status.js";
import { installGlobal } from "../src/install.js";

function tempDir() {
  return mkdtempSync(join(tmpdir(), "ld-status-"));
}

test("getStatus lê o plano ativo e as suas tarefas", async () => {
  const dir = tempDir();
  await installGlobal({ configDir: dir });
  const proj = tempDir();

  mkdirSync(join(proj, ".loop-development", "plans", "20260808.2246-auth"), { recursive: true });
  writeFileSync(join(proj, ".loop-development", "state.json"), JSON.stringify({ version: 2, active_plan: "20260808.2246-auth", plans: [{ id: "20260808.2246-auth", name: "auth", status: "in-progress" }], auto_continue: true, max_fix_attempts: 5, min_coverage: 80 }), "utf8");
  writeFileSync(
    join(proj, ".loop-development", "plans", "20260808.2246-auth", "state.json"),
    JSON.stringify({ phase: "execute", auto_continue: true, stop: null, current_task: "002-validar-token", tasks_done: ["001-setup"], tasks_pending: ["002-validar-token"] }),
    "utf8"
  );

  const data = await getStatus({ configDir: dir, projectDir: proj });
  assert.equal(data.projectState.activePlan, "20260808.2246-auth");
  assert.equal(data.projectState.plans.length, 1);
  assert.equal(data.projectState.autoContinue, true);
  assert.equal(data.projectState.maxFixAttempts, 5);
  assert.equal(data.activePlanState.phase, "execute");
  assert.equal(data.activePlanState.autoContinue, true);
  assert.equal(data.activePlanState.stop, null);
  assert.equal(data.activePlanState.currentTask, "002-validar-token");
  assert.equal(data.activePlanState.tasksDone, 1);
  assert.equal(data.activePlanState.tasksPending, 1);

  const lines = [];
  await status({ configDir: dir, projectDir: proj, log: (s) => lines.push(s) });
  const out = lines.join("\n");
  assert.match(out, /auto-continue: on/);
  assert.match(out, /plano ativo: on/);
  assert.match(out, /máx\. correções: 5/);
});

test("status mostra uma paragem registada no plano ativo", async () => {
  const dir = tempDir();
  await installGlobal({ configDir: dir });
  const proj = tempDir();

  mkdirSync(join(proj, ".loop-development", "plans", "20260808.2246-auth"), { recursive: true });
  writeFileSync(join(proj, ".loop-development", "state.json"), JSON.stringify({ version: 2, active_plan: "20260808.2246-auth", plans: [], auto_continue: true, max_fix_attempts: 3 }), "utf8");
  writeFileSync(
    join(proj, ".loop-development", "plans", "20260808.2246-auth", "state.json"),
    JSON.stringify({
      phase: "execute",
      auto_continue: true,
      current_task: "002-validar-token",
      tasks_done: [],
      tasks_pending: ["002-validar-token"],
      stop: { kind: "blocker", reason: "credencial em falta", task: "002-validar-token", at: "2026-12-06T23:00:00.000Z" },
    }),
    "utf8"
  );

  const lines = [];
  await status({ configDir: dir, projectDir: proj, log: (s) => lines.push(s) });
  const out = lines.join("\n");
  assert.match(out, /Paragem registada: blocker — credencial em falta/);
  assert.match(out, /tarefa 002-validar-token/);
});

test("status sem plano ativo mostra contagem de planos", async () => {
  const dir = tempDir();
  await installGlobal({ configDir: dir });
  const proj = tempDir();

  mkdirSync(join(proj, ".loop-development"), { recursive: true });
  writeFileSync(join(proj, ".loop-development", "state.json"), JSON.stringify({ version: 2, active_plan: null, plans: [{ id: "a", status: "done" }, { id: "b", status: "in-progress" }], min_coverage: 80 }), "utf8");

  const lines = [];
  await status({ configDir: dir, projectDir: proj, log: (s) => lines.push(s) });
  const out = lines.join("\n");
  assert.match(out, /2 planos registados/);
  assert.match(out, /1 em curso/);
  assert.match(out, /1 concluídos/);
  assert.match(out, /sem plano ativo/);
  assert.match(out, /auto-continue: off/);
  assert.match(out, /máx\. correções: 3/);
});

test("status com plano ativo sem state.json aconselha migrate", async () => {
  const dir = tempDir();
  await installGlobal({ configDir: dir });
  const proj = tempDir();

  mkdirSync(join(proj, ".loop-development"), { recursive: true });
  writeFileSync(join(proj, ".loop-development", "state.json"), JSON.stringify({ version: 2, active_plan: "legacy-plan", plans: [] }), "utf8");

  const lines = [];
  await status({ configDir: dir, projectDir: proj, log: (s) => lines.push(s) });
  assert.match(lines.join("\n"), /migrate/);
});
