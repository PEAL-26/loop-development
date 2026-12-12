---
description: Retoma o Loop Development a partir do estado persistido em .loop-development/
agent: loop-development
---

Retoma o trabalho a partir do estado persistido. Lê `.loop-development/state.json` para descobrir o plano ativo (`active_plan`) e o estado do plano. Se receberes um argumento com um id de plano e o `active_plan` for diferente, muda o `active_plan` para esse id (via `state-manager`) antes de continuar. Lê também o campo `stop` do plano: se for `user`, limpa-o via `state-manager` e continua; se for `blocker` ou `scope`, apresenta o bloqueio e só retomas depois de o utilizador o resolver. Segue sempre o `mode` gravado no plano retomado (`complete` se o campo não existir) — não mudes de modo na retoma. Carrega o contexto necessário (Context Loader) e continua exatamente de onde ficaste — não repitas fases já concluídas nem peças aprovações já concedidas. Depois de retomares, continua sozinho até ao fim do plano; não pares entre tarefas. Não peças aprovações já concedidas nem confirmações de documentação, commits, ficheiros ou verificações — essas aprovações já foram dadas e o fluxo corre sem interrupções.
