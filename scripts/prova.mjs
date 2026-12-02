// Prova ponta a ponta: importa 300+ páginas, salva posição, recarrega, cria 5 notas, exporta .md,
// confere 390 px sem rolagem horizontal (retrato e paisagem). Uso: npm run prova
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const SAIDA = 'prova-saida';
mkdirSync(SAIDA, { recursive: true });
await new Promise((ok, no) => {
  const g = spawn('node', ['scripts/gerar-pdf-teste.mjs', `${SAIDA}/livro-de-teste.pdf`, '320'], { stdio: 'inherit' });
  g.on('exit', (c) => (c === 0 ? ok() : no(new Error('gerar pdf'))));
});

// As provas constroem o site num diretório próprio (prova-saida/site): não tocam em docs/ (a pasta publicada).
const SITE = 'prova-saida/site';
execFileSync('node', ['scripts/copiar-pdfjs.mjs'], { stdio: 'ignore' });
execFileSync('npx', ['vite', 'build', '--outDir', SITE, '--emptyOutDir'], { stdio: 'ignore' });
const servidor = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', '4173', '--strictPort', '--bypass-lock', '--outDir', SITE], { stdio: 'ignore', detached: true });
const URL = 'http://127.0.0.1:4173/';
for (let i = 0; i < 50; i++) {
  try { if ((await fetch(URL)).ok) break; } catch { /* espera */ }
  await new Promise((r) => setTimeout(r, 200));
}

const resultado = { checagens: {} };
const ok = (nome, passou, detalhe) => {
  resultado.checagens[nome] = { passou, detalhe };
  console.log(`${passou ? 'OK  ' : 'FALHA'} ${nome}: ${detalhe}`);
};

const nav = await chromium.launch();
const ctx = await nav.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, acceptDownloads: true });
const pag = await ctx.newPage();
const erros = [];
pag.on('pageerror', (e) => erros.push(String(e)));
pag.on('console', (m) => m.type() === 'error' && erros.push(m.text()));

const semRolagemH = () => pag.evaluate(() => ({
  doc: document.documentElement.scrollWidth <= window.innerWidth,
  rol: (document.querySelector('.rolagem')?.scrollWidth ?? 0) <= (document.querySelector('.rolagem')?.clientWidth ?? 1),
  largura: window.innerWidth,
}));
const estadoLeitura = () => pag.evaluate(() => {
  const m = document.querySelector('.rotulo')?.textContent?.match(/p\. (\d+)\/(\d+)/);
  return { pagina: m ? Number(m[1]) : 0, total: m ? Number(m[2]) : 0, topo: document.querySelector('.rolagem')?.scrollTop ?? -1 };
});
const mostrarBarras = async (x = 195, y = 420) => {
  if (!(await pag.evaluate(() => document.querySelector('.leitor')?.classList.contains('barras')))) {
    await pag.mouse.click(x, y);
    await pag.waitForTimeout(250);
  }
};

// 1. importar
await pag.goto(URL);
await pag.waitForSelector('#arquivo', { state: 'attached' });
await pag.screenshot({ path: `${SAIDA}/1-biblioteca-vazia.png` });
const t0 = Date.now();
await pag.setInputFiles('#arquivo', `${SAIDA}/livro-de-teste.pdf`);
await pag.waitForSelector('.leitor[data-pronto="1"]', { timeout: 60000 });
const msImport = Date.now() - t0;
await pag.waitForSelector('.pagina[data-p="1"] canvas');
const e0 = await estadoLeitura();
ok('importou 300+ páginas', e0.total >= 300, `${e0.total} páginas, leitor pronto em ${msImport} ms`);
ok('1ª página renderizada', true, 'canvas presente');
const capsN = await pag.evaluate(async () => {
  const bd = await new Promise((r) => { const q = indexedDB.open('estante'); q.onsuccess = () => r(q.result); });
  return await new Promise((r) => { const q = bd.transaction('livros').objectStore('livros').getAll(); q.onsuccess = () => r(q.result[0]); });
});
ok('capítulos lidos do índice do PDF', capsN.capitulos.length === 8, `${capsN.capitulos.length} capítulos (${capsN.capitulos.slice(0, 2).map((c) => c.titulo + ' p.' + c.pagina).join(', ')}…)`);
await pag.screenshot({ path: `${SAIDA}/2-leitor-390.png` });
const h1 = await semRolagemH();
ok('390 px sem rolagem horizontal (leitor)', h1.doc && h1.rol && h1.largura === 390, JSON.stringify(h1));

// 2. posição: vai para a página 150 a 40% e recarrega
await pag.evaluate(() => {
  const r = document.querySelector('.rolagem');
  const alvo = document.querySelector('.pagina[data-p="150"]');
  r.scrollTop = alvo.offsetTop + alvo.offsetHeight * 0.4;
});
await pag.waitForSelector('.pagina[data-p="150"] canvas');
await pag.waitForTimeout(700);
const antes = await estadoLeitura();
await pag.reload();
await pag.waitForSelector('.leitor[data-pronto="1"]', { timeout: 30000 });
await pag.waitForSelector('.pagina[data-p="150"] canvas');
await pag.waitForTimeout(500);
const depois = await estadoLeitura();
const difPx = Math.abs(depois.topo - antes.topo);
ok('posição volta após recarregar', antes.pagina === 150 && depois.pagina === 150 && difPx < 6, `antes p.${antes.pagina} topo=${Math.round(antes.topo)} · depois p.${depois.pagina} topo=${Math.round(depois.topo)} (dif ${difPx.toFixed(1)} px)`);

// 3. cinco notas (3 com trecho selecionado, 2 só com texto), em capítulos diferentes
const alvos = [[3, true], [45, false], [100, true], [150, true], [250, false]];
let k = 0;
for (const [p, comTrecho] of alvos) {
  await pag.evaluate((n) => {
    const r = document.querySelector('.rolagem');
    const a = document.querySelector(`.pagina[data-p="${n}"]`);
    r.scrollTop = a.offsetTop + 2;
  }, p);
  await pag.waitForSelector(`.pagina[data-p="${p}"] .textLayer span`);
  await pag.waitForTimeout(500);
  if (comTrecho) {
    await pag.evaluate((n) => {
      const span = document.querySelectorAll(`.pagina[data-p="${n}"] .textLayer span`)[3];
      const rg = document.createRange();
      rg.selectNodeContents(span);
      const s = getSelection(); s.removeAllRanges(); s.addRange(rg);
    }, p);
    await pag.waitForTimeout(200);
  }
  await mostrarBarras();
  await pag.click('.barra.base .principal');
  await pag.fill('dialog textarea', `Nota ${++k} de teste na página ${p}.`);
  if (k === 1) await pag.screenshot({ path: `${SAIDA}/3-nota-390.png` });
  await pag.click('dialog .botao:not(.sec)');
  await pag.waitForSelector('dialog', { state: 'detached' });
}
const notasBanco = await pag.evaluate(async () => {
  const bd = await new Promise((r) => { const q = indexedDB.open('estante'); q.onsuccess = () => r(q.result); });
  return await new Promise((r) => { const q = bd.transaction('notas').objectStore('notas').getAll(); q.onsuccess = () => r(q.result); });
});
ok('5 notas gravadas', notasBanco.length === 5, `${notasBanco.length} no IndexedDB; ${notasBanco.filter((n) => n.trecho).length} com trecho selecionado`);

// 4. exportar
await mostrarBarras();
await pag.click('.barra.base button:has-text("Notas")');
await pag.waitForSelector('dialog .nota');
await pag.screenshot({ path: `${SAIDA}/4-notas-390.png` });
const [dl] = await Promise.all([pag.waitForEvent('download'), pag.click('dialog .botao:has-text("Exportar livro")')]);
const arqMd = `${SAIDA}/${dl.suggestedFilename()}`;
await dl.saveAs(arqMd);
const md = readFileSync(arqMd, 'utf8');
const nNotasMd = (md.match(/^- \*\*p\. /gm) ?? []).length;
const fm = md.match(/^---\n([\s\S]*?)\n---\n/);
ok('exportou .md com as 5 notas', nNotasMd === 5, `${arqMd}: ${nNotasMd} notas em lista`);
ok('frontmatter livro/autor/capitulos/data', !!fm && /livro: /.test(fm[1]) && /autor: /.test(fm[1]) && /capitulos: \[/.test(fm[1]) && /data: \d{4}-\d{2}-\d{2}/.test(fm[1]), fm ? fm[1].replace(/\n/g, ' | ') : 'sem frontmatter');
ok('trechos citados no .md', (md.match(/^  > /gm) ?? []).length === 3, `${(md.match(/^  > /gm) ?? []).length} trechos`);
await pag.keyboard.press('Escape');

// 5. paisagem
await pag.setViewportSize({ width: 844, height: 390 });
await pag.waitForTimeout(900);
const h2 = await semRolagemH();
const paisagem = await estadoLeitura();
await pag.waitForTimeout(3000);
await mostrarBarras(422, 195);
await pag.screenshot({ path: `${SAIDA}/5-paisagem-844x390.png` });
await pag.click('.barra.base .principal');
await pag.waitForSelector('dialog textarea');
await pag.screenshot({ path: `${SAIDA}/5b-paisagem-nota.png` });
const cabe = await pag.evaluate(() => { const r = document.querySelector('dialog').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight + 1; });
ok('folha de nota cabe na paisagem', cabe, 'dentro da janela 844x390');
await pag.keyboard.press('Escape');
ok('paisagem sem rolagem horizontal', h2.doc && h2.rol, JSON.stringify(h2) + ` · lendo p.${paisagem.pagina}`);

// 6. biblioteca com progresso
await pag.setViewportSize({ width: 390, height: 844 });
await pag.goto(URL + '#/');
await pag.waitForSelector('.catalogo .cartao:not(.adicionar)');
await pag.screenshot({ path: `${SAIDA}/6-biblioteca-390.png` });
const h3 = await semRolagemH();
ok('biblioteca sem rolagem horizontal', h3.doc, JSON.stringify(h3));
ok('sem erros no console', erros.length === 0, erros.length ? erros.slice(0, 3).join(' | ') : 'nenhum');

await nav.close();
try { process.kill(-servidor.pid); } catch { /* já encerrou */ }
const falhas = Object.values(resultado.checagens).filter((c) => !c.passou).length;
writeFileSync(`${SAIDA}/prova.json`, JSON.stringify(resultado, null, 2));
console.log(falhas === 0 ? '\nPROVA COMPLETA: todas as checagens passaram.' : `\n${falhas} checagem(ns) falharam.`);
process.exit(falhas === 0 ? 0 : 1);
