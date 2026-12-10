# Publicação de 10/12/2026

Versão **70** publicada em https://sistema.preluxpremoldados.com.br, mantendo o acesso público e o domínio existentes. Código da aplicação: GitHub `6e55ee17f302c8c9d222693bb88a9c021549fb30`; commit do repositório de hospedagem: `798d819c0edf4d6fc3c30df647980f603d5c665b`. Publicação confirmada pelo Sites (`appgdep_6b1ab35f7914819180a4e9abc1509416`).

## Banco

Aplicadas ao projeto Supabase `azzjsddjsifufdjsmkoc`. O conector atribui timestamps de aplicação diferentes dos nomes dos arquivos locais; conferir pelo nome e conteúdo antes de usar a CLI para novas publicações.

| Espelho local | Versão registrada em produção | Nome |
| --- | --- | --- |
| 020 | 20261210140916 | piece_capacity_planning |
| 021 | 20261210140917 | auto_start_casting |
| 022 | 20261210140954 | harden_casting_and_production_history |
| 023 | 20261210140956 | review_fixes_locks_and_revision |
| 024 | 20261210140958 | reopen_production_step |

A primeira aplicação da 022 encontrou colisão do timestamp no histórico do conector. O estado foi inspecionado e a definição idempotente reaplicada, com registro confirmado no histórico. Nenhuma tabela foi apagada. O pedido, as nove peças e as 34 etapas existentes foram preservados. A migração de início automático colocou em andamento duas concretagens que já tinham preparação concluída.

## Backend e interface

Funções publicadas com JWT mantido: `operations-admin` v28, `calendar-admin` v9, `engineering-admin` v3, `simulate-production` v12, `confirm-production-plan` v11 e `plan-order` v6. Incluem os módulos compartilhados da mesma revisão.

O botão **Desfazer** aparece no quadro e na lista de Produzir, inclusive para peças prontas. Exige responsável e motivo; corrige uma conclusão por vez, trata a preparação compartilhada e reabre peça/pedido quando necessário. Etapas posteriores executadas, estoque vinculado e pedidos entregues/cancelados são protegidos. Etiquetas, versões e impressões permanecem no histórico; novas impressões ficam indisponíveis enquanto o pedido estiver reaberto.

## Verificação

- 86 testes locais aprovados antes da publicação, incluindo o banco PGlite.
- Banco de produção: reabertura e reconclusão de uma etapa validadas em transação com **ROLLBACK**, sem correção de teste persistida. Mantidas quatro peças prontas, nove peças e um pedido.
- API pública: HTTP 200 em cadastros/produção, calendário, configuração de engenharia e simulação. Retorno de etapa inexistente rejeitado com HTTP 422 sem escrita.
- Domínio próprio e endereço do Sites entregam HTML com `main.js?v=24`, código com **Desfazer conclusão** e o service worker `sw.js?v=52` com cache v58.
- Revisão de segurança: nenhum aviso de nível WARN/ERROR; apenas o padrão existente de RLS habilitado sem policies públicas (acesso pelo servidor), incluindo a nova tabela de capacidade.
- Verificação visual no navegador não realizada: integração de navegador indisponível na sessão.

Uma cópia local dos registros afetados e das definições anteriores de funções/triggers foi mantida fora do repositório. Não se trata de um dump completo do banco.
