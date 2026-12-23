# Planejamento por peças — 10/12/2026

Implementado na branch `codex/planejamento-sem-posicoes`. Ainda não publicado no site nem aplicado ao banco ativo. Este documento substitui as regras de formas e posições dos documentos de etapas anteriores para esta branch.

## Fluxo vigente na branch

Receber pedido → informar peças e quantidades → calcular preparação, concretagem, cura e acabamento → exibir a previsão no calendário. Pedidos aprovados comprometem capacidade; orçamentos continuam como hipóteses até a confirmação. A simulação inicial é carregada automaticamente ao abrir Planejamento.

Formas e posições deixam de ser requisitos do cadastro e do cálculo. Não há mais limite de uma concretagem por posição, bancada exclusiva, compatibilidade de catálogo ou espera por forma de calha. O limite de concretagem é a capacidade diária em minutos; o antigo parâmetro de quatro concretagens não limita a fila nova. Os registros físicos e as alocações históricas permanecem preservados.

## Preparação e duração

- Cada tipo e seção no mesmo pedido recebe uma preparação compartilhada. Cinco pilares 40 × 40 geram uma preparação e cinco concretagens, curas e acabamentos.
- Pilar, viga e braço agrupam pelo tipo e pelas dimensões X/Z. Comprimentos diferentes reutilizam a preparação quando a seção é a mesma; pilar e viga não compartilham entre si. Placas agrupam pelas três medidas; calhas usam o perfil e a geometria completa normalizada, incluindo comprimento.
- Outro pedido tem sua própria preparação. Não há herança de forma montada entre pedidos.
- A duração é `preparation_workdays` da versão técnica vinculada ao pedido aprovado; orçamentos usam a versão atual. A referência inicial é cinco dias úteis. Antes, o simulador já lia esse parâmetro, mas a validação SQL fixava cinco dias; a migration nova alinha os dois.
- Desde a migration 026 (23/12/2026), cada item do pedido responde **Há forma pronta?**. Com forma pronta, a preparação usa `ready_mold_preparation_workdays`, com referência inicial de um dia útil, no dia útil anterior à concretagem. Sem forma, a forma é preparada em `preparation_workdays`, de cinco dias úteis. Os dois valores ficam na mesma versão técnica. No mesmo grupo de preparação, se as respostas divergirem, vale o prazo mais longo. Itens antigos e itens sem resposta seguem a preparação completa.
- A preparação é um prazo anterior à concretagem, sem desconto dos minutos de concretagem. Não foi criado um limite de equipes para preparações simultâneas.
- Só a primeira unidade do grupo carrega a etapa de preparação. A concretagem das demais espera sua conclusão. Na retirada dessa unidade, a preparação é transferida para outra unidade ativa do grupo, quando existente.
- Concretagem usa os minutos congelados em cada item/unidade. Hoje o cadastro integrado obtém o valor da constante da organização `casting_duration_minutes`; não estima produtividade a partir do peso ou do volume.
- Cura continua com dois dias corridos como referência; acabamento, com um dia útil após a cura. Parâmetros versionados continuam sendo respeitados.
- O prazo considera a fila existente, dias úteis, exceções, capacidade e ajustes externos. O fim é o último acabamento, sem incluir expedição ou montagem. A referência de 90 dias corridos permanece.

Exemplo: início em segunda-feira, cinco peças de 120 minutos e capacidade de 480 minutos/dia. Preparação de segunda a sexta; quatro concretagens na segunda seguinte e uma na terça; cura por unidade e último acabamento na sexta seguinte. Total ativo de concretagem: 600 minutos.

## Calendário e identificação

O mês e a semana mostram o cliente/empresa no início de cada evento. Ao abrir um dia, aparecem etapa, peça, medidas, número do pedido e quantidade. Itens ou pedidos diferentes não são somados como se fossem a mesma peça. Preparação só aparece em dia útil; cura aparece também em fins de semana. Gantt e indicadores passam a apresentar etapas e carga em minutos.

Desde a migration 027 (23/12/2026), uma atividade que tira dias ou capacidade do calendário leva a produção junto. Nos pedidos com produção iniciada, a etapa em andamento termina mais tarde, pelos dias perdidos (uma preparação de 5 dias úteis com um feriado no meio termina 1 dia útil depois). As etapas seguintes vão para os próximos dias úteis com capacidade, e as concluídas ficam como estão. O prazo do pedido é recalculado. A fila aprovada que ainda não começou é replanejada na mesma gravação. Remover ou mover a atividade não antecipa a produção já adiada. Um dia com concretagem concluída não pode perder a capacidade. Um dia com capacidade reduzida continua útil: a preparação não se prolonga, e só as concretagens que deixam de caber vão para o próximo dia útil com capacidade. Só os dias que a atividade muda são conferidos. Se a fila não puder ser simulada, por exemplo com mais de 30 pedidos ou sem Engenharia, a atividade é gravada assim mesmo. Nesse caso os pedidos aprovados também são adiados, em vez de replanejados, e um aviso pede para replanejar a fila depois. Uma falha de leitura não grava nada.

Novos pedidos recebem um número aleatório de dez dígitos, sem prefixo ou letras. A geração é serializada por organização e tem verificação de colisão e índice único. Os números históricos permanecem inalterados, inclusive em etiquetas e auditorias. O formulário mostra que o número definitivo será gerado ao salvar.

## Engenharia e Projeto: análise

Engenharia reúne duas responsabilidades diferentes: uma conferência de formas, que perdeu sua finalidade neste modelo, e parâmetros técnicos versionados, que continuam necessários para preparação, cura, densidade, horário e prazo. A tela de conferência foi ajustada para peças e etapas. Não se deve excluir o domínio ou a tabela de versões apenas porque a conferência de formas deixou de existir. Uma próxima simplificação pode levar esses parâmetros para Configurações de produção e retirar a aba Engenharia.

Projeto guarda a distribuição dos itens em seções. O novo cálculo não precisa dessa distribuição, mas existem validações de cobertura das quantidades, edição conjunta do pedido/projeto e retirada de unidades por seção. A retirada da aba requer decidir se essa organização ainda tem utilidade e migrar seus vínculos. Nesta etapa, a tela e os registros permanecem, sem exigir projeto para calcular pedidos novos.

## Persistência e publicação

Migration: `supabase/migrations/20261210122725_piece_capacity_planning.sql`, espelhada em `database/020_piece_capacity_planning.sql`. Acrescenta `production_orders.preparation_group_key` e `production_capacity_events`; adapta cadastro sem formas, gravação sem alocações e validação da preparação compartilhada. Eventos preservam a carga concretada de unidades retiradas, sem contar duas vezes unidades ainda ativas ou eventos históricos de formas.

Simulação continua somente leitura. Confirmação mantém transação, revisão da fonte, idempotência, aprovação dos orçamentos selecionados e proteção de produção iniciada. Etiquetas, cálculos geométricos, obras, clientes e auditoria são reaproveitados. Tabelas novas têm RLS; funções privilegiadas permanecem restritas ao servidor.

Para publicar esta branch, aplicar a migration após as anteriores e publicar em conjunto `operations-admin`, `calendar-admin`, `simulate-production`, `confirm-production-plan` e `plan-order`, com seus módulos compartilhados; depois publicar o front-end. O cache do PWA foi avançado. Os planejadores legados isolados continuam no repositório como histórico/compatibilidade, sem serem chamados pela rota ativa `plan-order`.

## Validação

Suíte Node cobre preparação compartilhada, separação por pedido/seção, capacidade por minutos, ausência de formas/posições, cura, calendário, prioridade, snapshots, limite de prazo e ajustes. Os testes anteriores exclusivos de posição no motor ativo foram substituídos por cenários da regra nova; testes de módulos legados continuam separados.

Migration executada em PostgreSQL local via PGlite, com estrutura extraída por leitura do banco ativo e dados fictícios. Verificados: geração de 200 números com dez dígitos, cadastro de cinco pilares sem formas, confirmação sem alocações, uma preparação, 600 minutos programados, cadastro de viga fora do catálogo e calha sem forma, bloqueio de concretagem antes da preparação, retirada com preservação de carga e conclusão com geração de quatro etiquetas restantes.

Navegador Edge automatizado com API simulada: empresa no calendário inicial; detalhe com pedido, peça e quantidade; formulário com indicação de dez dígitos; ausência de erros JavaScript. O teste não gravou dados no serviço publicado.

## Início imediato da concretagem

Migration `20261210130309_auto_start_casting.sql` / `database/021_auto_start_casting.sql`: ao concluir a preparação compartilhada, as concretagens liberadas do grupo passam imediatamente a `in_progress`, com `actual_start_at` registrado pelo servidor e fim real ainda vazio. Unidade, pedido e programação diária ficam em produção. Não é necessário iniciar a concretagem por outro botão; a conclusão continua manual.

Enquanto a preparação do grupo não for concluída, suas unidades permanecem na coluna Preparação. Quando entram em Concretagem, o cartão mostra “Em andamento” e o horário real de início. Repetir a conclusão da preparação não altera esse horário. A migration aceita início real sem fim real e preserva a validação de que o fim não antecede o início. O ajuste também alcança concretagens já liberadas que ainda estavam planejadas.

A revisão posterior exige prova de preparação concluída: unidades legadas sem preparação não ganham início real apenas pela aplicação da migration. Inserir uma concretagem também não a inicia por si só. A atualização 022, os testes de banco versionados e os demais ajustes estão descritos em [Revisão conjunta com Claude](REVISAO_COM_CLAUDE.md).
