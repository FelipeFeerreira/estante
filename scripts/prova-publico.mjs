// Prova do livro padrão de DOMÍNIO PÚBLICO (sem código, sem conta): aparece sempre, baixa uma vez com progresso,
// confere sha256, lê offline, marca/nota/capítulo/exporta .md, e cai para outras fontes se a CDN falhar.
// Usa a internet de verdade (jsDelivr / api.github.com do repositório público). Nenhum token é usado.
// Uso: node scripts/prova-publico.mjs [pasta-de-saida]
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const SAIDA = process.argv[2] ?? 'prova-saida/publico';
mkdirSync(SAIDA, { recursive: true });
const SHA = 'ce38fdedba280781270c4affe4ed8dbabd691c8bc7ef7377d9327833d315684f';
const BYTES = 1797156;
const PORTA = 4180;
const SITE = `http://127.0.0.1:${PORTA}/`;
const MOBILE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, acceptDownloads: true };

let falhas = 0;
const ok = (nome, passou, detalhe) => { if (!passou) falhas++; console.log(`${passou ? 'OK  ' : 'FALHA'} ${nome}: ${detalhe}`); };
const esperar = async (fn, ms = 30000, passo = 100) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return Date.now() - t0; } catch { /* tenta de novo */ } await new Promise((r) => setTimeout(r, passo)); } return -1; };

execFileSync('node', ['scripts/copiar-pdfjs.mjs'], { stdio: 'ignore' });
execFileSync('npx', ['vite', 'build', '--outDir', 'prova-saida/site', '--emptyOutDir'], { stdio: 'ignore' });
const servidor = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PORTA), '--strictPort', '--bypass-lock', '--outDir', 'prova-saida/site'], { stdio: 'ignore', detached: true });
for (let i = 0; i < 50; i++) { try { if ((await fetch(SITE)).ok) break; } catch { /* espera */ } await new Promise((r) => setTimeout(r, 200)); }
const nav = await chromium.launch();
const logs = [];

/** `bloqueio`: quais fontes derrubar: 'cdn' | 'api' | 'raw' | 'divergente-cdn'. Registra todo pedido a hosts públicos. */
async function aparelho(nome, { bloqueio = [], sw = false } = {}) {
  const ctx = await nav.newContext({ ...MOBILE, serviceWorkers: sw ? 'allow' : 'block' });
  const pedidos = [];
  const hosts = { cdn: 'cdn.jsdelivr.net', api: 'api.github.com', raw: 'raw.githubusercontent.com' };
  for (const [chave, host] of Object.entries(hosts)) {
    await ctx.route(`https://${host}/**`, async (route) => {
      const url = route.request().url();
      pedidos.push({ chave, url, accept: route.request().headers().accept ?? '', auth: route.request().headers().authorization ?? null });
      if (bloqueio.includes(chave)) return route.abort('internetdisconnected');
      if (bloqueio.includes(`divergente-${chave}`) && url.endsWith('.pdf')) return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/pdf' }, body: Buffer.from('%PDF-1.4 conteudo adulterado') });
      return route.continue();
    });
  }
  await ctx.addInitScript(() => {
    window.__estados = [];
    new MutationObserver(() => { const t = document.querySelector('#baixar-estado')?.textContent; if (t && window.__estados.at(-1) !== t) window.__estados.push(t); }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  const pag = await ctx.newPage();
  pag.on('dialog', (d) => d.accept());
  pag.on('console', (m) => logs.push(m.text()));
  pag.on('pageerror', (e) => logs.push(String(e)));
  return { ctx, pag, pedidos, nome };
}
const semEstouro = (pag) => pag.evaluate(() => document.documentElement.scrollWidth <= innerWidth && (!document.querySelector('dialog[open]') || (() => { const r = document.querySelector('dialog[open]').getBoundingClientRect(); return r.left >= -1 && r.right <= innerWidth + 1; })()));
const shaNoBanco = (pag, id) => pag.evaluate(async (livro) => { const bd = await new Promise((r) => { const q = indexedDB.open('estante'); q.onsuccess = () => r(q.result); }); const buf = await new Promise((r) => { const q = bd.transaction('arquivos').objectStore('arquivos').get(livro); q.onsuccess = () => r(q.result); }); if (!buf) return null; const h = new Uint8Array(await crypto.subtle.digest('SHA-256', buf)); return { bytes: buf.byteLength, sha: [...h].map((b) => b.toString(16).padStart(2, '0')).join('') }; }, id);
const ID = 'publico-divina-comedia';
const CARD = '.catalogo a[href="#/livro/publico-divina-comedia"]';
const pdfsDe = (ap, chave) => ap.pedidos.filter((p) => p.chave === chave && p.url.endsWith('.pdf'));
const irParaPagina = async (pag, n) => {
  await pag.evaluate((p) => { document.querySelector('.rolagem').scrollTop = document.querySelector(`.pagina[data-p="${p}"]`).offsetTop; }, n);
  await pag.waitForSelector(`.pagina[data-p="${n}"] canvas`, { timeout: 120000 });
  await pag.waitForTimeout(1800);
};

try {
  /* ===== 1. estante vazia, sem código: o livro padrão está lá (também sem internet) ===== */
  const N = await aparelho('sem-internet', { bloqueio: ['cdn', 'api', 'raw'] });
  await N.pag.goto(SITE);
  await N.pag.waitForSelector(CARD);
  const txt = (await N.pag.textContent('.catalogo li:has(.selo-publico)')).replace(/\s+/g, ' ');
  ok('estante vazia, sem código e SEM internet: o livro padrão aparece', /A Divina Comédia/.test(txt) && /788 páginas/.test(txt), txt);
  ok('selo "domínio público" + crédito da tradução', /domínio público/.test(txt) && /Dante Alighieri · trad\. José Pedro Xavier Pinheiro/.test(txt), txt);
  ok('390 px sem estouro (estante)', await semEstouro(N.pag), 'sem rolagem horizontal');
  await N.pag.screenshot({ path: `${SAIDA}/1-estante-padrao-390.png` });
  await N.pag.click(CARD);
  await N.pag.waitForSelector('#baixar-tentar:not([hidden])', { timeout: 60000 });
  const erroSemNet = await N.pag.textContent('.erro');
  ok('sem internet na 1ª vez: aviso claro "só uma vez"', /internet só uma vez.*fica salvo no aparelho/.test(erroSemNet), erroSemNet);
  ok('a tela de download mostra licença, tradução e fonte', /Domínio público \(Public Domain Mark 1\.0\)/.test(await N.pag.textContent('#creditos-publico')) && (await N.pag.getAttribute('#creditos-publico a', 'href')) === 'https://archive.org/details/divinaComediaDante', (await N.pag.textContent('#creditos-publico')).trim());
  ok('390 px sem estouro (tela de download com erro)', await semEstouro(N.pag), 'ok');
  await N.pag.screenshot({ path: `${SAIDA}/2-sem-internet-390.png` });
  ok('nenhum pedido levou credencial', N.pedidos.every((p) => !p.auth), `${N.pedidos.length} pedidos tentados, 0 com Authorization`);

  /* ===== 2. baixar 1x com progresso (CDN real), sha256, ler ===== */
  const S = await aparelho('principal', { sw: true });
  await S.pag.goto(SITE);
  await S.pag.waitForSelector(CARD);
  await S.pag.click(CARD);
  await S.pag.waitForSelector('#baixar-estado');
  await S.pag.waitForSelector('.leitor[data-pronto="1"]', { timeout: 180000 });
  const estados = await S.pag.evaluate(() => window.__estados);
  const pdfCdn = pdfsDe(S, 'cdn');
  ok('abrir baixa UMA vez, pela CDN, com progresso', pdfCdn.length === 1 && pdfsDe(S, 'api').length === 0 && estados.some((e) => /Baixando [\d.]+ de 1\.7 MB/.test(e)), `${pdfCdn.length} download pela CDN; estados: ${JSON.stringify(estados.slice(0, 3))}…`);
  const guardado = await shaNoBanco(S.pag, ID);
  ok('sha256 do PDF guardado confere (ce38fded…)', guardado?.sha === SHA && guardado.bytes === BYTES, `${guardado?.bytes} bytes, sha ${guardado?.sha?.slice(0, 16)}…`);
  const baixadoEm = await esperar(async () => /p\. 1\/788/.test(await S.pag.textContent('.rotulo')), 5000);
  ok('o livro abre no leitor (788 páginas)', baixadoEm >= 0, await S.pag.textContent('.rotulo'));

  /* ===== 3. p. 20 com nota + capítulo 1–10 + export .md ===== */
  await irParaPagina(S.pag, 20);
  const botao = (texto) => S.pag.locator(`.barra.base button:has-text("${texto}")`).evaluate((e) => e.click());
  await botao('Marcar');
  await S.pag.waitForSelector('.leitor.marcando');
  await S.pag.click('.cor[data-cor="verde"]');
  const c = await S.pag.evaluate(() => { const r = document.querySelector('.pagina[data-p="20"]').getBoundingClientRect(); return { l: r.left, t: Math.max(r.top, 120), w: r.width, h: r.height }; });
  await S.pag.mouse.move(c.l + c.w * 0.12, c.t + 60);
  await S.pag.mouse.down();
  await S.pag.mouse.move(c.l + c.w * 0.5, c.t + 75, { steps: 6 });
  await S.pag.mouse.move(c.l + c.w * 0.85, c.t + 95, { steps: 6 });
  await S.pag.mouse.up();
  await S.pag.waitForSelector('dialog textarea');
  await S.pag.fill('dialog textarea', 'nota da p. 20 feita offline-first');
  await S.pag.click('dialog .botao:not(.sec)');
  await S.pag.waitForSelector('dialog', { state: 'detached' });
  await S.pag.click('.barra.cores .pronto');
  await botao('Capítulos');
  await S.pag.waitForSelector('dialog input[type=text]');
  await S.pag.fill('dialog input[type=text]', 'Canto I');
  await S.pag.fill('dialog input[aria-label="Página inicial"]', '1');
  await S.pag.fill('dialog input[aria-label="Página final"]', '10');
  await S.pag.click('dialog .botao:has-text("Adicionar capítulo")');
  await S.pag.waitForSelector('dialog .capitulos .cap');
  await S.pag.keyboard.press('Escape');
  await S.pag.evaluate(() => document.querySelectorAll('dialog').forEach((d) => d.close()));
  await irParaPagina(S.pag, 20);
  ok('marca verde com nota na p. 20', (await S.pag.evaluate(() => document.querySelectorAll('.pagina[data-p="20"] .marca[data-cor="verde"] .ponto').length)) === 1, 'ponto de nota presente');
  await botao('Notas');
  await S.pag.waitForSelector('dialog .botao:has-text("Exportar livro")');
  const [dl] = await Promise.all([S.pag.waitForEvent('download'), S.pag.click('dialog .botao:has-text("Exportar livro")')]);
  await dl.saveAs(`${SAIDA}/exportado.md`);
  const md = readFileSync(`${SAIDA}/exportado.md`, 'utf8');
  ok('.md exportado traz o capítulo, a marca com cor e a nota', /## Canto I\n\n_p\. 1–10_/.test(md) && /\*\*p\. 20\*\* · cor: verde/.test(md) && /nota da p\. 20 feita offline-first/.test(md), md.split('\n').filter((l) => /Canto I|p\. 20|nota da/.test(l)).join(' | ').slice(0, 200));
  ok('.md cita o livro público pelo título', /A Divina Comédia/.test(md), md.split('\n')[0]);
  await S.pag.evaluate(() => document.querySelectorAll('dialog').forEach((d) => d.close()));
  await S.pag.waitForTimeout(1800);

  /* ===== 4. offline: recarrega SEM rede e lê ===== */
  await S.pag.evaluate(() => { location.hash = '#/'; });
  await S.pag.evaluate(() => navigator.serviceWorker.ready);
  const prontoSW = await esperar(async () => (await S.pag.evaluate(async () => { const ks = await caches.keys(); let n = 0; for (const k of ks) n += (await (await caches.open(k)).keys()).length; return n; })) > 40, 60000, 300);
  const nCache = await S.pag.evaluate(async () => { const ks = await caches.keys(); let n = 0; for (const k of ks) n += (await (await caches.open(k)).keys()).length; return n; });
  ok('o site ficou guardado para uso offline (service worker)', prontoSW >= 0, `${nCache} arquivos no cache do app (inclui PDF.js: wasm, fontes, cmaps)`);
  const antesPedidos = S.pedidos.length;
  const pdfsAntes = S.pedidos.filter((p) => p.url.endsWith('.pdf')).length;
  await S.ctx.setOffline(true);
  await S.pag.reload();
  await S.pag.waitForSelector(CARD, { timeout: 30000 });
  await S.pag.click(CARD);
  await S.pag.waitForSelector('.leitor[data-pronto="1"]', { timeout: 60000 });
  ok('REDE DESLIGADA + recarregar: o livro abre direto, sem baixar', S.pedidos.filter((p) => p.url.endsWith('.pdf')).length === pdfsAntes && (await S.pag.evaluate(() => !document.querySelector('#baixar-estado'))), `0 pedidos de PDF (${S.pedidos.length - antesPedidos} pedidos de meta.json falharam em silêncio, sem aviso na tela)`);
  await S.pag.waitForTimeout(1500);
  const rot = await S.pag.textContent('.rotulo');
  const capsOffline = await S.pag.evaluate(async () => { const bd = await new Promise((r) => { const q = indexedDB.open('estante'); q.onsuccess = () => r(q.result); }); const livros = await new Promise((r) => { const q = bd.transaction('livros').objectStore('livros').getAll(); q.onsuccess = () => r(q.result); }); return livros.flatMap((l) => l.capitulos).map((c) => `${c.titulo} ${c.pagina}-${c.fim}`); });
  ok('offline: volta na posição (p. 20) com a marca, a nota e o capítulo', /p\. 20\//.test(rot) && (await S.pag.evaluate(() => document.querySelectorAll('.pagina[data-p="20"] .marca[data-cor="verde"] .ponto').length)) === 1 && capsOffline.includes('Canto I 1-10'), `${rot}; capítulos: ${capsOffline.join(', ')}`);
  await S.pag.waitForSelector('.pagina[data-p="20"] canvas', { timeout: 60000 });
  const pixels = await S.pag.evaluate(() => { const c = document.querySelector('.pagina[data-p="20"] canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 200 || d[i + 1] < 200 || d[i + 2] < 200) n++; return { n, total: d.length / 4 }; });
  ok('offline: a página 20 renderiza (pixels não brancos)', pixels.n > 2000, `${pixels.n} de ${pixels.total} pixels com tinta`);
  await S.pag.screenshot({ path: `${SAIDA}/3-offline-leitura-p20-390.png` });
  await S.ctx.setOffline(false);

  /* ===== 5. CDN bloqueada: fallback ===== */
  const F = await aparelho('sem-cdn', { bloqueio: ['cdn'] });
  await F.pag.goto(SITE);
  await F.pag.waitForSelector(CARD);
  await F.pag.click(CARD);
  await F.pag.waitForSelector('.leitor[data-pronto="1"]', { timeout: 180000 });
  const apiUsada = pdfsDe(F, 'api');
  const fsha = await shaNoBanco(F.pag, ID);
  ok('CDN bloqueada: baixa pela API do GitHub (Accept raw) e confere o sha256', pdfsDe(F, 'cdn').length === 1 && apiUsada.length === 1 && /vnd\.github\.raw/.test(apiUsada[0].accept) && fsha?.sha === SHA, `cdn tentada 1x (bloqueada); api 1x; sha ${fsha?.sha?.slice(0, 12)}…; Authorization enviado: ${apiUsada[0].auth ?? 'nenhum'}`);
  const G = await aparelho('cdn-adulterada', { bloqueio: ['divergente-cdn'] });
  await G.pag.goto(SITE);
  await G.pag.waitForSelector(CARD);
  await G.pag.click(CARD);
  await G.pag.waitForSelector('.leitor[data-pronto="1"]', { timeout: 180000 });
  const gsha = await shaNoBanco(G.pag, ID);
  ok('CDN devolve conteúdo divergente: recusado, usa a próxima fonte, sha256 final confere', pdfsDe(G, 'cdn').length === 1 && pdfsDe(G, 'api').length === 1 && gsha?.sha === SHA, `cdn 1x (recusada), api 1x; sha ${gsha?.sha?.slice(0, 12)}…`);
  const H = await aparelho('tudo-adulterado', { bloqueio: ['divergente-cdn', 'api', 'raw'] });
  await H.pag.goto(SITE);
  await H.pag.waitForSelector(CARD);
  await H.pag.click(CARD);
  await H.pag.waitForSelector('#baixar-tentar:not([hidden])', { timeout: 60000 });
  const msgDiv = await H.pag.textContent('.erro');
  ok('só conteúdo divergente disponível: recusa com mensagem clara e nada é salvo', /sha256 diferente.*recusado/.test(msgDiv) && (await shaNoBanco(H.pag, ID)) === null, msgDiv);

  ok('nenhum pedido a host público levou Authorization', [N, S, F, G, H].every((a) => a.pedidos.every((p) => !p.auth)), `${[N, S, F, G, H].reduce((s, a) => s + a.pedidos.length, 0)} pedidos`);
  ok('sem erros de página no console', logs.every((l) => !/Uncaught|TypeError|ReferenceError/.test(l) || /Failed to fetch|net::ERR|Failed to load resource/.test(l)), `${logs.length} linhas`);
} catch (e) {
  falhas++;
  console.log('FALHA inesperada:', e instanceof Error ? e.stack?.split('\n').slice(0, 10).join(' | ') : e);
} finally {
  try { await nav.close(); } catch { /* ok */ }
  try { process.kill(-servidor.pid); } catch { /* ok */ }
}
console.log(falhas === 0 ? '\nTUDO OK' : `\n${falhas} FALHA(S)`);
process.exit(falhas === 0 ? 0 : 1);
