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
- **Notas de livros** (aba): anote sobre qualquer livro, com ou sem PDF, página opcional; lista de todas as anotações (inclusive notas de marcações), com busca, edição, exclusão e exportação .md.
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
| `src/sync/github.ts` | Cliente da API de conteúdos do GitHub: estado, PDFs, erros legíveis |
| `servidor/` | Opção avançada: API Node + Postgres 16 em Docker (`docker-compose.yml`, `.env.example`) |
| `src/ui` | Telas: biblioteca, leitor, anexar PDF, folha de sincronização |
| `scripts` | PDF de teste, ícones, prova ponta a ponta |

## Livro padrão (domínio público, sem conta)

A estante sempre mostra *A Divina Comédia* (Dante; tradução de José Pedro Xavier Pinheiro, 1822–1882; 788 páginas; Public Domain Mark 1.0; fonte: archive.org/details/divinaComediaDante), com o selo "domínio público" e os créditos. Sem código, sem conta, sem internet na primeira vez para listar. O PDF (1,8 MB) só desce ao abrir o livro, com progresso, é conferido pelo `sha256` do `meta.json` e fica no aparelho: depois lê-se offline (o app guarda também os recursos do PDF.js para isso). Marcação, nota, capítulos, posição e `.md` funcionam como em qualquer livro.

- Arquivos: `livros-publicos/divina-comedia.pdf` e `.meta.json` neste repositório público. É a **única exceção** à regra "nenhum PDF no repositório público" (o `.gitignore` tem `!livros-publicos/*.pdf`). Só entra aqui obra de domínio público; edição comercial vai para o repositório privado.
- Fontes, em ordem: jsDelivr (`cdn.jsdelivr.net/gh/<repo>@main/livros-publicos/…`), API do GitHub (`Accept: application/vnd.github.raw`), `raw.githubusercontent.com`. Conteúdo com tamanho/`sha256` diferentes do meta é recusado e a próxima fonte é tentada. Sem nenhuma: "precisa de internet só uma vez; o livro fica salvo no aparelho".
- Pode ser modificado: o app relê o `meta.json` do repositório em segundo plano e atualiza título, autor, páginas e `sha256` esperado (um PDF já baixado não é trocado). Cache da jsDelivr pode levar horas; a API do GitHub é imediata.
- No aparelho o livro tem id `publico-divina-comedia`, para não colidir com uma pasta `livros/divina-comedia` do repositório privado. O livro público nunca é enviado ao repositório privado; se uma pasta privada tiver o mesmo `sha256`, não vira um segundo cartão.
- Prova: `node scripts/prova-publico.mjs provas/publico` (internet real, sem token).

## Sincronização (fase 2, opcional): repositório GitHub PRIVADO

Sem código, a Estante funciona 100% neste aparelho, sem internet. Com o **código de sincronização** (um token fine-grained do GitHub, colado uma vez por aparelho em ⇅ → Ajustes), seus **PDFs, lista de livros, posição, capítulos, notas e marcações** vão para um repositório **privado** seu, `estante-biblioteca`, e aparecem em qualquer aparelho. O repositório público do site (Pages) só tem o código do app: **nenhum livro**.

| No repositório privado | Conteúdo |
|---|---|
| `livros/<id>/livro.pdf` | o PDF (acima de 90 MB não é enviado: o app avisa) |
| `livros/<id>/meta.json` | título, páginas, tamanho, sha256 (o download é conferido contra ele) |
| `estado/<perfil>.json` | posição, capítulos, notas, marcações com nota (perfil padrão `principal`) |

**Como criar o código (único passo manual):** GitHub → crie o repositório privado `estante-biblioteca` → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token → *Repository access*: só `estante-biblioteca` → *Permissions → Contents: Read and write* → gerar, copiar e colar no app (o GitHub mostra uma única vez). Em outro aparelho, cole o mesmo código.

- Conflito: vale a escrita mais recente **por campo** (relógio híbrido; empate pelo id do aparelho). Duas posições divergentes sempre convergem. Gravação simultânea (409/422 do GitHub) é relida, mesclada e reenviada.
- O livro novo aparece no outro aparelho em segundos; o PDF só é baixado quando você abre o livro (uma vez, conferido por hash).
- O app recusa conectar a um repositório **público** e confere de novo antes de subir qualquer PDF.
- O código fica só em `localStorage` deste aparelho: nunca em URL, HTML, log ou no repositório. *Desconectar* apaga o código; os dados locais ficam.
- Erros mostram o motivo (código inválido/expirado, sem rede, sem permissão, limite de uso, repositório inacessível, PDF > 90 MB) e não travam o app.
- **Livros padrão:** ao conectar, o app lê o `meta.json` de cada pasta `livros/<pasta>/` e mostra esses livros na estante (os com `"padrao": true` primeiro, com o selo "do seu repositório"). O PDF só desce quando você abre o livro, com progresso, e fica guardado no aparelho (conferido pelo `sha256` do `meta.json`; não baixa de novo). Mesmo `sha256` já no aparelho = mesmo livro: um cartão só (o livro local passa a apontar para a pasta, sem reenviar). Estante vazia e sem conexão: um cartão "A Divina Comédia — conecte a sincronização para baixar" abre o ⇅.
- **Levar o código a outro aparelho:** ⇅ → *Mostrar código* (revela só ao toque, com aviso de que é uma senha) → *Copiar*. Ou abra `…/estante/#codigo=<código>`: o app salva, conecta e **apaga o fragmento da barra de endereço na hora** (`history.replaceState`). Código inválido: mostra o erro e não altera nada. Trate o link como senha: quem o recebe por chat fica com ele no histórico do chat; o fragmento nunca é enviado a servidor, mas o navegador pode ter registrado a URL no histórico antes de o app limpá-la.
- Avançado (padrão desligado): outro repositório/ramo/perfil e **servidor próprio com Postgres em Docker** (`servidor/`, ver `servidor/docker-compose.yml`; não guarda PDFs).
- Só envie livros que você tem direito de guardar. Repositório GitHub tem limite recomendado de ~1 GB.

Provas: `npm run prova:sync -- <livro.pdf>` (dois perfis Playwright contra um **ramo descartável** do repositório privado, apagado no fim; o token do `gh` fica só no processo Node, o app recebe um código falso) e `npm run prova:sync-servidor` (Postgres descartável). Logs e imagens em `provas/github/`.

## Build e publicação

`npm run build` grava em `docs/`, a pasta que o GitHub Pages publica; `git push` de mudanças em `docs/` atualiza o site. As provas (`scripts/prova*.mjs`) constroem num diretório próprio (`prova-saida/site`) e não tocam em `docs/`.

## Fora da fase 1

Player de audiobook do YouTube com marcadores de tempo (fase 2), empacotar para loja com Capacitor (fase 3), várias contas, OCR, busca no texto, remover livro da estante.

## Regras

Só PDF que você possui. O PDF nunca é enviado a servidor; a sincronização é opcional e vai só ao servidor que você mesmo roda. Nenhum áudio é baixado nem extraído.
