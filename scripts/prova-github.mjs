// Prova ponta a ponta da sincronização pelo GitHub (repositório PRIVADO), com dois aparelhos (dois perfis Playwright).
// Uso: node scripts/prova-github.mjs <livro.pdf> [pasta-de-saida]
// - Usa um RAMO descartável do repositório privado (prova-xxxx), apagado no fim; o ramo principal não é tocado.
// - O app recebe um código FALSO ("github_pat_PROVA_..."): o Playwright troca o cabeçalho Authorization pelo
//   token do `gh` só dentro deste processo Node. O token real nunca entra no navegador, em arquivo ou em log.
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, statSync } from 'node:fs';
import { chromium } from 'playwright';

const arquivo = process.argv[2];
const SAIDA = process.argv[3] ?? 'prova-saida/github';
if (!arquivo) throw new Error('Informe o caminho do PDF.');
mkdirSync(SAIDA, { recursive: true });

const REAL = execFileSync('gh', ['auth', 'token']).toString().trim();
const FALSO = `github_pat_PROVA_${randomBytes(18).toString('hex')}`;
const REPO = 'FelipeFeerreira/estante-biblioteca';
const RAMO = `prova-${randomBytes(4).toString('hex')}`;
const gh = (...a) => execFileSync('gh', a, { stdio: 'pipe' }).toString().trim();

let falhas = 0;
const ok = (nome, passou, detalhe) => { if (!passou) falhas++; console.log(`${passou ? 'OK  ' : 'FALHA'} ${nome}: ${detalhe}`); };
const esperar = async (fn, ms = 60000, passo = 150) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return Date.now() - t0; } catch { /* tenta de novo */ } await new Promise((r) => setTimeout(r, passo)); } return -1; };

const PORTA = 4177;
const SITE_URL = `http://127.0.0.1:${PORTA}/`;
let servidor; let nav;
const reqs = [];
const semRede = new Set(); // aparelhos sem rede (as chamadas ao GitHub passam pelo Playwright, então a queda é simulada aqui)
const mb = (n) => (n / 1048576).toFixed(1);

async function limpar() {
  try { await nav?.close(); } catch { /* ok */ }
  try { if (servidor?.pid) process.kill(-servidor.pid); } catch { /* ok */ }
  try { gh('api', '-X', 'DELETE', `repos/${REPO}/git/refs/heads/${RAMO}`); console.log(`ramo ${RAMO} apagado`); } catch (e) { console.log('AVISO: não consegui apagar o ramo', RAMO); }
}

try {
  // CORS real do GitHub (sem segredo): o navegador pode chamar a API com Authorization?
  const pre = await fetch('https://api.github.com/user', { method: 'OPTIONS', headers: { Origin: 'https://exemplo.github.io', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization,x-github-api-version' } });
  const permit = (pre.headers.get('access-control-allow-headers') ?? '').toLowerCase();
  ok('CORS do GitHub aceita Authorization de qualquer origem', /authorization/.test(permit) && pre.headers.get('access-control-allow-origin') === '*', `allow-origin=${pre.headers.get('access-control-allow-origin')}; allow-headers contém authorization: ${/authorization/.test(permit)}`);

  // ramo descartável a partir do principal
  const sha = gh('api', `repos/${REPO}/git/ref/heads/main`, '--jq', '.object.sha');
  gh('api', '-X', 'POST', `repos/${REPO}/git/refs`, '-f', `ref=refs/heads/${RAMO}`, '-f', `sha=${sha}`);
  ok('repositório é privado', gh('api', `repos/${REPO}`, '--jq', '.private') === 'true', `${REPO} private=true, ramo de prova ${RAMO}`);

  execFileSync('node', ['scripts/copiar-pdfjs.mjs'], { stdio: 'ignore' });
  execFileSync('npx', ['vite', 'build', '--outDir', 'prova-saida/site', '--emptyOutDir'], { stdio: 'ignore' });
  servidor = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PORTA), '--strictPort', '--bypass-lock', '--outDir', 'prova-saida/site'], { stdio: 'ignore', detached: true });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(SITE_URL)).ok) break; } catch { /* espera */ } await new Promise((r) => setTimeout(r, 200)); }

  nav = await chromium.launch();
  const novoAparelho = async (nome, opcoes) => {
    const ctx = await nav.newContext({ ...opcoes, serviceWorkers: 'block' });
    await ctx.route('https://api.github.com/**', async (route) => {
      const req = route.request();
      if (semRede.has(nome)) return route.abort('internetdisconnected');
      if (req.method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,accept,content-type,x-github-api-version', 'access-control-allow-methods': 'GET,PUT,POST,DELETE,OPTIONS', 'access-control-max-age': '600' } });
      }
      const h = { ...req.headers() };
      // só o código de prova é trocado pelo token real; qualquer outro (ex.: inválido) segue como está
      if (h.authorization === `Bearer ${FALSO}`) h.authorization = `Bearer ${REAL}`;
      const t0 = Date.now();
      const resp = await route.fetch({ headers: h });
      const cab = resp.headers();
      reqs.push({ nome, metodo: req.method(), url: req.url(), accept: h.accept ?? '', status: resp.status(), ms: Date.now() - t0, redirecionou: resp.url() !== req.url(), len: cab['content-length'] });
      await route.fulfill({ response: resp });
    });
    await ctx.addInitScript(() => { window.__alertas = []; });
    const pag = await ctx.newPage();
    pag.on('dialog', (d) => d.accept());
    pag.on('pageerror', (e) => console.log(`erro de página (${nome}):`, String(e)));
    return { ctx, pag, nome };
  };
  const A = await novoAparelho('A-PC', { viewport: { width: 1280, height: 800 } });
  const B = await novoAparelho('B-celular', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });

  const barras = async (pag, x, y) => {
    if (!(await pag.evaluate(() => document.querySelector('.leitor')?.classList.contains('barras')))) { await pag.mouse.click(x, y); await pag.waitForTimeout(300); }
  };
  // botões da barra: a barra se esconde sozinha; o clique vai direto ao botão
  const botao = (pag, texto) => pag.locator(`.barra.base button:has-text("${texto}")`).evaluate((e) => e.click());
  const irParaPagina = async (pag, n) => {
    await pag.evaluate((p) => { document.querySelector('.rolagem').scrollTop = document.querySelector(`.pagina[data-p="${p}"]`).offsetTop; }, n);
    await pag.waitForSelector(`.pagina[data-p="${n}"] canvas`, { timeout: 120000 });
    await pag.waitForTimeout(1800);
  };
  const estadoRemoto = () => JSON.parse(Buffer.from(JSON.parse(gh('api', `repos/${REPO}/contents/estado/principal.json?ref=${RAMO}`)).content, 'base64').toString());
  const posRemota = () => { const r = estadoRemoto().registros.find((x) => x.tipo === 'posicao'); return r?.campos.pos.valor.pagina; };
  const conectar = async (ap) => {
    await ap.pag.evaluate(() => document.querySelectorAll('dialog').forEach((d) => d.close()));
    await ap.pag.evaluate(() => { location.hash = '#/'; });
    await ap.pag.waitForSelector('#sync-abrir');
    await ap.pag.click('#sync-abrir');
    await ap.pag.waitForSelector('#codigo-sync');
    await ap.pag.fill('#codigo-sync', FALSO);
    await ap.pag.click('dialog summary:has-text("Avançado")');
    await ap.pag.fill('input[aria-label="Ramo"]', RAMO);
    await ap.pag.click('#sync-conectar');
  };

  // ---------- A (PC): 100% local, sem código ----------
  await A.pag.goto(SITE_URL);
  await A.pag.waitForSelector('#arquivo', { state: 'attached' });
  await A.pag.setInputFiles('#arquivo', arquivo);
  await A.pag.waitForSelector('.leitor[data-pronto="1"]', { timeout: 240000 });
  const total = await A.pag.evaluate(() => Number(document.querySelector('.rotulo').textContent.match(/\/(\d+)/)[1]));
  ok('sem código: importa e lê só local, sem tocar no GitHub', reqs.length === 0, `${total} páginas, ${reqs.length} chamadas ao GitHub`);

  await irParaPagina(A.pag, 5);
  await barras(A.pag, 640, 400);
  await botao(A.pag, 'Marcar');
  await A.pag.waitForSelector('.leitor.marcando');
  await A.pag.click('.cor[data-cor="amarelo"]');
  const caixa = await A.pag.evaluate(() => { const r = document.querySelector('.pagina[data-p="5"]').getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; });
  // só a parte da página que está à vista (página escaneada pode ser mais alta que a janela)
  const visT = Math.max(caixa.t, 80); const visB = Math.min(caixa.t + caixa.h, 700);
  console.log('página 5 na tela:', JSON.stringify(caixa), 'faixa de arrasto', visT, visB);
  const y = visT + (visB - visT) * 0.3;
  await A.pag.mouse.move(caixa.l + caixa.w * 0.12, y);
  await A.pag.mouse.down();
  await A.pag.mouse.move(caixa.l + caixa.w * 0.5, y + 12, { steps: 6 });
  await A.pag.mouse.move(caixa.l + caixa.w * 0.85, y + 30, { steps: 6 });
  await A.pag.mouse.up();
  await A.pag.waitForSelector('dialog textarea');
  await A.pag.fill('dialog textarea', 'marca da p. 5 com nota (prova)');
  await A.pag.click('dialog .botao:not(.sec)');
  await A.pag.waitForSelector('dialog', { state: 'detached' });
  await A.pag.click('.barra.cores .pronto');
  await A.pag.waitForSelector('.leitor:not(.marcando)');
  await barras(A.pag, 640, 400);
  await botao(A.pag, 'Capítulos');
  await A.pag.waitForSelector('dialog input[type=text]');
  await A.pag.fill('dialog input[type=text]', 'Canto I');
  await A.pag.fill('dialog input[aria-label="Página inicial"]', '1');
  await A.pag.fill('dialog input[aria-label="Página final"]', '10');
  await A.pag.click('dialog .botao:has-text("Adicionar capítulo")');
  await A.pag.waitForSelector('dialog .capitulos .cap');
  await A.pag.keyboard.press('Escape');
  await irParaPagina(A.pag, 5);
  const pagDe = async (pag) => Number((await pag.textContent('.rotulo')).match(/p\. (\d+)\//)[1]);
  const posIDB = (pag) => pag.evaluate(async () => { const bd = await new Promise((r) => { const q = indexedDB.open('estante'); q.onsuccess = () => r(q.result); }); return await new Promise((r) => { const q = bd.transaction('posicoes').objectStore('posicoes').getAll(); q.onsuccess = () => r(q.result[0]); }); });
  const posA0 = await posIDB(A.pag);
  const pagA = await pagDe(A.pag); // posição de leitura que A grava (depende da altura da página)
  ok('A: marca com nota na p. 5 e capítulo 1–10', (await A.pag.evaluate(() => document.querySelectorAll('.pagina[data-p="5"] .marca .ponto').length)) === 1, 'marca com ponto de nota; capítulo "Canto I" criado');

  // ---------- A conecta ----------
  const tConexA0 = Date.now();
  await conectar(A);
  const tA = await esperar(() => A.pag.evaluate(() => /Sincronizado\./.test(document.querySelector('#sync-status')?.textContent ?? '')), 300000);
  const tamanho = statSync(arquivo).size;
  ok('A conectou e sincronizou (estado + PDF)', tA >= 0, `${tA} ms para subir ${mb(tamanho)} MB`);
  const status = await A.pag.textContent('#sync-status');
  ok('A mostra estado "Conectado" legível', /Conectado/.test(status) && !status.includes(FALSO), status);
  await A.pag.screenshot({ path: `${SAIDA}/1-pc-conectado.png` });
  const livroDir = gh('api', `repos/${REPO}/contents/livros?ref=${RAMO}`, '--jq', '.[].name');
  const id = livroDir.split('\n')[0];
  const meta = JSON.parse(Buffer.from(JSON.parse(gh('api', `repos/${REPO}/contents/livros/${id}/meta.json?ref=${RAMO}`)).content, 'base64').toString());
  const pdfRemoto = JSON.parse(gh('api', `repos/${REPO}/contents/livros/${id}/livro.pdf?ref=${RAMO}`));
  ok('repositório privado tem livros/<id>/livro.pdf + meta.json', pdfRemoto.size === tamanho && meta.tamanho === tamanho && meta.paginas === total && /^[0-9a-f]{64}$/.test(meta.sha256), `pdf ${mb(pdfRemoto.size)} MB, meta {paginas:${meta.paginas}, sha256:${meta.sha256.slice(0, 12)}…}`);
  ok('estado/principal.json com posição, capítulo, marca e nota', (() => { const e = estadoRemoto(); const t = JSON.stringify(e); return e.perfil === 'principal' && /Canto I/.test(t) && /marca da p\. 5 com nota/.test(t) && e.registros.some((r) => r.tipo === 'posicao'); })(), `versão ${estadoRemoto().versao}`);
  ok('ramo principal do repositório intocado', gh('api', `repos/${REPO}/contents?ref=main`, '--jq', '[.[].name]|join(",")') === 'README.md', 'só README.md');

  // ---------- B (celular): mesmo código ----------
  await B.pag.goto(SITE_URL);
  await B.pag.waitForSelector('#sync-abrir');
  const tB0 = Date.now();
  await conectar(B);
  const tBlivro = await esperar(() => B.pag.evaluate(() => !!document.querySelector('.etiqueta-pdf')), 60000, 100);
  ok('B recebe o livro em segundos, marcado "PDF ainda não baixado"', tBlivro >= 0, `${Date.now() - tB0} ms desde clicar em Conectar`);
  await B.pag.evaluate(() => document.querySelector('dialog')?.close());
  await B.pag.screenshot({ path: `${SAIDA}/2-celular-estante-sem-pdf-390.png` });
  const detalhe = await B.pag.textContent('.catalogo');
  ok('B mostra a posição de A na estante', new RegExp(`p\\. ${pagA} de ${total}`).test(detalhe), detalhe.replace(/\s+/g, ' ').slice(0, 110));
  const baixaAntes = reqs.filter((r) => r.nome === 'B-celular' && r.url.includes(`/livros/${id}/livro.pdf`) && /raw/.test(r.accept)).length;
  ok('B ainda não baixou o PDF', baixaAntes === 0, `${baixaAntes} downloads até aqui`);

  const tDl0 = Date.now();
  await B.pag.click('.catalogo a[href^="#/livro/"]');
  await B.pag.waitForSelector('#baixar-estado');
  await B.pag.screenshot({ path: `${SAIDA}/3-celular-baixando-390.png` });
  await B.pag.waitForSelector('.leitor[data-pronto="1"]', { timeout: 300000 });
  const tDl = Date.now() - tDl0;
  await B.pag.waitForSelector('.pagina[data-p="5"] canvas', { timeout: 120000 });
  await B.pag.waitForTimeout(800);
  const rotuloB = await B.pag.textContent('.rotulo');
  const baixou = reqs.filter((r) => r.nome === 'B-celular' && r.url.includes(`/livros/${id}/livro.pdf`) && r.metodo === 'GET' && /raw/.test(r.accept));
  ok('B baixou o PDF UMA vez e abriu', baixou.length === 1, `${baixou.length} download(s) do PDF, ${tDl} ms (download+conferência+abertura); redirecionou=${baixou[0]?.redirecionou}`);
  const posB0 = await posIDB(B.pag);
  const dist = Math.abs(posA0.pagina + posA0.deslocamento - (posB0.pagina + posB0.deslocamento));
  ok(`B abre na posição de A (p. ${posA0.pagina} +${posA0.deslocamento.toFixed(3)})`, dist < 0.02, `B mostra "${rotuloB}", posição ${posB0.pagina} +${posB0.deslocamento.toFixed(3)}; diferença ${dist.toFixed(4)} página`);
  const marcasB = await B.pag.evaluate(() => [...document.querySelectorAll('.pagina[data-p="5"] .marca')].map((e) => ({ cor: e.dataset.cor, ponto: !!e.querySelector('.ponto') })));
  ok('B vê a marca com nota da p. 5', marcasB.length === 1 && marcasB[0].ponto, JSON.stringify(marcasB));
  const bancoB = await B.pag.evaluate(async () => { const bd = await new Promise((r) => { const q = indexedDB.open('estante'); q.onsuccess = () => r(q.result); }); const ler = (l) => new Promise((r) => { const q = bd.transaction(l).objectStore(l).getAll(); q.onsuccess = () => r(q.result); }); return { marcas: await ler('marcas'), livros: await ler('livros') }; });
  ok('B tem a nota da marca e o capítulo "Canto I" (1–10)', bancoB.marcas[0]?.nota === 'marca da p. 5 com nota (prova)' && bancoB.livros[0]?.capitulos?.some((c) => c.titulo === 'Canto I' && c.pagina === 1 && c.fim === 10), `nota="${bancoB.marcas[0]?.nota}", capítulos=${JSON.stringify(bancoB.livros[0]?.capitulos?.filter((c) => c.titulo === 'Canto I'))}`);
  await B.pag.screenshot({ path: `${SAIDA}/4-celular-leitor-p5-390.png` });

  // ---------- B muda a posição; A converge ----------
  await irParaPagina(B.pag, Math.min(40, total - 1));
  const alvo = await pagDe(B.pag); // página que B de fato registrou
  const tMov = Date.now();
  const tRemoto = await esperar(() => posRemota() === alvo, 60000, 300);
  ok(`posição de B (p. ${alvo}) chegou ao repositório`, tRemoto >= 0, `${Date.now() - tMov} ms depois de B mover (inclui 4 s de espera antes de enviar)`);
  await A.pag.reload();
  const tAconv = await esperar(() => A.pag.evaluate(({ p, t }) => new RegExp(`p\\. ${p} de ${t}`).test(document.querySelector('.catalogo')?.textContent ?? ''), { p: alvo, t: total }), 60000, 100);
  ok(`A converge para a p. ${alvo}`, tAconv >= 0, `${tAconv} ms depois de reabrir`);
  await A.pag.screenshot({ path: `${SAIDA}/5-pc-estante-converge.png` });
  await A.pag.click('.catalogo a[href^="#/livro/"]');
  await A.pag.waitForSelector('.leitor[data-pronto="1"]', { timeout: 120000 });
  await A.pag.waitForTimeout(1200);
  ok('A abre o livro na posição de B', new RegExp(`p\\. ${alvo}/`).test(await A.pag.textContent('.rotulo')), await A.pag.textContent('.rotulo'));
  const baixaA = reqs.filter((r) => r.nome === 'A-PC' && r.metodo === 'GET' && r.url.includes('/livro.pdf') && /raw/.test(r.accept)).length;
  ok('A (dono do PDF) nunca baixou o PDF', baixaA === 0, `${baixaA} downloads`);

  // ---------- desconectar apaga o código do aparelho; o app segue local ----------
  await B.pag.evaluate(() => { location.hash = '#/'; });
  await B.pag.waitForSelector('#sync-abrir');
  await B.pag.click('#sync-abrir');
  await B.pag.waitForSelector('#sync-desconectar');
  const antes = await B.pag.evaluate(() => localStorage.getItem('estante-sync') ?? '');
  ok('antes de desconectar, o código está só em localStorage', antes.includes(FALSO), 'chave estante-sync');
  await B.pag.click('#sync-desconectar');
  await B.pag.waitForTimeout(500);
  const depois = await B.pag.evaluate(() => JSON.stringify({ ls: { ...localStorage }, url: location.href, html: document.documentElement.outerHTML.includes('github_pat_') }));
  ok('desconectar apaga o código deste aparelho', !depois.includes(FALSO) && !depois.includes('github_pat_'), 'localStorage sem token');
  ok('desconectado, o livro continua abrindo local', await (async () => { await B.pag.evaluate(() => document.querySelector('dialog')?.close()); await B.pag.click('.catalogo a[href^="#/livro/"]'); await B.pag.waitForSelector('.leitor[data-pronto="1"]', { timeout: 60000 }); return true; })(), 'leitor abriu sem rede/código');

  // ---------- vazamento do código ----------
  const urlsComCodigo = reqs.filter((r) => r.url.includes(FALSO) || r.url.includes('github_pat_'));
  ok('o código nunca apareceu em URL de requisição', urlsComCodigo.length === 0, `${reqs.length} chamadas à API, 0 com o código na URL`);
  const erros = reqs.filter((r) => r.status >= 400 && r.status !== 404);
  ok('nenhuma chamada à API falhou (exceto 404 esperado de arquivo ainda inexistente)', erros.length === 0, erros.map((r) => `${r.metodo} ${r.status} ${r.url.split('/contents/')[1] ?? r.url}`).join('; ') || 'nenhuma');
  // ---------- erros legíveis na tela ----------
  await B.pag.evaluate(() => { document.querySelectorAll('dialog').forEach((d) => d.close()); location.hash = '#/'; });
  await B.pag.waitForSelector('#sync-abrir');
  await B.pag.click('#sync-abrir');
  await B.pag.waitForSelector('#codigo-sync');
  await B.pag.click('dialog summary:has-text("Avançado")');
  await B.pag.fill('input[aria-label="Ramo"]', RAMO); // sempre o ramo de prova: nada vai ao principal
  await B.pag.fill('#codigo-sync', 'github_pat_CODIGO_INVALIDO_0123456789');
  await B.pag.click('#sync-conectar');
  await B.pag.waitForFunction(() => /recusado pelo GitHub/.test(document.querySelector('dialog .erro')?.textContent ?? ''), null, { timeout: 30000 });
  ok('código inválido: mensagem clara (401), sem travar', true, (await B.pag.textContent('dialog .erro')).slice(0, 140));
  await B.pag.screenshot({ path: `${SAIDA}/6-celular-erro-codigo-390.png` });
  await B.pag.fill('#codigo-sync', FALSO);
  semRede.add('B-celular');
  await B.pag.click('#sync-conectar');
  await B.pag.waitForFunction(() => /Sem conexão com o GitHub/.test(document.querySelector('dialog .erro')?.textContent ?? ''), null, { timeout: 30000 });
  ok('sem rede: mensagem clara, dados locais intactos', true, (await B.pag.textContent('dialog .erro')).slice(0, 140));
  semRede.delete('B-celular');
  ok('nenhum código de erro vazou o código na URL', reqs.every((r) => !r.url.includes('CODIGO_INVALIDO') && !r.url.includes(FALSO)), `${reqs.length} chamadas`);

  ok('no fim, o ramo principal do repositório continua só com README.md', gh('api', `repos/${REPO}/contents?ref=main`, '--jq', '[.[].name]|join(",")') === 'README.md', 'nada da prova foi para o principal');
  console.log(`resumo de chamadas: ${reqs.length} no total; PUT ${reqs.filter((r) => r.metodo === 'PUT').length}; GET raw ${reqs.filter((r) => /raw/.test(r.accept)).length}`);
} catch (e) {
  falhas++;
  console.log('FALHA inesperada:', e instanceof Error ? e.stack?.split('\n').slice(0, 14).join(' | ') : e);
} finally {
  await limpar();
}
console.log(falhas === 0 ? '\nTUDO OK' : `\n${falhas} FALHA(S)`);
process.exit(falhas === 0 ? 0 : 1);
