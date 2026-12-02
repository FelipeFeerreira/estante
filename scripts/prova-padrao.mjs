// Prova: livro padrão do repositório, mostrar/copiar código e código por link (#codigo=).
// Parte 1 (sempre): GitHub FALSO dentro do Playwright (mesma API de conteúdos), com um PDF sintético de 220 páginas.
// Parte 2 (com `--real`): o repositório privado de verdade, via token do `gh` que fica SÓ neste processo Node
//   (o app recebe um código falso; as chamadas passam por um proxy do Playwright). Usa um ramo descartável.
// Uso: node scripts/prova-padrao.mjs [pasta-de-saida] [--real]
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const REAL_MODO = args.includes('--real');
const SAIDA = args.find((a) => !a.startsWith('--')) ?? 'prova-saida/padrao';
mkdirSync(SAIDA, { recursive: true });

const FALSO = `github_pat_PROVA_${randomBytes(18).toString('hex')}`;
const PORTA = 4178;
const SITE = `http://127.0.0.1:${PORTA}/`;
const PDF = `${SAIDA}/livro-padrao-sintetico.pdf`;
execFileSync('node', ['scripts/gerar-pdf-teste.mjs', PDF, '220'], { stdio: 'ignore' });
const PDF_BYTES = readFileSync(PDF);
const PDF_SHA = createHash('sha256').update(PDF_BYTES).digest('hex');

let falhas = 0;
const ok = (nome, passou, detalhe) => { if (!passou) falhas++; console.log(`${passou ? 'OK  ' : 'FALHA'} ${nome}: ${detalhe}`); };
const esperar = async (fn, ms = 30000, passo = 100) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return Date.now() - t0; } catch { /* tenta de novo */ } await new Promise((r) => setTimeout(r, passo)); } return -1; };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,accept,content-type,x-github-api-version', 'access-control-allow-methods': 'GET,PUT,POST,DELETE,OPTIONS', 'access-control-expose-headers': 'x-ratelimit-remaining,content-length' };

/* ---------- GitHub falso ---------- */
const arquivos = new Map(); // caminho -> { bytes: Buffer, sha }
let nSha = 0;
const guardar = (caminho, bytes) => { const sha = `sha${++nSha}`; arquivos.set(caminho, { bytes: Buffer.from(bytes), sha }); return sha; };
guardar('livros/divina-comedia/livro.pdf', PDF_BYTES);
guardar('livros/divina-comedia/meta.json', JSON.stringify({ id: 'divina-comedia', titulo: 'A Divina Comédia', subtitulo: 'Inferno — edição bilíngue (cópia de teste)', paginas: 220, bytes: PDF_BYTES.length, sha256: PDF_SHA, idioma: 'pt', padrao: true, criadoEm: '2026-12-02' }));
const reqs = []; // { nome, metodo, url, accept }
const semRede = new Set();
let atrasoRaw = 1500;
// zera o que os aparelhos gravaram, deixando só o livro padrão (como o repositório do Felipe)
const zerarMock = () => { for (const k of [...arquivos.keys()]) if (k.startsWith('estado/') || (k.startsWith('livros/') && !k.startsWith('livros/divina-comedia/'))) arquivos.delete(k); };

async function apiFalsa(route, nome) {
  const req = route.request();
  const url = new URL(req.url());
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
  reqs.push({ nome, metodo: req.method(), url: req.url(), accept: req.headers().accept ?? '' });
  const json = (status, corpo) => route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(corpo) });
  if (req.headers().authorization !== `Bearer ${FALSO}`) return json(401, { message: 'Bad credentials' });
  if (url.pathname === '/user') return json(200, { login: 'dona' });
  if (url.pathname === '/repos/dona/estante-biblioteca') return json(200, { private: true, permissions: { push: true } });
  const m = url.pathname.match(/^\/repos\/dona\/estante-biblioteca\/contents\/(.+)$/);
  if (!m) return json(404, { message: 'Not Found' });
  const caminho = decodeURIComponent(m[1]);
  if (req.method() === 'GET') {
    const a = arquivos.get(caminho);
    if (!a) {
      const nomes = new Set([...arquivos.keys()].filter((k) => k.startsWith(`${caminho}/`)).map((k) => k.slice(caminho.length + 1).split('/')[0]));
      return nomes.size ? json(200, [...nomes].map((name) => ({ name, type: 'dir' }))) : json(404, { message: 'Not Found' });
    }
    if ((req.headers().accept ?? '').includes('raw')) {
      await new Promise((r) => setTimeout(r, atrasoRaw));
      return route.fulfill({ status: 200, headers: { ...CORS, 'content-length': String(a.bytes.length) }, body: a.bytes });
    }
    const grande = a.bytes.length > 1048576;
    return json(200, { type: 'file', sha: a.sha, size: a.bytes.length, encoding: grande ? 'none' : 'base64', content: grande ? '' : a.bytes.toString('base64') });
  }
  if (req.method() === 'PUT') {
    const c = JSON.parse(req.postData());
    const a = arquivos.get(caminho);
    if (a && !c.sha) return json(422, { message: '"sha" wasn\'t supplied.' });
    if (a && c.sha !== a.sha) return json(409, { message: 'conflict' });
    return json(a ? 200 : 201, { content: { sha: guardar(caminho, Buffer.from(c.content, 'base64')) } });
  }
  return json(405, {});
}

/* ---------- site + navegador ---------- */
execFileSync('node', ['scripts/copiar-pdfjs.mjs'], { stdio: 'ignore' });
execFileSync('npx', ['vite', 'build', '--outDir', 'prova-saida/site', '--emptyOutDir'], { stdio: 'ignore' });
const servidor = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PORTA), '--strictPort', '--bypass-lock', '--outDir', 'prova-saida/site'], { stdio: 'ignore', detached: true });
for (let i = 0; i < 50; i++) { try { if ((await fetch(SITE)).ok) break; } catch { /* espera */ } await new Promise((r) => setTimeout(r, 200)); }
const nav = await chromium.launch();
const logs = [];
const MOBILE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true };

async function aparelho(nome, opcoes = MOBILE, proxy = (route) => apiFalsa(route, nome)) {
  const ctx = await nav.newContext({ ...opcoes, serviceWorkers: 'block', permissions: ['clipboard-read', 'clipboard-write'] });
  await ctx.route('https://api.github.com/**', (route) => (semRede.has(nome) ? route.abort('internetdisconnected') : proxy(route)));
  await ctx.addInitScript(() => {
    window.__estados = [];
    // registra cada texto que passa por #baixar-estado (MutationObserver não perde estados rápidos)
    new MutationObserver(() => { const t = document.querySelector('#baixar-estado')?.textContent; if (t && window.__estados.at(-1) !== t) window.__estados.push(t); }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  const pag = await ctx.newPage();
  pag.on('dialog', (d) => d.accept());
  pag.on('console', (m) => logs.push(m.text()));
  pag.on('pageerror', (e) => logs.push(String(e)));
  return { ctx, pag, nome };
}
const semEstouro = (pag) => pag.evaluate(() => {
  const dentro = (e) => { const r = e.getBoundingClientRect(); return r.left >= -1 && r.right <= innerWidth + 1; };
  const d = document.querySelector('dialog[open]');
  return document.documentElement.scrollWidth <= innerWidth && (!d || dentro(d));
});
const cartoes = (pag) => pag.evaluate(() => [...document.querySelectorAll('.catalogo li')].filter((li) => li.querySelector('a[href^="#/livro/"]') && !li.querySelector('.selo-publico')).map((li) => ({ titulo: li.querySelector('strong')?.textContent, detalhe: li.querySelector('.legenda span')?.textContent, semPdf: !!li.querySelector('.etiqueta-pdf'), repo: !!li.querySelector('.selo-repo') })));
const arquivoNoBanco = (pag, id) => pag.evaluate(async (livro) => { const bd = await new Promise((r) => { const q = indexedDB.open('estante'); q.onsuccess = () => r(q.result); }); const buf = await new Promise((r) => { const q = bd.transaction('arquivos').objectStore('arquivos').get(livro); q.onsuccess = () => r(q.result); }); if (!buf) return null; const h = new Uint8Array(await crypto.subtle.digest('SHA-256', buf)); return { bytes: buf.byteLength, sha: [...h].map((b) => b.toString(16).padStart(2, '0')).join('') }; }, id);
const brutos = (nome, id = 'divina-comedia') => reqs.filter((r) => r.nome === nome && r.metodo === 'GET' && r.url.includes(`/livros/${id}/livro.pdf`) && /raw/.test(r.accept)).length;
const conectarPelaFolha = async (ap, codigo, ramo) => {
  await ap.pag.waitForSelector('#sync-abrir');
  await ap.pag.click('#sync-abrir');
  await ap.pag.waitForSelector('#codigo-sync');
  if (ramo) { await ap.pag.click('dialog summary:has-text("Avançado")'); await ap.pag.fill('input[aria-label="Ramo"]', ramo); }
  await ap.pag.fill('#codigo-sync', codigo);
  await ap.pag.click('#sync-conectar');
};

try {
  // o HTML que o servidor entrega não tem código nenhum
  const htmlInicial = await (await fetch(SITE)).text();
  ok('HTML inicial do site não contém código/token', !htmlInicial.includes('github_pat_') && !htmlInicial.includes(FALSO), `${htmlInicial.length} bytes`);

  /* ===== 1. livro padrão: conectar, listar, baixar 1x, cache ===== */
  const C = await aparelho('celular');
  await C.pag.goto(SITE);
  await C.pag.waitForSelector('.selo-publico');
  ok('desconectado e sem livros seus, a estante já mostra o livro padrão de domínio público', true, (await C.pag.textContent('.catalogo')).replace(/\s+/g, ' ').slice(0, 140));
  const t0 = Date.now();
  await conectarPelaFolha(C, FALSO);
  const tLista = await esperar(async () => (await cartoes(C.pag)).length === 1, 30000);
  const [card] = await cartoes(C.pag);
  ok('ao conectar, a estante lista "A Divina Comédia" (220 págs) sem o usuário fazer nada', tLista >= 0 && card?.titulo === 'A Divina Comédia' && /220 páginas/.test(card?.detalhe ?? ''), `${Date.now() - t0} ms; ${JSON.stringify(card)}`);
  ok('com selo "do seu repositório" e PDF ainda não baixado', card?.repo === true && card?.semPdf === true, JSON.stringify(card));
  ok('o PDF NÃO desceu ainda', brutos('celular') === 0, `${brutos('celular')} downloads`);
  await C.pag.evaluate(() => document.querySelector('dialog')?.close());
  await C.pag.screenshot({ path: `${SAIDA}/2-padrao-listado-390.png` });
  ok('390 px sem estouro (estante)', await semEstouro(C.pag), 'sem rolagem horizontal');

  await C.pag.click('.catalogo li:not(:has(.selo-publico)) a[href^="#/livro/"]');
  await C.pag.waitForSelector('#baixar-estado');
  await C.pag.waitForTimeout(500);
  await C.pag.screenshot({ path: `${SAIDA}/3-baixando-390.png` });
  ok('390 px sem estouro (tela de download)', await semEstouro(C.pag), 'sem rolagem horizontal');
  await C.pag.waitForSelector('.leitor[data-pronto="1"]', { timeout: 120000 });
  const estados = await C.pag.evaluate(() => window.__estados);
  ok('abrir baixa 1x e mostra progresso', brutos('celular') === 1 && estados.some((e) => /Baixando [\d.]+ de [\d.]+ MB/.test(e)), `${brutos('celular')} download; estados: ${JSON.stringify(estados)}`);
  const noBanco = await arquivoNoBanco(C.pag, 'divina-comedia');
  ok('sha256 do PDF guardado confere com o meta.json', noBanco?.sha === PDF_SHA && noBanco.bytes === PDF_BYTES.length, `${noBanco?.bytes} bytes, sha ${noBanco?.sha?.slice(0, 12)}… = ${PDF_SHA.slice(0, 12)}…`);
  await C.pag.evaluate(() => { location.hash = '#/'; });
  await C.pag.reload();
  await C.pag.waitForSelector('.catalogo li:not(:has(.selo-publico)) a[href^="#/livro/"]');
  await C.pag.click('.catalogo li:not(:has(.selo-publico)) a[href^="#/livro/"]');
  await C.pag.waitForSelector('.leitor[data-pronto="1"]', { timeout: 60000 });
  ok('reabrir (até depois de recarregar) não baixa de novo', brutos('celular') === 1, `${brutos('celular')} download no total`);
  ok('depois de baixado, a etiqueta "PDF ainda não baixado" some', await (async () => { await C.pag.evaluate(() => { location.hash = '#/'; }); await C.pag.waitForSelector('.catalogo li:not(:has(.selo-publico)) a[href^="#/livro/"]'); return !(await cartoes(C.pag))[0].semPdf; })(), 'cartão sem etiqueta');

  /* ===== 2. mesmo sha256 local = um cartão só ===== */
  zerarMock();
  const P = await aparelho('pc', { viewport: { width: 1280, height: 800 } });
  await P.pag.goto(SITE);
  await P.pag.waitForSelector('#arquivo', { state: 'attached' });
  await P.pag.setInputFiles('#arquivo', PDF);
  await P.pag.waitForSelector('.leitor[data-pronto="1"]', { timeout: 120000 });
  await P.pag.evaluate(() => { location.hash = '#/'; });
  await conectarPelaFolha(P, FALSO);
  await esperar(() => P.pag.evaluate(() => /Sincronizado/.test(document.querySelector('#sync-status')?.textContent ?? '')), 60000);
  await P.pag.evaluate(() => document.querySelector('dialog')?.close());
  await P.pag.waitForTimeout(800);
  const cp = await cartoes(P.pag);
  ok('mesmo sha256 já no aparelho: UM cartão só', cp.length === 1, JSON.stringify(cp));
  ok('esse cartão é o local (sem etiqueta de PDF faltando) e tem o selo do repositório', cp[0]?.semPdf === false && cp[0]?.repo === true, JSON.stringify(cp[0]));
  const subiu = reqs.filter((r) => r.nome === 'pc' && r.metodo === 'PUT' && /livro\.pdf/.test(r.url)).length;
  ok('o PDF local igual não foi enviado de novo', subiu === 0, `${subiu} envios de PDF`);
  ok('estante do PC sem estouro/layout quebrado a 1280', await semEstouro(P.pag), 'ok');

  /* ===== 3. mostrar / copiar código ===== */
  await C.pag.click('#sync-abrir');
  await C.pag.waitForSelector('#sync-mostrar');
  const htmlAntes = await C.pag.evaluate(() => document.documentElement.outerHTML);
  const valorAntes = await C.pag.evaluate(() => document.querySelector('#sync-codigo-visivel').value);
  ok('antes do toque o código NÃO está no HTML nem no campo', !htmlAntes.includes(FALSO) && valorAntes === '', `HTML sem o código; campo "${valorAntes}"; escondido=${await C.pag.evaluate(() => document.querySelector('#sync-codigo-visivel').hidden)}`);
  await C.pag.tap('#sync-mostrar');
  await C.pag.waitForFunction(() => !document.querySelector('#sync-codigo-visivel').hidden);
  const mostrado = await C.pag.evaluate(() => ({ v: document.querySelector('#sync-codigo-visivel').value, ro: document.querySelector('#sync-codigo-visivel').readOnly, aviso: document.querySelector('#sync-codigo-aviso').textContent, avisoVisivel: !document.querySelector('#sync-codigo-aviso').hidden }));
  ok('"Mostrar código" revela só ao toque, em campo somente leitura, com aviso de senha', mostrado.v === FALSO && mostrado.ro && mostrado.avisoVisivel && /senha/.test(mostrado.aviso), `readonly=${mostrado.ro}; aviso: "${mostrado.aviso.slice(0, 60)}…"`);
  ok('390 px sem estouro (folha com código)', await semEstouro(C.pag), 'ok');
  await C.pag.screenshot({ path: `${SAIDA}/4-mostrar-codigo-390.png` }); // o código mostrado é FALSO (da prova)
  await C.pag.tap('#sync-copiar');
  await C.pag.waitForTimeout(300);
  const copiado = await C.pag.evaluate(() => navigator.clipboard.readText());
  ok('"Copiar" põe o código na área de transferência', copiado === FALSO, `${copiado.length} caracteres copiados, iguais ao código`);
  await C.pag.evaluate(() => document.querySelector('dialog')?.close());
  await C.pag.click('#sync-abrir');
  await C.pag.waitForSelector('#sync-mostrar');
  const reaberta = await C.pag.evaluate(() => ({ v: document.querySelector('#sync-codigo-visivel').value, h: document.querySelector('#sync-codigo-visivel').hidden, html: document.documentElement.outerHTML.includes('github_pat_PROVA') }));
  ok('ao fechar e reabrir a folha, o código volta escondido', reaberta.h && reaberta.v === '' && !reaberta.html, 'campo vazio e escondido');
  await C.pag.evaluate(() => document.querySelector('dialog')?.close());

  /* ===== 4. código por link ===== */
  zerarMock();
  const L = await aparelho('link');
  await L.pag.goto(`${SITE}#codigo=${FALSO}`);
  const urlLogo = await L.pag.evaluate(() => location.href);
  await L.pag.waitForSelector('#sync-abrir');
  const tLink = await esperar(async () => (await cartoes(L.pag)).length === 1, 30000);
  const urlDepois = await L.pag.evaluate(() => ({ href: location.href, hash: location.hash, hist: history.length, estado: JSON.stringify(history.state) }));
  const tEmDia = await esperar(async () => (await L.pag.textContent('#sync-abrir')).includes('Em dia'), 20000);
  ok('link #codigo=: salva, conecta e a estante lista o livro padrão', tLink >= 0 && tEmDia >= 0, `lista em ${tLink} ms; "Em dia" em ${tEmDia} ms; botão "${await L.pag.textContent('#sync-abrir')}"`);
  ok('a URL fica limpa (sem #codigo) e o código não está em nenhum lugar da URL', !urlDepois.href.includes('codigo') && !urlDepois.href.includes(FALSO) && urlDepois.hash === '', `href final: ${urlDepois.href}`);
  ok('histórico: o replaceState não criou entrada nova', urlDepois.hist <= 2, `history.length=${urlDepois.hist}`);
  ok('o código não aparece nos logs do console do app', logs.every((l) => !l.includes(FALSO)), `${logs.length} linhas de log, 0 com o código`);
  void urlLogo;
  await L.pag.reload();
  await L.pag.waitForSelector('#sync-abrir');
  ok('recarregar continua conectado', await esperar(async () => (await L.pag.textContent('#sync-abrir')).includes('Em dia'), 20000) >= 0, `botão "${await L.pag.textContent('#sync-abrir')}"`);
  const guardado = await L.pag.evaluate(() => localStorage.getItem('estante-sync'));
  ok('o código mora só no localStorage (não no sessionStorage/URL)', guardado?.includes(FALSO) && !(await L.pag.evaluate(() => JSON.stringify({ ...sessionStorage }).includes('github_pat'))), 'chave estante-sync');

  // link inválido: erro legível e nada é apagado (configuração e livros continuam)
  const antes = guardado;
  const livrosAntes = (await cartoes(L.pag)).length;
  await L.pag.goto('about:blank'); // abrir o link de novo = carregar a página do zero (como numa aba nova)
  await L.pag.goto(`${SITE}#codigo=github_pat_INVALIDO_0123456789012345678`);
  await L.pag.waitForSelector('dialog .erro');
  await esperar(async () => /recusado pelo GitHub/.test(await L.pag.textContent('dialog .erro')), 15000);
  const msg = await L.pag.textContent('dialog .erro');
  const depois = await L.pag.evaluate(() => ({ cfg: localStorage.getItem('estante-sync'), hash: location.hash, href: location.href }));
  ok('link com código inválido: mostra o erro legível', /recusado pelo GitHub/.test(msg), msg.slice(0, 120));
  ok('…e não apaga nada: configuração anterior intacta, fragmento removido da URL', depois.cfg === antes && depois.hash === '' && !depois.href.includes('INVALIDO'), `config igual=${depois.cfg === antes}; href ${depois.href}`);
  await L.pag.screenshot({ path: `${SAIDA}/5-link-invalido-390.png` });
  await L.pag.evaluate(() => document.querySelector('dialog')?.close());
  ok('os livros continuam na estante', (await cartoes(L.pag)).length === livrosAntes, `${livrosAntes} livro(s)`);
  const curto = await aparelho('curto');
  await curto.pag.goto(`${SITE}#codigo=abc`);
  await curto.pag.waitForSelector('dialog .erro');
  ok('link com código incompleto: erro legível, sem chamar o GitHub', /incompleto/.test(await curto.pag.textContent('dialog .erro')) && reqs.filter((r) => r.nome === 'curto').length === 0, (await curto.pag.textContent('dialog .erro')).slice(0, 100));
  ok('código nunca apareceu em URL de requisição', reqs.every((r) => !r.url.includes(FALSO) && !r.url.includes('github_pat_')), `${reqs.length} chamadas à API`);
  ok('código nunca apareceu nos logs', logs.every((l) => !l.includes(FALSO)), `${logs.length} linhas`);

  /* ===== Parte 2: repositório privado de verdade ===== */
  if (REAL_MODO) {
    const REAL = execFileSync('gh', ['auth', 'token']).toString().trim();
    const REPO = 'FelipeFeerreira/estante-biblioteca';
    const gh = (...a) => execFileSync('gh', a, { stdio: 'pipe' }).toString().trim();
    const RAMO = `prova-${randomBytes(4).toString('hex')}`;
    const listaMain = () => gh('api', `repos/${REPO}/contents?ref=main`, '--jq', '[.[].name]|join(",")');
    const mainAntes = listaMain();
    const sha = gh('api', `repos/${REPO}/git/ref/heads/main`, '--jq', '.object.sha');
    gh('api', '-X', 'POST', `repos/${REPO}/git/refs`, '-f', `ref=refs/heads/${RAMO}`, '-f', `sha=${sha}`);
    const reaisMeta = JSON.parse(Buffer.from(JSON.parse(gh('api', `repos/${REPO}/contents/livros/divina-comedia/meta.json?ref=${RAMO}`)).content, 'base64').toString());
    try {
      const reqsReais = [];
      const proxyReal = async (route) => {
        const req = route.request();
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
        const h = { ...req.headers() };
        if (h.authorization === `Bearer ${FALSO}`) h.authorization = `Bearer ${REAL}`;
        const resp = await route.fetch({ headers: h });
        reqsReais.push({ metodo: req.method(), url: req.url(), accept: h.accept ?? '', status: resp.status() });
        await route.fulfill({ response: resp });
      };
      const R = await aparelho('real', MOBILE, proxyReal);
      await R.pag.goto(SITE);
      await R.pag.waitForSelector('#sync-abrir');
      const tr0 = Date.now();
      await conectarPelaFolha(R, FALSO, RAMO);
      const tReal = await esperar(async () => (await cartoes(R.pag)).length === 1, 60000);
      const [cr] = await cartoes(R.pag);
      ok('REAL: a estante lista "A Divina Comédia" do repositório privado, 220 págs', tReal >= 0 && cr?.titulo === 'A Divina Comédia' && /220 páginas/.test(cr?.detalhe ?? '') && cr.repo, `${Date.now() - tr0} ms; ${JSON.stringify(cr)}`);
      const duplas = await R.pag.evaluate(() => [...document.querySelectorAll('.catalogo li')].filter((li) => li.querySelector('a[href^="#/livro/"]')).map((li) => ({ t: li.querySelector('strong').textContent, d: li.querySelector('.legenda span').textContent, publico: !!li.querySelector('.selo-publico') })));
      ok('REAL: livro público + livro do repositório privado = 2 cartões distintos (788 e 220 págs), sem duplicar', duplas.length === 2 && duplas.filter((x) => x.publico).length === 1 && duplas.some((x) => /788/.test(x.d)) && duplas.some((x) => /220/.test(x.d)), JSON.stringify(duplas));
      await R.pag.evaluate(() => document.querySelector('dialog')?.close());
      await R.pag.click('.catalogo li:not(:has(.selo-publico)) a[href^="#/livro/"]');
      await R.pag.waitForSelector('.leitor[data-pronto="1"]', { timeout: 300000 });
      const baixados = reqsReais.filter((r) => /livros\/divina-comedia\/livro\.pdf/.test(r.url) && /raw/.test(r.accept) && r.metodo === 'GET');
      const reais = await arquivoNoBanco(R.pag, 'divina-comedia');
      ok('REAL: baixou 1x e o sha256 do PDF guardado bate com 558b88b6…', baixados.length === 1 && reais?.sha === reaisMeta.sha256 && reais.sha.startsWith('558b88b6') && reais.bytes === 31060694, `${baixados.length} download; ${reais?.bytes} bytes; sha ${reais?.sha}`);
      ok('REAL: estados de progresso mostrados', (await R.pag.evaluate(() => window.__estados)).some((e) => /Baixando [\d.]+ de 29\.6 MB/.test(e)), JSON.stringify((await R.pag.evaluate(() => window.__estados)).slice(-2)));
      await R.pag.evaluate(() => { location.hash = '#/'; });
      await R.pag.reload();
      await R.pag.waitForSelector('.catalogo li:not(:has(.selo-publico)) a[href^="#/livro/"]');
      await R.pag.click('.catalogo li:not(:has(.selo-publico)) a[href^="#/livro/"]');
      await R.pag.waitForSelector('.leitor[data-pronto="1"]', { timeout: 60000 });
      ok('REAL: reabrir não baixa de novo', reqsReais.filter((r) => /livro\.pdf/.test(r.url) && /raw/.test(r.accept)).length === 1, 'continua 1 download');
      ok('REAL: nenhuma chamada falhou', reqsReais.every((r) => r.status < 400 || r.status === 404), `${reqsReais.length} chamadas; status ${[...new Set(reqsReais.map((r) => r.status))].join(',')}`);
      ok('REAL: o código falso nunca foi para a URL', reqsReais.every((r) => !r.url.includes(FALSO)), `${reqsReais.length} chamadas`);
    } finally {
      try { gh('api', '-X', 'DELETE', `repos/${REPO}/git/refs/heads/${RAMO}`); console.log(`ramo ${RAMO} apagado`); } catch { console.log('AVISO: não apaguei o ramo', RAMO); }
      ok('REAL: o ramo principal do repositório privado ficou exatamente como estava', listaMain() === mainAntes, `${mainAntes}`);
    }
  }
} catch (e) {
  falhas++;
  console.log('FALHA inesperada:', e instanceof Error ? e.stack?.split('\n').slice(0, 10).join(' | ') : e);
} finally {
  try { await nav.close(); } catch { /* ok */ }
  try { process.kill(-servidor.pid); } catch { /* ok */ }
}
console.log(falhas === 0 ? '\nTUDO OK' : `\n${falhas} FALHA(S)`);
process.exit(falhas === 0 ? 0 : 1);
