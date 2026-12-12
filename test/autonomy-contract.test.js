import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const PKG_ROOT = fileURLToPath(new URL("..", import.meta.url));
const AGENTS_DIR = join(PKG_ROOT, "opencode", "agents");
const COMMANDS_DIR = join(PKG_ROOT, "opencode", "commands");

async function readAgent(name) {
  return (await readFile(join(AGENTS_DIR, `${name}.md`), "utf8")).replace(/\r\n/g, "\n");
}

async function readCommand(name) {
  return (await readFile(join(COMMANDS_DIR, `${name}.md`), "utf8")).replace(/\r\n/g, "\n");
}

// Os dois agentes que podem falar com o utilizador. Todo o resto é executor
// não interativo: depois da aprovação do plano não pode haver micro-paragens.
const INTERACTIVE = ["loop-development", "grill-me"];

const NON_INTERACTIVE = [
  "architecture-reviewer",
  "compacter",
  "context-loader",
  "dependency-auditor",
  "documentation-writer",
  "final-reviewer",
  "git-manager",
  "implementer",
  "intake",
  "performance-auditor",
  "planner",
  "planner-writer",
  "refactorer",
  "researcher",
  "security-auditor",
  "state-manager",
  "task-generator",
  "test-writer",
  "verifier"
];

test("subagentes não interativos negam a tool question", async () => {
  for (const name of NON_INTERACTIVE) {
    const content = await readAgent(name);
    assert.match(
      content,
      /- action: question\n    resource: "\*"\n    effect: deny/,
      `${name}: a tool question tem de estar negada no frontmatter`
    );
  }
});

test("agentes interativos mantêm a tool question em allow", async () => {
  for (const name of INTERACTIVE) {
    const content = await readAgent(name);
    assert.match(
      content,
      /- action: question\n    resource: "\*"\n    effect: allow/,
      `${name}: a tool question tem de estar permitida no frontmatter`
    );
  }
});

test("subagentes não interativos declaram o contrato de autonomia", async () => {
  for (const name of NON_INTERACTIVE) {
    const content = await readAgent(name);
    assert.match(content, /## Contrato de autonomia/, `${name}: secção do contrato`);
    assert.match(content, /não falas diretamente com o utilizador/i, `${name}: nunca fala direto com o utilizador`);
    assert.match(content, /nunca\s+termines com uma\s+pergunta/i, `${name}: nunca termina com pergunta`);
    assert.match(content, /grill-me` é o único agente que/i, `${name}: grill-me é a única exceção`);
    assert.match(content, /passo 8 do Loop Development/i, `${name}: ancora no passo 8`);
  }
});

test("orquestrador proíbe confirmações pós-aprovação e encaminhamento de perguntas", async () => {
  const content = await readAgent("loop-development");

  assert.match(content, /confirmar a documentação/);
  assert.match(content, /hash de um commit/);
  assert.match(content, /pedir a um subagente que confirme/);
  assert.match(content, /Se um subagente devolver uma pergunta/);
  assert.match(content, /verifica que o `task-generator`/);
  assert.match(content, /Se reportar "nada a commitar", continua com `commit: null`/);
});

test("git-manager inclui documentação no commit sem pedir confirmação", async () => {
  const content = await readAgent("git-manager");

  for (const needle of ["README.md", "changelog.md", "docs/**", "manual-testing.md"]) {
    assert.ok(content.includes(needle), `git-manager: tem de incluir ${needle}`);
  }
  assert.match(content, /nunca perguntes se deve entrar/);
  assert.match(content, /Nunca termines com perguntas/);
  assert.match(content, /nada a commitar/);
  assert.match(content, /Não peças autorização para essas operações/);
});

test("comandos impedem confirmações depois da aprovação do plano", async () => {
  for (const name of ["loop-development", "loop-development-simples"]) {
    const content = await readCommand(name);
    assert.match(
      content,
      /não voltes a pedir confirmação de documentação, commits, ficheiros ou verificações/,
      `${name}: sem confirmações pós-aprovação`
    );
  }

  const cont = await readCommand("loop-development-continue");
  assert.match(cont, /não peças aprovações já concedidas/i);
});