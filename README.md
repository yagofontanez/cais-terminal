# Cais

Terminal para trabalhar em vários projetos na mesma janela, com o Claude Code integrado.

Rust (Tauri 2, portable-pty) cuida dos processos; React e xterm.js cuidam da interface.

## Rodar

```sh
pnpm install
pnpm app         # desenvolvimento, com dados separados do app instalado
pnpm app:build   # gera src-tauri/target/release/bundle/macos/Cais.app
pnpm test && (cd src-tauri && cargo test)
```

## Atalhos

| Tecla | Ação |
| --- | --- |
| ⌘P | Buscar projeto ou ação |
| ⌘O | Escolher uma pasta |
| ⌘1 a ⌘9 | Ir para o projeto |
| ⌘N | Tela inicial do projeto, para começar uma conversa (ou um comando, com `!`) |
| ⌘Y | Conversas anteriores do projeto |
| ⌘J | Ir para o Claude que precisa de você |
| ⌘T | Novo terminal |
| ⌘D, ⇧⌘D | Dividir para a direita, para baixo |
| ⌥⌘ setas | Mudar de divisão |
| ⌃Tab | Próxima aba |
| ⌘W | Fechar |
| ⌘F, ⌘K | Buscar, limpar |
| ⌘B | Mostrar ou esconder a lateral |
| ⌘+, ⌘-, ⌘0 | Tamanho da letra |

Clique direito em um projeto na lateral para renomear, trocar a cor, reordenar ou remover.

## Como o Claude é integrado

Cada aba do Claude roda `claude` na pasta do projeto com um ID de conversa próprio, guardado para ser
retomado com `--resume` quando o app reabre. O estado (trabalhando, esperando, terminou) vem de hooks passados
por `--settings`: eles somam às suas configurações e não alteram nada em `~/.claude`.

Projetos e abas ficam em `~/Library/Application Support/dev.cais.terminal/state.json`.

## Atalhos do Claude

Na tela inicial, `/` abre a lista de atalhos: os comuns primeiro, depois as skills, os plugins e os comandos do projeto,
informados pelo próprio Claude Code. Enter roda, Tab completa para escrever os argumentos, Esc fecha a lista.

## Atualizar

Depois de `pnpm app:build`, o Cais instalado percebe a versão nova em até 15 segundos e mostra o botão Atualizar no topo.
Ele troca o app e reabre (`src-tauri/src/update.rs`). Se a pasta do projeto mudar de lugar, compile e instale à mão uma vez.

## Spotify

O player controla o app do Spotify no Mac por AppleScript: funciona na conta grátis, sem login nem chave.
Na primeira vez o macOS pede permissão de Automação.

## Visual

O fundo é um eclipse desenhado em tempo real (`src/eclipse.ts`). Cada projeto tem uma coroa (`src/theme.ts`).
O disco fica no centro na tela inicial e vai para o canto quando há um terminal. Ele só anima na tela inicial
ou enquanto algum Claude trabalha ou espera resposta; no resto do tempo fica parado para poupar bateria.

## Código

- `src-tauri/src/pty.rs`: processos, fluxo de saída, status e notificações
- `src-tauri/src/claude.rs`: hooks e histórico de conversas
- `src/store.ts`: estado e ações; `src/layout.ts`: divisões; `src/term.ts`: xterm
- `src-tauri/src/spotify.rs`: Spotify
- `src/eclipse.ts`, `src/theme.ts` e `src/styles.css`: visual
- `src-tauri/icon.py`: desenha o ícone
