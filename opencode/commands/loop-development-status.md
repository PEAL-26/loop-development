---
description: Mostra o estado atual do projeto conduzido pelo Loop Development
agent: state-manager
subtask: true
---

Lê `.loop-development/state.json` (nível de projeto), o `state.json` do plano ativo e `.loop-development/risks.md`, e apresenta um resumo objetivo: lista de planos (id, nome, estado), plano ativo e a sua fase, auto-continue do projeto e do plano, `max_fix_attempts`, tarefas concluídas, tarefa em curso, tarefas pendentes, `stop` registado (kind, reason, task) e quaisquer riscos ou bloqueios registados.
