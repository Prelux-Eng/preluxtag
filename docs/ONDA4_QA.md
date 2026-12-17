# Onda 4 — polimento e paginação

Implementada localmente em `codex/onda4-polimento-paginacao`, sem migration, commit ou publicação.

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

Claude apontou dois efeitos conferidos contra o escopo: reconstrução de calendário legado pode falhar e propaga erro à tela; remoção das alocações do bootstrap permite exibir Editar em pedidos legados alocados, mas os RPCs existentes recusam a alteração antes de substituir itens (`database/004`, `database/009`). Mantidas as regras explicitamente solicitadas de fallback e ausência dessas consultas no bootstrap.

Verificação visual no Chrome **não concluída**: o host de acesso ao navegador estava indisponível; a alternativa de captura da janela nativa também falhou. Layout em 390 px, Gantt e foco em navegador real permanecem pendentes de confirmação visual. Supabase ativo não foi alterado.

Ajustes posteriores ao QA Chrome: cabe?alhos do Quadro em grid com selos em linha pr?pria; contador alinhado; bot?es compactos desabilitados sinalizados; m?scara WebKit removida no menu mobile; inicial do m?s capitalizada nos t?tulos mensal e Gantt.
