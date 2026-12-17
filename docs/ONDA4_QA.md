# Onda 4 — polimento e paginação

Implementada em `codex/onda4-polimento-paginacao`, commit inicial `9decd85`, sem migration ou publicação.

- Pedidos hidratam a previsão inicial com `forecast_end_date || planned_end_date`; o selo usa a mesma prioridade.
- Ajuste de prazo oculto para pedidos encerrados ou sem etapas ativas. Desfazer usa o mesmo botão compacto de Concluir na Lista. Contador do Quadro preserva largura ao lado do título.
- Calendário sem capitalização automática, plural de etapa corrigido e aviso comum do backlog no cabeçalho. Gantt preserva números inteiros e usa colunas de no mínimo 96 px. Navegação mobile reserva espaço lateral para setas e inferior para o indicador ativo.
- Endpoint legado sem `works` e sem dias chama rebuild e relê o calendário. Endpoints atuais continuam apenas lendo.
- Bootstrap e pedidos/obras do calendário paginados com ordenação estável. Consultas por muitos IDs usam lotes. Campos físicos removidos das consultas permanecem como arrays vazios.
- PNG sem espera artificial. Modal de impressão recebe foco, contém Tab, fecha por Escape e devolve foco ao acionador.
- Cache v80, CSS v13; arquivos do APP_SHELL conferidos.

## Validação

`node --test`: **166 testes aprovados, zero falhas**. Verificação sintática dos módulos de operações, planejamento e etiquetas aprovada.

Revisões CLI independentes: Codex somente leitura e Claude em plan mode. Achado Codex confirmado e corrigido: paginação interrompia silenciosamente aos 100 mil registros; agora prossegue até página incompleta, com teste de regressão e de propagação de erros.

Revisão cruzada: preservado o fallback de reconstrução de calendário legado. O sinal hasResourceAllocation volta a usar leitura paginada mínima de id/order_item_id, mantendo allocations vazio no payload. Etiquetas são consultadas somente para pedidos concluídos/entregues; obras e backlog usam previsão com fallback para planned_end_date.

Validação visual concluída no Chrome, front v80, em 1440 px e 390 px, conforme QA informado. Supabase ativo não foi alterado.

Ajustes posteriores ao QA Chrome: cabeçalhos do Quadro em grid com selos em linha própria; contador alinhado; botões compactos desabilitados sinalizados; máscara WebKit removida no menu mobile; inicial do mês capitalizada nos títulos mensal e Gantt.
