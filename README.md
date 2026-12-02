# Estante

Leitor e caderno de anotações de PDF. Roda no navegador, é instalável (PWA) e guarda tudo **no próprio aparelho** (IndexedDB). Você sobe o seu PDF, lê, marca onde parou e anota por capítulo e por trecho. Exporta tudo em Markdown para o Obsidian.

Status: **fase 1** (um aparelho, sem conta, sem sincronização).

## Como rodar

```bash
npm install
npm run dev          # desenvolvimento, http://localhost:5173
npm test             # testes do núcleo (posição, notas, capítulos, export, banco)
npm run build        # checa tipos e gera dist/ (site estático + service worker)
npm run preview      # serve dist/ em http://127.0.0.1:4173
```

Prova ponta a ponta (precisa do Chromium do Playwright: `npx playwright install chromium`):

```bash
npm run prova
```

Prova com o seu PDF real (não vai para o repositório; `*.pdf` está no `.gitignore`):

```bash
node scripts/prova-pdf-real.mjs /caminho/livro.pdf 100
```

Confere que as páginas 1 e N renderizam com tinta (PDF escaneado em branco = falha) e que a capa aparece na estante.

Marcações e faixas de capítulo (serve também com PDF escaneado):

```bash
node scripts/prova-marcas.mjs /caminho/livro.pdf
```

Recursos do PDF.js (wasm do JBIG2, CMaps, fontes, perfis ICC) são copiados de `node_modules` para `public/pdfjs` por `scripts/copiar-pdfjs.mjs`, que roda sozinho antes de `dev` e `build`. Sem eles, PDF escaneado abre em branco.

Gera um PDF sintético de 320 páginas, importa, rola até a p. 150, recarrega, confere a posição, cria 5 notas (3 com trecho selecionado), exporta o `.md`, confere 390 px e paisagem sem rolagem horizontal. Saída em `prova-saida/` (cópias em `docs/prova/`).

Para usar no celular: `npm run build`, sirva `dist/` por HTTPS (o service worker e a instalação exigem HTTPS) e use “Adicionar à tela inicial”. Não há deploy configurado.

## O que faz

- **Estante**: grade de capas (capa = página 1 gerada na importação), cartão “Adicionar PDF” na grade, progresso sobre a capa. Título e autor vêm dos metadados; sem metadados, do nome do arquivo.
- **Leitor**: páginas renderizadas sob demanda (PDF.js), só as próximas da tela ficam na memória. Largura da página = largura da tela (até 900 px), então serve em retrato e paisagem. Barras somem ao rolar; toque na página as traz de volta. Modo noite.
- **Posição**: página + fração da página, salva ao parar de rolar e ao sair; volta no mesmo pixel ao reabrir ou ao girar o aparelho.
- **Capítulos por faixa de páginas**: você escolhe nome, página inicial e final (validação: dentro do livro, fim não antes do começo), edita e remove depois. Capítulos do índice do PDF (2 níveis) continuam valendo e vão até o início do próximo. A tela de leitura mostra o capítulo da página atual (no topo e num selo discreto quando as barras somem).
- **Marcação colorida** (amarelo, verde, azul, rosa, laranja): botão “Marcar” → arraste um retângulo sobre a página (funciona em PDF escaneado, sem texto). Ao soltar, abre a folha da marcação: cor e **nota opcional** (salvar sem texto vale). Marca com nota mostra um ponto discreto. **Tocar numa marca abre a folha dela** (nunca apaga): trocar a cor, editar a nota, ou **Remover marcação** (dois toques: o primeiro só arma). O retângulo é guardado em % da página, então sobrevive a zoom e a girar o aparelho. Com texto selecionado, “Marcar trecho” marca a seleção, uma marca por linha.
- **Notas**: por página/capítulo e, se houver texto selecionado, por trecho (guarda o trecho citado). Cada nota tem data. Editar e apagar uma nota; o livro e a posição não são tocados.
- **Exportar**: Markdown do livro inteiro ou de um capítulo, com a faixa de cada capítulo, as notas e as marcações (cor, página e área).

### Formato do `.md`

```markdown
---
livro: "Título"
autor: "Autor"
capitulos: ["Canto I", "Canto II"]   # na exportação de um capítulo: capitulo: "Canto II" e paginas: "12-20"
data: 2026-12-02
---

# Título

## Canto I

_p. 1–10_

- **p. 3** · 2026-12-02 — texto da nota
  > trecho selecionado

**Marcações**

- **p. 5** · cor: rosa · área x 12%, y 18%, 73×5%
  > abismo   (nota da marcação, quando existir)
```

Exemplos gerados pelas provas: [`docs/prova/exemplo-exportado.md`](docs/prova/exemplo-exportado.md) e, com marcações, notas e faixas, [`provas/marcas-nota/exemplo-exportado.md`](provas/marcas-nota/exemplo-exportado.md) (prints a 390 px na mesma pasta).

## Estrutura

| Pasta | O quê |
|---|---|
| `src/core` | Regras puras, sem DOM, testadas: posição, capítulos e faixas, notas, marcações, exportação |
| `src/store` | IndexedDB (`livros`, `arquivos`, `posicoes`, `notas`, `capas`, `marcas`; esquema v5, migra de v1 a v4 sem perder nada; `sync` e `config` guardam só versões e o cursor de sincronização) |
| `src/pdf.ts` | PDF.js: abrir, metadados, índice |
| `src/core/sync.ts` | Núcleo puro da sincronização: relógio, versão por campo, `mesclar` (testado) |
| `src/sync` | Cliente (lotes, cursor), configuração local, controlador automático |
| `servidor/` | API Node + Postgres 16 em Docker (`docker-compose.yml`, `.env.example`) |
| `src/ui` | Telas: biblioteca, leitor, anexar PDF, folha de sincronização |
| `scripts` | PDF de teste, ícones, prova ponta a ponta |

## Sincronização (fase 2, opcional)

Sincroniza **lista de livros, posição de leitura, capítulos, notas e marcações** entre aparelhos, pelo **seu** Postgres em Docker. **O arquivo PDF não é sincronizado**: fica no aparelho onde foi adicionado; no outro, a estante mostra o livro com a etiqueta "PDF só em outro aparelho" e você anexa o mesmo PDF (o app confere o número de páginas).

Conflito: vale a escrita mais recente **por campo** (relógio lógico híbrido; empate decidido pelo id do aparelho), então duas posições divergentes sempre convergem para a mesma. Remoções viajam como marca de exclusão; histórico não se perde.

```bash
cd servidor
cp .env.example .env        # troque POSTGRES_PASSWORD e ESTANTE_TOKEN (openssl rand -hex 32); .env não vai ao git
docker compose up -d --build
curl http://127.0.0.1:8787/saude
```

| Item | Valor |
|---|---|
| API | `ESTANTE_BIND:ESTANTE_PORTA` (padrão `127.0.0.1:8787`; no Wi-Fi de casa use o IP da máquina) |
| Postgres | sem porta publicada; só a API o alcança pela rede interna do compose |
| Autenticação | `Authorization: Bearer <ESTANTE_TOKEN>` (≥ 24 caracteres); sem token ou errado = 401; 20 falhas/min por IP = 429 |
| CORS | só as origens em `ORIGENS` |
| No app | Estante → botão ⇅ → endereço do servidor + token |

**Fora de casa** o app publicado (https) só fala com servidor https (o navegador bloqueia http). Opções gratuitas: Tailscale Funnel ou Cloudflare Tunnel apontando para a porta da API (exige conta gratuita e autorização do dono). Alternativa paga: VPS.

Prova com dois perfis de navegador e Postgres descartável: `npm run prova:sync` (imagens em `provas/sync/`).

## Build e publicação

`npm run build` grava em `docs/`, a pasta que o GitHub Pages publica; `git push` de mudanças em `docs/` atualiza o site. As provas (`scripts/prova*.mjs`) constroem num diretório próprio (`prova-saida/site`) e não tocam em `docs/`.

## Fora da fase 1

Player de audiobook do YouTube com marcadores de tempo (fase 2), empacotar para loja com Capacitor (fase 3), várias contas, OCR, busca no texto, remover livro da estante.

## Regras

Só PDF que você possui. O PDF nunca é enviado a servidor; a sincronização é opcional e vai só ao servidor que você mesmo roda. Nenhum áudio é baixado nem extraído.
