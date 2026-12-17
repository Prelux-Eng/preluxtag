# Equipe PRELUX no VS Code

O Antigravity coordena a análise e confere o site no navegador. Codex implementa no repositório. Claude Code e uma sessão nova do Codex fazem revisão independente depois da implementação. As instruções comuns ficam em `AGENTS.md`; os agentes de análise e revisão do Antigravity ficam em `.agents/agents/`.

## Primeira configuração

1. No VS Code, pressione `Ctrl+Shift+P`, escolha **Tasks: Run Task** e execute **Equipe PRELUX: login Claude Code (WSL)**. Entre na sua conta Anthropic quando o Claude Code pedir. A sessão Claude Code do WSL ainda não estava autenticada quando esta equipe foi configurada.
2. Abra o painel do Antigravity e inicie um chat no repositório PRELUX. Se ele pedir login, entre na sua conta Google pelo próprio painel.

## Começar um trabalho

No chat do Antigravity, envie `/equipe-prelux` seguido do objetivo. Por exemplo:

```text
/equipe-prelux Investigue por que o catálogo 3D pode abrir vazio e proponha uma correção que preserve os cadastros atuais.
```

O Antigravity lê o projeto, chama `prelux-analista` para mapear a implementação existente e prepara um resumo de implementação com o escopo, arquivos, contratos existentes, critérios de aceite e validação indicada. Copie esse resumo para o painel Codex e peça que implemente. O Codex é o único agente que edita o checkout principal durante essa etapa. Em alterações visuais, o Antigravity usa o navegador para conferir a versão local depois da implementação.

## Revisão simultânea

Quando a alteração estiver pronta, execute **Equipe PRELUX: revisão cruzada (Codex + Claude)** em **Tasks: Run Task**. O VS Code inicia os dois revisores ao mesmo tempo e abre um terminal para cada resposta. Codex trabalha em modo somente leitura. Claude Code trabalha em modo Plan.

Confira os dois pareceres e cole-os na conversa do Codex. O Codex verifica os achados contra o diff, corrige os problemas confirmados e conclui a validação relevante.

## Uso e limites

Cada ferramenta usa a cota da própria conta. O VS Code não combina nem limita automaticamente tokens entre provedores. A equipe mantém no máximo dois subagentes Antigravity simultâneos e roda apenas uma revisão Codex e uma revisão Claude em paralelo. Para reduzir o gasto, a revisão cruzada é indicada para mudanças relevantes, não para ajustes triviais.

O Antigravity, Codex e Claude Code compartilham os arquivos e as regras do repositório, mas não trocam o histórico de conversa entre si. A passagem dos pareceres para o coordenador é feita pelo usuário no chat.
