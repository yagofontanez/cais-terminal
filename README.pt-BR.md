# Cais

[English](README.md)

![Tela inicial do Cais](docs/home.jpg)

Terminal para trabalhar em vários projetos na mesma janela, com o Claude Code e o opencode integrados.

Rust (Tauri 2, portable-pty) cuida dos processos; React e xterm.js cuidam da interface.

## Rodar

Precisa de macOS, [Rust](https://rustup.rs), Node.js e pnpm. O [Claude Code](https://code.claude.com/docs) e o
[opencode](https://opencode.ai) são opcionais.

```sh
pnpm install
pnpm app         # desenvolvimento, com dados separados do app instalado
pnpm app:build   # gera src-tauri/target/release/bundle/macos/Cais.app
pnpm test && (cd src-tauri && cargo test)
```

Depois do build, arraste o `Cais.app` para Aplicativos.

## Atalhos

| Tecla | Ação |
| --- | --- |
| ⌘P | Buscar projeto ou ação |
| ⌘O | Escolher uma pasta |
| ⌘1 a ⌘9 | Ir para o projeto |
| ⌘N | Tela inicial do projeto, para começar uma conversa (ou um comando, com `!`) |
| ⌘Y | Conversas anteriores do projeto |
| ⌘J | Ir para a conversa que precisa de você |
| ⌘G | Revisar mudanças e fazer commit |
| ⌘E | Prévia do site |
| ⌘U | Uso e custo |
| ⌘↵ | Enviar agora, sem esperar na fila, enquanto o agente trabalha |
| ⌘T | Novo terminal |
| ⌘D, ⇧⌘D | Dividir para a direita, para baixo |
| ⌥⌘ setas | Mudar de divisão |
| ⌃Tab | Próxima aba |
| ⌘W | Fechar |
| ⌘F, ⌘K | Buscar, limpar |
| ⌘↑, ⌘↓ | Comando anterior, próximo comando no terminal |
| ⌘, | Aparência: tema e cor do projeto |
| ⌘B | Mostrar ou esconder a lateral |
| ⌘+, ⌘-, ⌘0 | Tamanho da letra |

Clique direito em um projeto na lateral para renomear, trocar a cor, reordenar ou remover.

## Como o Claude é integrado

Cada aba do Claude roda `claude` na pasta do projeto com um ID de conversa próprio, guardado para ser
retomado com `--resume` quando o app reabre. O estado (trabalhando, esperando, terminou) vem de hooks passados
por `--settings`: eles somam às suas configurações e não alteram nada em `~/.claude`.

Projetos e abas ficam em `~/Library/Application Support/dev.cais.terminal/state.json`.

## Terminal

No zsh, cada comando vira um bloco com o resultado, o tempo que levou e botões para copiar a saída ou digitar o comando de novo.
O Cais carrega `src-tauri/shell/zshenv`, que roda a sua configuração e depois marca onde cada comando começa e termina;
nenhum arquivo seu é alterado. O seu prompt fica na linha em que você digita e vira só `❯` depois que o comando roda.
O Cais também usa cores mais suaves no `eza`, a não ser que `EZA_COLORS` já esteja definida.

## opencode

Na tela inicial, escolha entre Claude, opencode e Terminal; o Cais lembra a última escolha. As abas do opencode rodam
`opencode acp`, que fala o [Agent Client Protocol](https://agentclientprotocol.com). Modelos, agentes e permissões vêm da sua
configuração do opencode; por padrão, ele edita arquivos e roda comandos sem perguntar. No terminal próprio do opencode,
o Cais não sabe se ele está trabalhando ou esperando.

## Atalhos

Na tela inicial, `/` abre a lista de atalhos: os comuns primeiro, depois as skills, os plugins e os comandos do projeto,
informados pelo próprio Claude Code ou opencode (no opencode, depois de abrir a primeira conversa). Enter roda, Tab completa para escrever os argumentos, Esc fecha a lista.

## Conversas

O Cais desenha a conversa: respostas formatadas, diferenças nos arquivos, permissões e perguntas respondidas com um clique.
Para anexar imagens, PDFs e outros arquivos, arraste, cole ou use o botão de clipe. O botão no topo leva a mesma conversa
para o terminal do Claude ou do opencode e de volta. Antes de rodar um deles numa pasta ainda não confiável, o Cais pergunta se você confia nela.

Enquanto o agente trabalha, Enter coloca a mensagem na fila; ela é enviada quando a resposta termina. Se você parar o agente
ou der erro, a fila fica em pausa até você continuar.

## Revisar e fazer commit

`⌘G` mostra os arquivos alterados do projeto. Aceitar um trecho é o mesmo que `git add -p`; sem nada aceito, o commit leva tudo.
O que você descarta pode ser trazido de volta até fechar o app. A mensagem pode ser escrita pelo Claude ou pelo opencode.
Os commits feitos ali têm só você como autor: linhas `Co-authored-by` são removidas.

## Prévia do site

`⌘E` encontra os servidores iniciados dentro da pasta do projeto e abre a página ao lado da conversa. Capturar anexa uma imagem
da página à mensagem. A página roda separada, sem acesso ao Cais.

## Barra de menus

O ícone na barra de menus do Mac mostra quem está trabalhando ou esperando. Dá para permitir ou recusar um pedido por ali;
comandos longos demais para ler no menu só podem ser permitidos no app.

## Uso e custo

`⌘U` soma o custo por conversa e por projeto, contado pelo próprio Claude e opencode, a preço de tabela da API.
Com assinatura, é uma estimativa, não uma cobrança.

## Atualizar

Depois de `pnpm app:build`, o Cais instalado percebe a versão nova em até 15 segundos e mostra o botão Atualizar no topo.
Ele troca o app e reabre (`src-tauri/src/update.rs`). Se a pasta do projeto mudar de lugar, compile e instale à mão uma vez.

## Spotify

O player controla o app do Spotify no Mac por AppleScript: funciona na conta grátis, sem login nem chave.
Na primeira vez o macOS pede permissão de Automação.

## Temas

![Os oito temas](docs/themes.png)

Oito temas em `⌘,`: Eclipse, Abissal, Mata, Vinho e Breu são escuros; Dia, Areia e Neblina são claros. Automático segue o macOS.
Cada projeto escolhe uma entre doze cores. O Claude abre com o tema claro ou escuro que combina com o fundo;
uma conversa já aberta mantém o dela até ser reaberta.

Para criar um tema, adicione uma entrada em `THEMES` (`src/theme.ts`). Os testes conferem se o texto fica legível.

## Visual

O fundo é um eclipse desenhado em tempo real (`src/eclipse.ts`). A Lua é real: a foto e o mapa de relevo da NASA
numa esfera que gira devagar (`src-tauri/moon.py` prepara as texturas). Cada projeto tem uma coroa (`src/theme.ts`).
O disco fica no centro na tela inicial e vai para o canto quando há um terminal. Ele só anima na tela inicial
ou enquanto alguma conversa trabalha ou espera resposta; no resto do tempo fica parado para poupar bateria.
A coroa acompanha os agentes: um arco corre pela borda enquanto trabalham, o brilho pulsa quando esperam você e uma onda de luz
sai do disco quando terminam.

## Código

- `src-tauri/src/pty.rs`: processos, fluxo de saída, status e notificações
- `src-tauri/src/chat.rs` e `src/chat.ts`: processo do agente e mensagens do Claude
- `src-tauri/src/opencode.rs` e `src/opencode.ts`: o mesmo para o opencode
- `src/Conversation.tsx`, `src/Composer.tsx` e `src/attachments.ts`: aparência da conversa, escrita e anexos
- `src-tauri/src/claude.rs`: hooks e histórico de conversas
- `src/store.ts`: estado e ações; `src/layout.ts`: divisões; `src/term.ts`: xterm
- `src-tauri/src/git.rs` e `src/ReviewPanel.tsx`: revisão, commit e push
- `src-tauri/src/preview.rs` e `src/PreviewPanel.tsx`: prévia do site
- `src-tauri/src/tray.rs` e `src/tray.ts`: barra de menus
- `src-tauri/src/usage.rs` e `src/UsageDialog.tsx`: uso e custo
- `src-tauri/src/spotify.rs`: Spotify
- `src/eclipse.ts`, `src/theme.ts` e `src/styles.css`: visual
- `src-tauri/icon.py`: desenha o ícone

## Créditos

O visual é inspirado no [T3 Code](https://github.com/pingdotgg/t3code). O Cais é um projeto separado, sem ligação com ele.

## Licença

[MIT](LICENSE). As dependências e fontes estão em [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
