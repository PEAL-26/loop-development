import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setAutoContinue } from "../src/set-auto-continue.js";

function tempDir() {
  return mkdtempSync(join(tmpdir(), "ld-auto-continue-"));
}

function writeProject(dir, state = {}) {
  mkdirSync(join(dir, ".loop-development"), { recursive: true });
  writeFileSync(
    join(dir, ".loop-development", "state.json"),
    JSON.stringify({ version: 2, active_plan: null, plans: [], auto_continue: false, max_fix_attempts: 3, ...state }),
    "utf8",
  );
}

function writePlan(dir, planId, state = {}) {
  const planDir = join(dir, ".loop-development", "plans", planId);
  mkdirSync(planDir, { recursive: true });
  writeFileSync(
    join(planDir, "state.json"),
    JSON.stringify({ phase: "execute", mode: "complete", auto_continue: false, stop: null, ...state }),
    "utf8",
  );
}

function readProject(dir) {
  return JSON.parse(readFileSync(join(dir, ".loop-development", "state.json"), "utf8"));
}

function readPlan(dir, planId) {
  return JSON.parse(readFileSync(join(dir, ".loop-development", "plans", planId, "state.json"), "utf8"));
}

test("setAutoContinue on sem --active só altera o projeto", async () => {
  const dir = tempDir();
  writeProject(dir, { active_plan: "20260808.2246-auth" });
  writePlan(dir, "20260808.2246-auth");

  const result = await setAutoContinue("on", { projectDir: dir, log: () => {} });

  assert.equal(result.changed, true);
  assert.equal(result.enabled, true);
  assert.equal(readProject(dir).auto_continue, true);
  assert.equal(readPlan(dir, "20260808.2246-auth").auto_continue, false);
});

test("setAutoContinue on --active altera o projeto e o plano ativo", async () => {
  const dir = tempDir();
  writeProject(dir, { active_plan: "20260808.2246-auth" });
  writePlan(dir, "20260808.2246-auth");

  const result = await setAutoContinue("on", { projectDir: dir, active: true, log: () => {} });

  assert.equal(result.changed, true);
  assert.equal(result.activeChanged, true);
  assert.equal(readProject(dir).auto_continue, true);
  assert.equal(readPlan(dir, "20260808.2246-auth").auto_continue, true);
});

test("setAutoContinue off --active desliga projeto e plano", async () => {
  const dir = tempDir();
  writeProject(dir, { active_plan: "20260808.2246-auth", auto_continue: true });
  writePlan(dir, "20260808.2246-auth", { auto_continue: true });

  const result = await setAutoContinue("off", { projectDir: dir, active: true, log: () => {} });

  assert.equal(result.changed, true);
  assert.equal(readProject(dir).auto_continue, false);
  assert.equal(readPlan(dir, "20260808.2246-auth").auto_continue, false);
});

test("setAutoContinue é idempotente", async () => {
  const dir = tempDir();
  writeProject(dir, { active_plan: "20260808.2246-auth", auto_continue: true });
  writePlan(dir, "20260808.2246-auth", { auto_continue: true });

  const result = await setAutoContinue("on", { projectDir: dir, active: true, log: () => {} });

  assert.equal(result.changed, false);
});

test("setAutoContinue --dry-run não escreve", async () => {
  const dir = tempDir();
  writeProject(dir, { active_plan: "20260808.2246-auth" });
  writePlan(dir, "20260808.2246-auth");

  const result = await setAutoContinue("on", { projectDir: dir, active: true, dryRun: true, log: () => {} });

  assert.equal(result.changed, true);
  assert.equal(result.dryRun, true);
  assert.equal(readProject(dir).auto_continue, false);
  assert.equal(readPlan(dir, "20260808.2246-auth").auto_continue, false);
});

test("setAutoContinue valida o valor", async () => {
  await assert.rejects(() => setAutoContinue("talvez", { projectDir: tempDir() }), /valor inválido/);
});

test("setAutoContinue exige um projeto preparado", async () => {
  await assert.rejects(() => setAutoContinue("on", { projectDir: tempDir() }), /init --project/);
});

test("setAutoContinue --active sem plano ativo atualiza apenas o projeto", async () => {
  const dir = tempDir();
  writeProject(dir);
  const messages = [];

  const result = await setAutoContinue("on", { projectDir: dir, active: true, log: (m) => messages.push(m) });

  assert.equal(result.changed, true);
  assert.equal(readProject(dir).auto_continue, true);
  assert.ok(messages.some((m) => m.includes("sem plano ativo")));
});
