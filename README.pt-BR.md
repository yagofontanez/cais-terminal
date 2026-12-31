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

### No Windows

Além do Rust, do Node.js e do pnpm, precisa da carga de trabalho "Desenvolvimento para desktop com C++" do Visual Studio.

```sh
pnpm app                 # desenvolvimento
pnpm app:build:windows   # gera src-tauri/target/release/bundle/nsis/Cais_0.1.0_x64-setup.exe
```

Os terminais abrem no PowerShell. Spotify, ditado, eclipse no ritmo da música e próxima reunião ainda não existem no
Windows, e o rádio dos agentes avisa mas não ouve respostas. As cópias separadas começam sem `node_modules`: instale as dependências nelas.

## Atalhos

No Windows, ⌘ com uma letra é Ctrl+Shift, e com o resto é Ctrl. Dividir para baixo é Ctrl+Shift+S.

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
| ⌘I | Missões |
| ⌘R, ou pinça na tela inicial | Galáxia; Esc volta |
| ⌘., ou abrir a pinça na tela inicial | Cidade do código; Esc volta |
| ⌘U | Uso e custo |
| ⌘↵ | Enviar agora, sem esperar na fila, enquanto o agente trabalha |
| Segurar ⌥ direita | Ditar a mensagem ou responder ao rádio; Esc cancela |
| ⌘L | Música: playlists, faixas e volume |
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

## Contas do Claude

Para usar mais de uma conta, abra `⌘P` e escolha **Contas do Claude**. Você entra uma vez em cada uma e depois troca pelo nome
que aparece ao lado do modelo, sem perder a conversa. Quando o limite de uma acaba, o Cais oferece continuar com outra; ele nunca troca sozinho.

- Cada projeto lembra a conta escolhida na tela inicial dele. Os outros usam a conta padrão, que você define em **Contas do Claude**.
- Cada conta a mais fica numa pasta em `~/.cais/accounts`, com login próprio, feito e guardado pelo próprio Claude Code.
  Conversas, skills, plugins e configurações são os mesmos do `~/.claude`. No Windows, arquivos soltos como o `settings.json` são copiados quando a conversa abre.
- A primeira mensagem depois da troca relê a conversa inteira, então gasta mais do limite da conta nova.
- Conectores do claude.ai e logins de servidores MCP remotos são de cada conta: autorize de novo na nova.
- Os limites mostrados são os últimos que o Claude Code salvou.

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
As respostas de `/usage` e `/context` aparecem em barras, com os limites do plano e o que ocupa o contexto.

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

## Ditado

Segure a tecla `⌥` da direita, fale e solte: o texto entra na mensagem, onde está o cursor. O botão de microfone faz o mesmo com
um clique. É o reconhecimento de fala do próprio macOS, em português e só no Mac: nenhum áudio é enviado. Na primeira vez o macOS
pede permissão de Microfone e de Reconhecimento de Fala.

## Cópias separadas

Na tela inicial, ligue **Cópia separada** para o agente trabalhar numa cópia do projeto, sem mexer nos seus arquivos nem nos
de outro agente. É um [git worktree](https://git-scm.com/docs/git-worktree) em `~/.cais/worktrees`, num branch próprio que parte
do seu último commit; `node_modules` e `.env` ignorados pelo git vão junto. No fim, `⌘G` revisa, faz o commit e junta a cópia no
branch em que o projeto está, ou descarta tudo. Se os dois lados mudaram as mesmas linhas, o conflito é resolvido na cópia,
nunca no projeto. Fechar uma cópia que ainda tem trabalho a deixa guardada na tela inicial. A conversa do Claude continua no
projeto depois que a cópia some; a do opencode, não.

## Missões

`⌘I` abre a lista. Escreva uma tarefa, ou cole uma lista para criar várias, escolha o limite de custo e quantos agentes trabalham
ao mesmo tempo, e clique em Começar. Cada missão roda numa cópia separada: nada é juntado ao projeto antes de você revisar.

- O limite é dividido entre as missões e contado a preço de tabela da API. O último passo pode passar um pouco dele. Quem gasta a
  sua parte volta para a lista e continua se sobrar.
- Em **Automático**, o Claude decide quais comandos são seguros; em **Só edições**, ele só edita arquivos e espera você no resto.
  O opencode segue as permissões da configuração dele.
- Se o limite do seu plano acabar, as missões esperam ele voltar. Se faltarem mais de 12 horas, elas param.
- O computador fica acordado enquanto os agentes trabalham, mas com a tampa fechada ele dorme. Fechar o Cais para as missões.

## Vercel

Em projetos ligados com `vercel link`, o topo mostra o último deploy. Clique para ver os outros e mandar o log de um que falhou
para o agente. O Cais usa a [CLI da Vercel](https://vercel.com/docs/cli) já conectada à sua conta, só para ler.

## Prévia do site

`⌘E` encontra os servidores iniciados dentro da pasta do projeto e abre a página ao lado da conversa. Capturar anexa uma imagem
da página à mensagem. A página roda separada, sem acesso ao Cais.

**Apontar** deixa você clicar num elemento do site e dizer o que mudar. O agente recebe o elemento, a imagem com ele marcado e,
quando dá para descobrir, o arquivo: o Cais lê o que React, Vue, Svelte e Astro deixam na página em desenvolvimento.

**Desenhar** deixa você rabiscar por cima do site com seta, caneta, caixa e texto, como "isso vai para cá". O agente recebe a imagem com o
desenho e o que está embaixo de cada marca, e transforma em código. A página fica parada depois da primeira marca. `⌘Z` desfaz.

**Cliente** chama alguém difícil para olhar o site: o apressado, a avó ou o desconfiado. Eles leem a página aberta e reclamam em voz alta,
mostrando onde, e cada reclamação vira um pedido com Arrumar isto. Só leem: não clicam nem preenchem nada. O texto da página vai para
o seu agente (no Claude, com o modelo Haiku), sem o que foi digitado nos campos. Com três telas abertas, olham o site no celular.
Com o microfone em uso, a reclamação sai só por escrito.

Quando um script da página quebra, a prévia mostra o erro e oferece pedir a correção. No Mac, com o teclado dentro do site, `⌘R` recarrega,
`⌘[` e `⌘]` voltam e avançam, e os atalhos principais do Cais, como `⌘E` e `⌘P`, continuam valendo.

**Três telas** mostra o site no celular, no tablet e no computador, lado a lado, em janelas de 390, 820 e 1280 de largura reduzidas para
caber. Elas seguem a que você está usando, na rolagem e no endereço, dentro do mesmo site. Cliques e textos digitados não se repetem,
para nada ser enviado três vezes. Dá para apontar em qualquer uma, e o agente fica sabendo em qual foi; Capturar anexa as três. Elas
mostram o layout de cada tamanho, não o navegador de um celular de verdade.

## Banco de dados

O botão do banco, no topo, mostra as tabelas do projeto ao lado da conversa e responde perguntas em português, como "quais pedidos
falharam hoje?". O Cais procura nos arquivos `.env` do projeto um endereço `postgres://` ou um projeto do Supabase com
`SUPABASE_ACCESS_TOKEN`, e só conecta depois que você clica em Ligar. A chave continua no arquivo.

É só leitura: no Supabase, as consultas rodam com um usuário que só pode ler; no Postgres, em uma transação de leitura que é sempre
desfeita, com limite de 15 segundos. Aparecem até 200 linhas.

Quem monta a consulta é o agente. Ele recebe a pergunta e os nomes, tipos e comentários das tabelas e colunas, e às vezes as opções de
uma coluna, como os tipos de status. As linhas ele não vê, a não ser que você clique em Levar para a conversa.

## Céu dos agentes

Na tela inicial, cada conversa aberta corre pelo anel do planeta, ou em volta dele, na cor do projeto: brilha enquanto trabalha, pulsa quando espera você e vira
estrela cadente quando termina. As conversas do histórico, até 150 de cada agente, são estrelas fixas, e cada projeto forma a sua
constelação. Clique num corpo ou numa estrela para abrir a conversa.

## Galáxia

`⌘R`, ou o gesto de pinça na tela inicial, afasta a câmera: cada projeto é um planeta, maior conforme os tokens já usados nele.
Clique em um para voar até ele; Esc volta para onde você estava.

## Cidade do código

`⌘.`, um clique no planeta ou abrir a pinça na tela inicial pousa no projeto. Cada pasta é um bairro e cada arquivo é um prédio,
mais alto quanto maior. As luzes acendem nos arquivos em que um agente mexeu, com um facho onde ele está agora. Isso vale para as
conversas desenhadas pelo Cais, não para o agente aberto no terminal.

Clique num prédio para ver o arquivo, chamar um agente para ele ou abrir no editor. Em projetos grandes aparecem os 3.000 maiores
arquivos; o que o `.gitignore` ignora fica de fora.

## Relatório do que foi feito

Clique direito no projeto, ou `⌘P` e "relatório". Escolha os projetos e o período, e o agente escreve em português, sem termos
técnicos, a partir dos seus commits e das conversas. Só o agente recebe esse conteúdo, e o texto é seu para corrigir e copiar.

## Rádio dos agentes

Ligue em **Ambiente**. Quando uma conversa que você não está vendo termina ou espera você, a música abaixa e uma voz avisa.
Segure a `⌥` direita para responder. A mensagem é lida de volta antes de ir; `⌥` de novo troca, Esc cancela.

Por voz, só dá para permitir comandos curtos e sem perigo e edições em arquivos do projeto, com um "sim" ou "pode" claro.
No resto, o rádio pede que você olhe a tela. Ele fica quieto enquanto o microfone está em uso, como numa chamada. A voz e o
reconhecimento são do macOS: nenhum áudio sai do Mac.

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

`⌘L`, ou um clique na capa, abre a janela de música: aleatório, repetir, volume e posição na faixa. Cole o link de uma playlist,
álbum, artista ou música para guardar; clique na capa para tocar e no nome para ver as faixas. As guardadas também aparecem no `⌘P`.
O Spotify não lista suas playlists sem login, por isso o link. Nome, capa e até 100 faixas vêm da página pública dele; para uma
playlist privada, você escolhe o nome. Uma busca digitada ali abre os resultados no Spotify.

## Ambiente

O botão de nuvem na lateral reúne o que cria o clima:

- **Som de fundo**: chuva, café ou ruído. Abaixa sozinho enquanto o Spotify toca.
- **Céu**: a Lua na fase de hoje, calculada no Mac, nos projetos que têm a Lua. Com a sua cidade, a tela inicial mostra chuva, nuvens e pôr do sol.
- **Letra**: passa sobre o eclipse, no tempo da música.
- **Eclipse no ritmo da música**: a coroa pulsa na batida do que toca no Spotify. Precisa do macOS 14.2 e da permissão de Gravação de Áudio do Sistema.
- **Agenda**: a próxima reunião no topo, com botão para entrar na chamada. Lê o app Calendário, com as contas que você tem no macOS.

Para seguir a música, o Cais ouve só o Spotify, com a tela inicial à vista e a música tocando. O som vira dois números, batida e
volume, e nunca é gravado.

A agenda não sai do Mac. A letra e o clima usam a internet, e só depois que você liga: o nome da música vai para o
[LRCLIB](https://lrclib.net); a busca e a cidade escolhida, para o [Open-Meteo](https://open-meteo.com).

## Temas

![Os oito temas](docs/themes.png)

Oito temas em `⌘,`: Eclipse, Abissal, Mata, Vinho e Breu são escuros; Dia, Areia e Neblina são claros. Automático segue o macOS.
Cada projeto escolhe uma entre doze cores. O Claude abre com o tema claro ou escuro que combina com o fundo;
uma conversa já aberta mantém o dela até ser reaberta.

Para criar um tema, adicione uma entrada em `THEMES` (`src/theme.ts`). Os testes conferem se o texto fica legível.

## Visual

O fundo é um eclipse desenhado em tempo real (`src/eclipse.ts`). Cada projeto
escolhe o seu astro em `⌘,`: Saturno, Lua, Júpiter ou buraco negro. A Lua é real: a foto e o mapa de relevo da NASA
numa esfera, iluminada na fase de hoje (`src-tauri/moon.py` prepara as texturas). Cada projeto tem uma coroa (`src/theme.ts`).
O disco fica no centro na tela inicial e vai para o canto quando há um terminal. Ele só anima na tela inicial
ou enquanto alguma conversa trabalha ou espera resposta; no resto do tempo fica parado para poupar bateria.
A coroa acompanha os agentes: um arco corre pela borda enquanto trabalham, o brilho pulsa quando esperam você e uma onda de luz
sai do disco quando terminam.

## Código

- `src-tauri/src/pty.rs`: processos, fluxo de saída, status e notificações
- `src-tauri/src/chat.rs` e `src/chat.ts`: processo do agente e mensagens do Claude
- `src-tauri/src/opencode.rs` e `src/opencode.ts`: o mesmo para o opencode
- `src/Conversation.tsx`, `src/Composer.tsx` e `src/attachments.ts`: aparência da conversa, escrita e anexos
- `src/output.ts` e `src/OutputCard.tsx`: respostas de comandos como `/usage`
- `src-tauri/src/claude.rs`: hooks e histórico de conversas
- `src-tauri/src/accounts.rs`, `src/accounts.ts` e `src/AccountsDialog.tsx`: contas do Claude
- `src/store.ts`: estado e ações; `src/layout.ts`: divisões; `src/term.ts`: xterm
- `src-tauri/src/git.rs` e `src/ReviewPanel.tsx`: revisão, commit e push
- `src-tauri/src/work.rs`: cópias do projeto
- `src/missions.ts`, `src/MissionsDialog.tsx` e `src-tauri/src/awake.rs`: missões e computador acordado
- `src-tauri/src/vercel.rs`, `src/deploys.ts` e `src/DeploysDialog.tsx`: Vercel
- `src-tauri/src/voice.rs`, `src/voice.ts` e `src/Dictation.tsx`: ditado
- `src-tauri/src/music.rs` e `src/pulse.ts`: batida da música para o eclipse
- `src-tauri/src/agenda.rs` e `src/agenda.ts`: próxima reunião
- `src-tauri/src/web.rs`, `src/sky.ts`, `src/lyrics.ts` e `src/Verse.tsx`: clima, Lua e letra
- `src/sounds.ts` e `src/Ambient.tsx`: sons e janela Ambiente
- `src-tauri/src/preview.rs` e `src/PreviewPanel.tsx`: prévia do site
- `src-tauri/src/screens.js`: mantém as telas da prévia juntas
- `src-tauri/src/draw.js`, `src/draw.ts` e `src/DrawBar.tsx`: desenhar por cima do site
- `src-tauri/src/client.rs`, `src-tauri/src/client.js`, `src/client.ts` e `src/ClientBar.tsx`: o cliente difícil
- `src-tauri/src/element.js` e `src-tauri/src/errors.js`: o que os scripts da prévia sabem dos elementos, e os erros da página
- `src-tauri/src/db.rs`, `src/data.ts` e `src/DataPanel.tsx`: banco de dados do projeto
- `src-tauri/src/point.js` e `src/point.ts`: apontar um elemento do site
- `src/stars.ts` e `src/Heavens.tsx`: conversas em órbita e constelações
- `src/galaxy.ts` e `src/GalaxyView.tsx`: galáxia
- `src/town.ts`, `src/skyline.ts`, `src/TownView.tsx` e `src-tauri/src/town.rs`: cidade do código
- `src/report.ts`, `src/period.ts`, `src/ReportDialog.tsx` e `src-tauri/src/report.rs`: relatório
- `src-tauri/src/radio.rs`, `src/onair.ts`, `src/spoken.ts` e `src/RadioBar.tsx`: rádio dos agentes
- `src-tauri/src/tray.rs` e `src/tray.ts`: barra de menus
- `src-tauri/src/usage.rs` e `src/UsageDialog.tsx`: uso e custo
- `src-tauri/src/spotify.rs`, `src/useSpotify.ts` e `src/MusicDialog.tsx`: Spotify e janela de música
- `src/eclipse.ts`, `src/theme.ts` e `src/styles.css`: visual
- `src-tauri/icon.py`: desenha o ícone
- `site/`: a página de divulgação, em Astro, com o céu e a cidade de `src/`. Para abrir: `cd site && pnpm install && pnpm dev`. Publicar em caisterminal.online: `./deploy/publicar.sh`

## Créditos

O visual é inspirado no [T3 Code](https://github.com/pingdotgg/t3code). O Cais é um projeto separado, sem ligação com ele.

## Licença

[MIT](LICENSE). As dependências e fontes estão em [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
