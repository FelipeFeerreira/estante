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
npm run build && npm run prova
```

Gera um PDF sintético de 320 páginas, importa, rola até a p. 150, recarrega, confere a posição, cria 5 notas (3 com trecho selecionado), exporta o `.md`, confere 390 px e paisagem sem rolagem horizontal. Saída em `prova-saida/` (cópias em `docs/prova/`).

Para usar no celular: `npm run build`, sirva `dist/` por HTTPS (o service worker e a instalação exigem HTTPS) e use “Adicionar à tela inicial”. Não há deploy configurado.

## O que faz

- **Biblioteca**: adicionar PDF; título e autor vêm dos metadados do arquivo; progresso por livro.
- **Leitor**: páginas renderizadas sob demanda (PDF.js), só as próximas da tela ficam na memória. Largura da página = largura da tela (até 900 px), então serve em retrato e paisagem. Barras somem ao rolar; toque na página as traz de volta. Modo noite.
- **Posição**: página + fração da página, salva ao parar de rolar e ao sair; volta no mesmo pixel ao reabrir ou ao girar o aparelho.
- **Capítulos**: lidos do índice do PDF (2 níveis). Sem índice, você marca na página atual.
- **Notas**: por página/capítulo e, se houver texto selecionado, por trecho (guarda o trecho citado). Cada nota tem data. Editar e apagar uma nota; o livro e a posição não são tocados.
- **Exportar**: Markdown do livro inteiro ou de um capítulo.

### Formato do `.md`

```markdown
---
livro: "Título"
autor: "Autor"
capitulos: ["Canto I", "Canto II"]   # na exportação de um capítulo: capitulo: "Canto II"
data: 2026-12-02
---

# Título

## Canto I

- **p. 3** · 2026-12-02 — texto da nota
  > trecho selecionado
```

Exemplo real gerado pela prova: [`docs/prova/exemplo-exportado.md`](docs/prova/exemplo-exportado.md).

## Estrutura

| Pasta | O quê |
|---|---|
| `src/core` | Regras puras, sem DOM, testadas: posição, capítulos, notas, exportação |
| `src/store` | IndexedDB (`livros`, `arquivos`, `posicoes`, `notas`) |
| `src/pdf.ts` | PDF.js: abrir, metadados, índice |
| `src/ui` | Telas: biblioteca e leitor |
| `scripts` | PDF de teste, ícones, prova ponta a ponta |

## Fora da fase 1

Sincronização entre aparelhos e servidor (fase 2: backend pequeno + Postgres em Docker), player de audiobook do YouTube com marcadores de tempo (fase 2), empacotar para loja com Capacitor (fase 3), várias contas, OCR, busca no texto, remover livro da estante.

## Regras

Só PDF que você possui. Nada é enviado a servidor. Nenhum áudio é baixado nem extraído.
