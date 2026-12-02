// Prova ponta a ponta de marcações coloridas e capítulos por faixa de páginas.
// Uso: npm run build && node scripts/prova-marcas.mjs <livro.pdf> [pasta-de-saida]
// PDF escaneado (sem texto) também serve: a marcação é por retângulo arrastado.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const arquivo = process.argv[2];
const SAIDA = process.argv[3] ?? 'prova-saida/marcas';
if (!arquivo) throw new Error('Informe o caminho do PDF.');
mkdirSync(SAIDA, { recursive: true });

const servidor = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', '4175', '--strictPort', '--bypass-lock'], { stdio: 'ignore', detached: true });
const URL = 'http://127.0.0.1:4175/';
for (let i = 0; i < 50; i++) {
  try { if ((await fetch(URL)).ok) break; } catch { /* espera */ }
  await new Promise((r) => setTimeout(r, 200));
}

let falhas = 0;
const ok = (nome, passou, detalhe) => { if (!passou) falhas++; console.log(`${passou ? 'OK  ' : 'FALHA'} ${nome}: ${detalhe}`); };

const nav = await chromium.launch();
const ctx = await nav.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, acceptDownloads: true });
const pag = await ctx.newPage();
const erros = [];
pag.on('pageerror', (e) => erros.push(String(e)));
pag.on('console', (m) => m.type() === 'error' && erros.push(m.text()));
pag.on('dialog', (d) => d.accept());

const barras = async (x = 195, y = 420) => {
  if (!(await pag.evaluate(() => document.querySelector('.leitor')?.classList.contains('barras')))) { await pag.mouse.click(x, y); await pag.waitForTimeout(250); }
};
const irParaPagina = async (n) => {
  await pag.evaluate((p) => { document.querySelector('.rolagem').scrollTop = document.querySelector(`.pagina[data-p="${p}"]`).offsetTop; }, n);
  await pag.waitForSelector(`.pagina[data-p="${n}"] canvas`, { timeout: 60000 });
  await pag.waitForTimeout(600);
};
const marcasNaPagina = (n) => pag.evaluate((p) => [...document.querySelectorAll(`.pagina[data-p="${p}"] .marcas .marca`)].map((e) => ({ cor: e.dataset.cor, fundo: getComputedStyle(e).backgroundColor, l: e.style.left, t: e.style.top, w: e.style.width, h: e.style.height })), n);
const semRolagemH = () => pag.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && document.querySelector('.rolagem').scrollWidth <= document.querySelector('.rolagem').clientWidth);

await pag.goto(URL);
await pag.waitForSelector('#arquivo', { state: 'attached' });
await pag.setInputFiles('#arquivo', arquivo);
await pag.waitForSelector('.leitor[data-pronto="1"]', { timeout: 180000 });
const total = await pag.evaluate(() => Number(document.querySelector('.rotulo').textContent.match(/\/(\d+)/)[1]));
ok('importou', total > 0, `${total} páginas`);

// 1. três marcações de cores diferentes na p. 5, por arrastar retângulo
await irParaPagina(5);
await barras();
await pag.click('.barra.base button:has-text("Marcar")');
await pag.waitForSelector('.leitor.marcando');
const caixa = await pag.evaluate(() => { const r = document.querySelector('.pagina[data-p="5"]').getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; });
const cores = [['amarelo', 0.18], ['verde', 0.38], ['azul', 0.58]];
for (const [cor, fy] of cores) {
  await pag.click(`.cor[data-cor="${cor}"]`);
  const y = caixa.t + caixa.h * fy;
  await pag.mouse.move(caixa.l + caixa.w * 0.12, y);
  await pag.mouse.down();
  await pag.mouse.move(caixa.l + caixa.w * 0.5, y + caixa.h * 0.02, { steps: 6 });
  await pag.mouse.move(caixa.l + caixa.w * 0.85, y + caixa.h * 0.05, { steps: 6 });
  await pag.mouse.up();
  await pag.waitForTimeout(250);
}
const m5 = await marcasNaPagina(5);
ok('3 marcações na p. 5, cores diferentes', m5.length === 3 && new Set(m5.map((m) => m.cor)).size === 3, JSON.stringify(m5.map((m) => `${m.cor} ${m.fundo}`)));
ok('retângulo guardado em % da página', m5.every((m) => /%$/.test(m.l) && /%$/.test(m.w)), m5.map((m) => `${m.l},${m.t},${m.w},${m.h}`).join(' | '));
await pag.screenshot({ path: `${SAIDA}/1-marcando-390.png` });

// toque numa área vazia não cria marca
await pag.mouse.click(caixa.l + caixa.w * 0.5, caixa.t + caixa.h * 0.9);
await pag.waitForTimeout(200);
ok('toque sem arrastar não cria marca', (await marcasNaPagina(5)).length === 3, 'continua 3');
await pag.click('.barra.cores .pronto');
await pag.waitForSelector('.leitor:not(.marcando)');

// 2. nota + capítulo 'Canto I' de 1 a 10
await barras();
await pag.click('.barra.base .principal');
await pag.fill('dialog textarea', 'Nota da p. 5 que não pode sumir.');
await pag.click('dialog .botao:not(.sec)');
await pag.waitForSelector('dialog', { state: 'detached' });

await barras();
await pag.click('.barra.base button:has-text("Capítulos")');
await pag.waitForSelector('dialog input[type=text]');
// validações
await pag.fill('dialog input[type=text]', 'Canto I');
await pag.fill('dialog input[aria-label="Página inicial"]', '10');
await pag.fill('dialog input[aria-label="Página final"]', '1');
await pag.click('dialog .botao:has-text("Adicionar capítulo")');
const e1 = await pag.textContent('dialog .erro');
ok('recusa fim antes do começo', /final não pode vir antes/.test(e1 ?? ''), e1);
await pag.fill('dialog input[aria-label="Página inicial"]', '1');
await pag.fill('dialog input[aria-label="Página final"]', String(total + 5));
await pag.click('dialog .botao:has-text("Adicionar capítulo")');
const e2 = await pag.textContent('dialog .erro');
ok('recusa faixa fora do livro', /não pode passar/.test(e2 ?? ''), e2);
await pag.fill('dialog input[aria-label="Página final"]', '10');
await pag.click('dialog .botao:has-text("Adicionar capítulo")');
await pag.waitForSelector('dialog .capitulos .cap');
const linha = await pag.textContent('dialog .capitulos li:has(span:text-is("Canto I"))');
ok('capítulo criado com a faixa', /Canto I/.test(linha) && /p\. 1–10/.test(linha), linha.replace(/\s+/g, ' '));
await pag.screenshot({ path: `${SAIDA}/2-capitulos-390.png` });

// editar: 1–10 -> 1–12 e volta
const itemCanto = 'dialog .capitulos li:has(span:text-is("Canto I"))';
await pag.click(`${itemCanto} button:has-text("editar")`);
await pag.waitForSelector('dialog input[aria-label="Página final"]');
await pag.fill('dialog input[aria-label="Página final"]', '12');
await pag.click('dialog .botao:has-text("Salvar alterações")');
await pag.waitForSelector(`${itemCanto}:has-text("p. 1–12")`);
ok('editar a faixa', true, (await pag.textContent(itemCanto)).replace(/\s+/g, ' '));
await pag.click(`${itemCanto} button:has-text("editar")`);
await pag.waitForSelector('dialog input[aria-label="Página final"]');
await pag.fill('dialog input[aria-label="Página final"]', '10');
await pag.click('dialog .botao:has-text("Salvar alterações")');
await pag.waitForSelector(`${itemCanto}:has-text("p. 1–10")`);
await pag.keyboard.press('Escape');

// 3. reabrir: marcas e capítulo atual continuam
await pag.waitForTimeout(500);
await pag.reload();
await pag.waitForSelector('.leitor[data-pronto="1"]', { timeout: 60000 });
await pag.waitForSelector('.pagina[data-p="5"] canvas');
await pag.waitForTimeout(3200);
const depois = await marcasNaPagina(5);
ok('marcas visíveis ao reabrir', depois.length === 3 && depois.map((m) => m.cor).sort().join() === 'amarelo,azul,verde', depois.map((m) => m.cor).join(','));
const chip = await pag.evaluate(() => ({ chip: document.querySelector('.chip-cap')?.textContent, vis: getComputedStyle(document.querySelector('.chip-cap')).opacity, topo: document.querySelector('.capatual')?.textContent }));
ok('tela de leitura mostra o capítulo atual (p. 5 ∈ 1–10)', chip.chip === 'Canto I' && chip.topo === 'Canto I' && chip.vis === '1', JSON.stringify(chip));
await pag.screenshot({ path: `${SAIDA}/3-reaberto-390.png` });
const capFora = await pag.evaluate(async (n) => { document.querySelector('.rolagem').scrollTop = document.querySelector('.pagina[data-p="12"]').offsetTop; await new Promise((r) => setTimeout(r, 500)); return document.querySelector('.chip-cap').textContent !== 'Canto I'; }, 0);
ok('p. 12 (fora da faixa 1–10) deixa de mostrar Canto I', capFora === true, String(capFora));
await irParaPagina(5);

// 4. exportar
await barras();
await pag.click('.barra.base button:has-text("Notas")');
await pag.waitForSelector('dialog .nota');
const [dl] = await Promise.all([pag.waitForEvent('download'), pag.click('dialog .botao:has-text("Exportar livro")')]);
const md = `${SAIDA}/${dl.suggestedFilename()}`;
await dl.saveAs(md);
const txt = readFileSync(md, 'utf8');
ok('.md traz a faixa do capítulo', /## Canto I\n\n_p\. 1–10_/.test(txt), 'Canto I · p. 1–10');
ok('.md traz as 3 cores com a página', ['amarelo', 'verde', 'azul'].every((c) => new RegExp(`- \\*\\*p\\. 5\\*\\* · cor: ${c} · área x`).test(txt)), (txt.match(/cor: \w+/g) ?? []).join(', '));
ok('.md mantém a nota', /Nota da p\. 5 que não pode sumir\./.test(txt), 'nota presente');
await pag.keyboard.press('Escape');

// 5. marcar por seleção de texto (só quando o PDF tem camada de texto)
await irParaPagina(6);
const spans = await pag.evaluate(() => document.querySelectorAll('.pagina[data-p="6"] .textLayer span').length);
if (spans > 3) {
  await pag.evaluate(() => { const sp = document.querySelectorAll('.pagina[data-p="6"] .textLayer span')[3]; const rg = document.createRange(); rg.selectNodeContents(sp); const s = getSelection(); s.removeAllRanges(); s.addRange(rg); });
  await pag.waitForTimeout(250);
  await barras();
  const rot = await pag.textContent('.barra.base button:has-text("Marcar")');
  await pag.click('.barra.base button:has-text("Marcar")');
  await pag.waitForTimeout(500);
  const m6 = await marcasNaPagina(6);
  ok('marcar seleção de texto', /trecho/.test(rot) && m6.length >= 1, `${rot} -> ${m6.length} marca(s)`);
} else {
  console.log('INFO PDF sem camada de texto (escaneado): só o retângulo arrastado se aplica');
}

// 6. remover uma marca (toque sobre ela no modo marcar) e confirmar que a nota segue
await irParaPagina(5);
await barras();
await pag.click('.barra.base button:has-text("Marcar")');
const c2 = await pag.evaluate(() => { const r = document.querySelector('.pagina[data-p="5"]').getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; });
await pag.mouse.click(c2.l + c2.w * 0.3, c2.t + c2.h * (0.38 + 0.01));
await pag.waitForTimeout(400);
const m5b = await marcasNaPagina(5);
ok('tocar numa marca remove só ela', m5b.length === 2 && !m5b.some((m) => m.cor === 'verde'), m5b.map((m) => m.cor).join(','));
await pag.click('.barra.cores .pronto');
const notasN = await pag.evaluate(async () => { const bd = await new Promise((r) => { const q = indexedDB.open('estante'); q.onsuccess = () => r(q.result); }); return await new Promise((r) => { const q = bd.transaction('notas').objectStore('notas').count(); q.onsuccess = () => r(q.result); }); });
ok('nota continua guardada', notasN === 1, `${notasN} nota`);

// 7. layout
ok('390 px sem rolagem horizontal', await semRolagemH(), 'ok');
await barras();
const botoes = await pag.evaluate(() => [...document.querySelectorAll('.barra.base button')].map((b) => { const r = b.getBoundingClientRect(); return r.right <= window.innerWidth && r.left >= 0 && b.scrollWidth <= b.clientWidth + 1; }));
ok('barra inferior cabe a 390 px (5 botões)', botoes.length === 5 && botoes.every(Boolean), JSON.stringify(botoes));
await pag.setViewportSize({ width: 844, height: 390 });
await pag.waitForTimeout(900);
await pag.click('.barra.base button:has-text("Marcar")').catch(async () => { await pag.mouse.click(422, 195); await pag.click('.barra.base button:has-text("Marcar")'); });
await pag.waitForSelector('.leitor.marcando');
await pag.screenshot({ path: `${SAIDA}/4-paisagem-marcando.png` });
const barraOk = await pag.evaluate(() => { const r = document.querySelector('.barra.cores').getBoundingClientRect(); return r.bottom <= window.innerHeight + 1 && r.height < 140; });
ok('paisagem: barra de cores cabe', barraOk && (await semRolagemH()), 'ok');
ok('sem erros no console', erros.length === 0, erros.length ? erros.slice(0, 3).join(' | ') : 'nenhum');

await nav.close();
try { process.kill(-servidor.pid); } catch { /* já encerrou */ }
writeFileSync(`${SAIDA}/exportado.md`, readFileSync(md));
console.log(falhas === 0 ? '\nPROVA DE MARCAS E FAIXAS COMPLETA' : `\n${falhas} FALHA(S)`);
process.exit(falhas === 0 ? 0 : 1);
