# Revisão conjunta com Claude Code — 10/12/2026

O usuário solicitou colaboração com o Claude. O Codex acionou o Claude Code instalado no VS Code em modo de revisão somente leitura, sem ferramentas de edição ou acesso aos serviços publicados. A revisão cobriu os commits `2552b6b` e `6b04c14`, as regras, o SQL, a API, o motor e a interface. Os achados abaixo foram conferidos pelo Codex antes da implementação.

| Apontamento do Claude | Tratamento |
| --- | --- |
| A migration poderia iniciar unidades antigas sem preparação, registrando início real indevido. | Corrigido: o início exige uma preparação efetivamente concluída na própria unidade ou no grupo. Não basta ausência de preparação pendente. |
| Inserir uma concretagem antes de sua preparação poderia iniciá-la durante a confirmação. | Corrigido: inserir concretagem não dispara mais o início; apenas concluir a preparação libera o grupo. |
| Todas as concretagens preparadas do grupo iniciam juntas, inclusive se previstas para dias posteriores. | Mantida a regra explicitamente solicitada: peça preparada inicia imediatamente. A data prevista continua separada do início real. Não foi introduzida espera pela data planejada nem conclusão automática. |
| A auditoria da retirada perdia a preparação transferida e as sequências anteriores. | Corrigido: o retrato anterior é capturado antes da transferência; outro evento registra a unidade de destino e as etapas anteriores dela. |
| Conclusão, retirada e confirmação usavam ordens diferentes de bloqueio. | Corrigido: conclusão e retirada passam a obter primeiro o mesmo bloqueio de fábrica usado pela confirmação. A liberação da concretagem também segue essa ordem. |
| A migration dependia do nome automático de uma restrição. | Corrigido: a restrição de pares de horários é localizada pela definição em `pg_constraint`. |
| A concretagem em andamento mostrava só hora e ocultava atraso; um aviso ainda citava posições. | Corrigido: mostra data/hora e indica atraso; aviso passa a citar capacidade. |
| Os testes SQL citados não estavam versionados. | Corrigido: `scripts/test-production-db.mjs` e `tests/fixtures/` reproduzem o banco em PGlite com dados fictícios. |

As correções de SQL estão em `database/022_harden_casting_and_production_history.sql`, espelhadas na migration Supabase `20261210131436`. A migration 021 também foi corrigida, pois ainda não foi aplicada à produção. A 022 atualiza instalações locais que já tinham recebido a 021 anterior.

## Validação

`npm test` executa os testes de domínio/interface e o roteiro de banco. `npm run test:db` executa somente o roteiro SQL. Os testes verificam legado sem preparação, grupo incompleto, restrição com nome diferente, início automático após preparação, repetição sem mudar horário, retirada com transferência auditada, preservação da capacidade e geração de etiquetas.

As fixtures contêm apenas estrutura SQL anterior à migration 020, sem registros de produção, credenciais ou dados de clientes. Os dados do teste são criados em um banco efêmero. PGlite executa uma sessão por vez: a ordem dos bloqueios foi revisada, mas não foi realizado ensaio de concorrência com múltiplas sessões em um servidor PostgreSQL.

Nada desta revisão foi publicado ou mesclado à `main`.
