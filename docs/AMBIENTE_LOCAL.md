# Ambiente de teste local

O ambiente de teste local roda o PRELUX inteiro neste computador, com um banco próprio. Pedidos, obras, peças, planejamento, produção e etiquetas funcionam como no sistema publicado. Nada é enviado ao Supabase de produção.

Use-o para testar o sistema sem cadastrar dados fictícios no banco real.

## Como abrir

Na raiz do repositório, execute:

```bash
npm run local
```

Sem o `npm`, use `node scripts/local-env/server.mjs`. No VS Code, a tarefa **PRELUX: ambiente de teste local** faz o mesmo: menu Terminal, Executar Tarefa.

O navegador abre em `http://127.0.0.1:4180`. Na primeira vez, o banco é criado em poucos segundos com uma obra, quatro tipos de peça e um orçamento de exemplo. Para encerrar, pressione `Ctrl+C` no terminal. Os dados continuam lá na próxima abertura.

Requisitos:

- Node.js recente, que rode TypeScript sem compilação. O ambiente foi testado na versão 26.
- As dependências de desenvolvimento instaladas, como descrito no [README](../README.md#desenvolvimento-local). O ambiente usa o PGlite, o mesmo PostgreSQL local dos testes.

## Como reconhecer o ambiente de teste

- Uma faixa listrada laranja aparece no topo da página.
- O selo **Ambiente de teste local** fica no cabeçalho. No celular, ele mostra **Teste**.
- O título da aba começa com `[TESTE]`.
- O endereço é `127.0.0.1:4180`.

## O que dá para testar

Todas as telas usam as Edge Functions e as regras do banco do sistema publicado:

- cadastro de obras com seus clientes, tipos de peça, placas, pilares, calhas e moldes de canal;
- pedidos e orçamentos, com itens, edição e exclusão;
- planejamento: simulação, confirmação da fila, calendário, feriados e semana padrão;
- produção: conclusão das etapas, desfazer com responsável e motivo, retirada de unidade e ajuste de atraso;
- etiquetas: geração ao aprovar, impressão em lote e etiqueta avulsa;
- configurações de engenharia.

## Painel dos dados de teste

Clique no selo do cabeçalho ou abra `http://127.0.0.1:4180/__local/`. O painel mostra:

- quantos clientes, obras, tipos de peça, pedidos, unidades e etiquetas existem no banco de teste;
- a pasta do banco, a data de criação e as migrations aplicadas;
- o botão **Zerar dados de teste**, que apaga tudo e recria o banco. Ele pode incluir ou não os dados de exemplo.

## Opções

| Comando | Efeito |
| --- | --- |
| `npm run local` | Abre o ambiente. Cria o banco na primeira vez. |
| `npm run local:reset` | Apaga os dados de teste e recria o banco antes de abrir. |
| `npm run local -- --empty` | Cria o banco sem os dados de exemplo. Só tem efeito quando o banco é criado. |
| `npm run local -- --memory` | Usa um banco só em memória, descartado ao encerrar. |
| `npm run local -- --port 4181` | Usa outra porta. |
| `npm run local -- --data-dir <pasta>` | Guarda o banco em outra pasta. |
| `npm run local -- --no-open` | Não abre o navegador. |
| `npm run local:check` | Verifica o fluxo completo num banco temporário. |

Só um terminal por vez pode abrir o mesmo banco. Se outro já estiver aberto, o comando mostra o endereço dele. Se o terminal anterior foi fechado à força, o comando seguinte normalmente percebe isso sozinho. Se não perceber, a mensagem indica o arquivo de trava que pode ser apagado.

## Onde ficam os dados

O banco fica em `%LOCALAPPDATA%\PRELUX\ambiente-local\banco`. A pasta fica fora do repositório e do OneDrive, porque a sincronização pode corromper os arquivos do PostgreSQL. Para usar outra pasta, defina a variável `PRELUX_LOCAL_DIR` ou use `--data-dir`. O servidor recusa pastas dentro do repositório ou do OneDrive.

Para apagar tudo, use o painel ou `npm run local:reset`. Também é possível apagar a pasta com o servidor fechado.

## Como a produção fica protegida

- O servidor reescreve a configuração da página para o endereço local. Ao abrir, ele confere todas as páginas da `dist/` e se recusa a continuar se alguma ainda tiver um endereço `supabase.co`.
- A página recebe uma política de segurança que só permite conexões com o próprio endereço local. O navegador bloqueia qualquer chamada ao Supabase.
- As Edge Functions rodam no Node com um cliente local no lugar do `supabase-js`. Esse cliente só conversa com o banco local e não acessa a rede.
- O ambiente não lê chaves do Supabase. Ele usa chaves locais que só valem neste servidor.
- A porta 4180 é diferente da porta do `npm start`. O navegador guarda cache e dados offline separados para cada endereço.

O `npm start` continua abrindo a cópia da pasta `dist/` ligada ao Supabase publicado. Não use esse comando para testes com dados fictícios.

## Diferenças em relação à produção

- O banco é o PostgreSQL do PGlite, que roda dentro do Node. O schema é o mesmo dos testes: o retrato de produção e as migrations a partir da `020`.
- As Edge Functions rodam no Node, e não no Deno. O ambiente oferece apenas `Deno.serve` e `Deno.env`, que são o que as funções usam.
- O cliente local implementa a parte do `supabase-js` que as funções usam hoje. Um recurso ainda não suportado gera um erro explícito no terminal, que começa com "Ambiente local:" e termina com "ainda não é suportado".
- O calendário começa com a configuração padrão, de segunda a sexta com 480 minutos, e sem feriados. A configuração de produção não é copiada.
- As etiquetas impressas no teste têm a aparência das reais, com dados fictícios. Descarte-as para não confundi-las com peças da fábrica.
- Os registros do terminal mostram cada chamada, o tempo e o erro, quando houver.

## Manutenção

Os arquivos ficam em `scripts/local-env/`:

| Arquivo | Papel |
| --- | --- |
| `server.mjs` | Comando `npm run local`: opções, trava do banco e abertura do navegador. |
| `environment.mjs` | Servidor HTTP: páginas da `dist/`, Edge Functions e painel. |
| `database.mjs` | Cria e atualiza o banco PGlite. |
| `postgrest.mjs` | Cliente local compatível com o `supabase-js` usado pelas funções. |
| `edge-runtime.mjs` | Carrega as Edge Functions no Node. |
| `seed.sql` | Organização, calendário, moldes e parâmetros iniciais. |
| `sample-data.mjs` | Obra, peças e pedido de exemplo, criados pelas próprias funções. |
| `preflight.mjs` | Confere o Node e o PGlite antes de abrir. |
| `check.mjs` | Verificação de ponta a ponta usada pelo `npm run local:check`. |

Uma migration nova em `database/` com número `020` ou maior é aplicada na próxima abertura. Se o arquivo de uma migration já aplicada mudar, o terminal avisa. Nesse caso, use `npm run local:reset`.

Depois de mudar Edge Functions, migrations ou o próprio ambiente, execute `npm run local:check`. A verificação usa um banco temporário e não mexe nos dados de teste.
