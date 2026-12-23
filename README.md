# PRELUX — Pedidos, Planejamento e Etiquetas

> Publicado em 10/12/2026: planejamento por peças e capacidade diária, sem formas ou posições, e correção de conclusões pelo botão **Desfazer**. Veja [as regras](docs/PLANEJAMENTO_POR_PECAS.md) e o [registro da publicação](docs/PUBLICACAO_2026-12-10.md).

Aplicação PWA da PRELUX para conduzir pedidos, planejamento e etiquetas de produção. A primeira etapa funciona sem login. O front-end é servido como site estático; os dados e as operações de produção usam Supabase (PostgreSQL e Edge Functions).

Site publicado: [PRELUX Etiquetas](https://sistema.preluxpremoldados.com.br/).

## Estrutura

- `dist/` — aplicação web estática publicada pelo Site. O navegador usa módulos ES sem framework ou etapa de compilação.
- `database/` — scripts SQL incrementais e diagrama do schema.
- `supabase/functions/` — Edge Functions e módulos compartilhados do backend.
- `backend/` — configuração e documentação operacional do Supabase.
- `tests/` — testes dos domínios puros de Projeto, Engenharia e planejamento.
- `package.json` — comandos Node.js do projeto.
- `docs/ARCHITECTURE.md` — mapa da arquitetura, responsabilidades e fluxo dos dados.

O código do navegador começa em `dist/js/main.js`. A navegação tem duas áreas: **PEDIDOS** e **PLANEJAMENTO**. PEDIDOS contém **Pedido → Engenharia → Projeto → Produzir → Etiquetas** e o subtópico **Cadastro** (obras e peças). Ao aprovar o pedido, o banco gera uma etiqueta para cada peça, que já pode ser impressa. As etiquetas de produção têm versões de conteúdo e registro das solicitações de PNG, ZIP e impressão; o responsável é autodeclarado porque o sistema continua sem login. O editor de etiquetas avulsas continua disponível dentro de Pedidos, com histórico local. Para entender o caminho entre navegador, Edge Functions e banco, consulte [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

Este repositório contém código e scripts de schema; não contém exportação de registros de produção. Os arquivos de ambiente reais, chaves e credenciais não devem ser versionados.

## Desenvolvimento local

O site estático não exige dependências npm para funcionar. Para os testes, instale as dependências de desenvolvimento com `pnpm install --frozen-lockfile` (inclui PostgreSQL local via PGlite) e execute:

```bash
npm test
```

O teste de banco também pode ser executado isoladamente com `npm run test:db`. Usa uma estrutura de teste versionada e dados fictícios, sem acessar o Supabase publicado.

Para visualizar o PWA localmente, não abra `dist/index.html` diretamente. Os módulos ES e o service worker precisam de HTTP. Na raiz do repositório, execute:

```bash
npm start
```

Se o comando `npm` não estiver disponível, execute `node scripts/serve.mjs`. Depois, acesse `http://127.0.0.1:4173`. O servidor usa apenas Node.js e arquivos da pasta `dist/`; não instala dependências. A configuração do backend e a chave pública do cliente continuam dependentes do ambiente Supabase associado.

### Ambiente de teste local

O `npm start` usa o Supabase publicado. Tudo o que for cadastrado por ele vai para o banco real. Para testar com dados fictícios, use o ambiente de teste local:

```bash
npm run local
```

Ele abre o PRELUX em `http://127.0.0.1:4180`, com as mesmas Edge Functions e um banco próprio neste computador. Nada é enviado ao Supabase de produção. Consulte [`docs/AMBIENTE_LOCAL.md`](docs/AMBIENTE_LOCAL.md) para as opções, o painel dos dados de teste e as diferenças em relação à produção.

## Supabase

Consulte [`database/README.md`](database/README.md) para a ordem das migrações e [`backend/README.md`](backend/README.md) para publicação das Edge Functions.
Para decisões e pendências da Etapa 5, consulte [`docs/FABIO_II_ETAPA5_REVISAO.md`](docs/FABIO_II_ETAPA5_REVISAO.md).
O inventário atualizado das cinco interfaces, da marca e do schema está em [`docs/ETAPA1_INVENTARIO_ATUALIZADO.md`](docs/ETAPA1_INVENTARIO_ATUALIZADO.md). O relatório anterior [`docs/ETAPA1_INVENTARIO_REESTRUTURACAO.md`](docs/ETAPA1_INVENTARIO_REESTRUTURACAO.md) foi mantido como histórico. A implementação da Engenharia está em [`docs/ETAPA2_ENGENHARIA.md`](docs/ETAPA2_ENGENHARIA.md).
O fluxo de simulação e confirmação da fila está em [`docs/ETAPA5_CONFIRMACAO_PLANO.md`](docs/ETAPA5_CONFIRMACAO_PLANO.md).
O motor de simulação da Etapa 2 e sua API somente de leitura estão documentados em [`docs/ETAPA2_MOTOR_SIMULACAO.md`](docs/ETAPA2_MOTOR_SIMULACAO.md).
O calendário de previsão da Etapa 3 está documentado em [`docs/ETAPA3_CALENDARIO.md`](docs/ETAPA3_CALENDARIO.md).
O domínio Projeto e a integração local dos parâmetros versionados de Engenharia estão em [`docs/ETAPA3_PROJETO.md`](docs/ETAPA3_PROJETO.md).
A simulação sem gravação e a confirmação idempotente estão em [`docs/ETAPA4_SIMULACAO_CONFIRMADA.md`](docs/ETAPA4_SIMULACAO_CONFIRMADA.md).
O fechamento da Etapa 5, incluindo o versionamento das etiquetas e o registro de reimpressões, está em [`docs/ETAPA5_ETIQUETAS.md`](docs/ETAPA5_ETIQUETAS.md).

- Em uma instalação nova, aplique os scripts `database/001` a `database/014` na ordem descrita.
- O projeto Supabase em uso contém a estrutura até a migration 029. Essas referências ao ambiente ativo antecedem a reestruturação desta branch; os cadastros físicos históricos são preservados.
- Pedidos com obra herdam cliente e início; sem obra, os dados são informados no pedido. Braço, pilar e viga usam base X, comprimento Y e altura Z, sem exigir formas do catálogo.
- Volume e peso seguem calculados pela lógica existente no site.
- As migrations `database/009_fabio2_foundation.sql` a `database/014_order_approval_timestamp.sql` fazem parte do schema ativo do Supabase.

A `SUPABASE_SERVICE_ROLE_KEY` pertence somente ao ambiente das Edge Functions. Nunca a coloque no front-end, em um arquivo `.env` versionado, no GitHub ou em aplicativos distribuídos.

## Publicação

O site estático é publicado pelo Sites. As Edge Functions e o schema são administrados pelo Supabase. Mantenha as duas publicações coordenadas ao alterar interfaces ou contratos do backend.

