// Prova ponta a ponta de marcações coloridas e capítulos por faixa de páginas.
// Uso: node scripts/prova-marcas.mjs <livro.pdf> [pasta-de-saida]
// PDF escaneado (sem texto) também serve: a marcação é por retângulo arrastado.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const arquivo = process.argv[2];
const SAIDA = process.argv[3] ?? 'prova-saida/marcas';
if (!arquivo) throw new Error('Informe o caminho do PDF.');
mkdirSync(SAIDA, { recursive: true });

// As provas constroem o site num diretório próprio (prova-saida/site): não tocam em docs/ (a pasta publicada).
const SITE = 'prova-saida/site';
execFileSync('node', ['scripts/copiar-pdfjs.mjs'], { stdio: 'ignore' });
execFileSync('npx', ['vite', 'build', '--outDir', SITE, '--emptyOutDir'], { stdio: 'ignore' });
const servidor = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', '4175', '--strictPort', '--bypass-lock', '--outDir', SITE], { stdio: 'ignore', detached: true });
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
const marcasNaPagina = (n) => pag.evaluate((p) => [...document.querySelectorAll(`.pagina[data-p="${p}"] .marcas .marca`)].map((e) => ({ id: e.dataset.id, cor: e.dataset.cor, fundo: getComputedStyle(e.querySelector('.fundo')).backgroundColor, ponto: !!e.querySelector('.ponto'), l: e.style.left, t: e.style.top, w: e.style.width, h: e.style.height })), n);
const bancoMarcas = () => pag.evaluate(async () => { const bd = await new Promise((r) => { const q = indexedDB.open('estante'); q.onsuccess = () => r(q.result); }); return await new Promise((r) => { const q = bd.transaction('marcas').objectStore('marcas').getAll(); q.onsuccess = () => r(q.result); }); });
// centro da marca (na tela) pela cor
const centroDaMarca = (cor) => pag.evaluate((c) => { const r = document.querySelector(`.pagina[data-p="5"] .marca[data-cor="${c}"]`).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, cor);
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
const cores = [['amarelo', 0.18, 'abismo'], ['verde', 0.38, ''], ['azul', 0.58, 'para remover']];
for (const [cor, fy, nota] of cores) {
  await pag.click(`.cor[data-cor="${cor}"]`);
  const y = caixa.t + caixa.h * fy;
  await pag.mouse.move(caixa.l + caixa.w * 0.12, y);
  await pag.mouse.down();
  await pag.mouse.move(caixa.l + caixa.w * 0.5, y + caixa.h * 0.02, { steps: 6 });
  await pag.mouse.move(caixa.l + caixa.w * 0.85, y + caixa.h * 0.05, { steps: 6 });
  await pag.mouse.up();
  await pag.waitForSelector('dialog textarea');
  if (cor === 'amarelo') {
    const antes = (await marcasNaPagina(5)).length;
    ok('fim do arrasto abre a folha (marca só nasce ao salvar)', antes === 0 && /Nova marcação/.test(await pag.textContent('dialog h2')), `marcas antes de salvar: ${antes}`);
    await pag.fill('dialog textarea', nota);
    await pag.screenshot({ path: `${SAIDA}/1b-folha-nova-390.png` });
  } else if (nota) {
    await pag.fill('dialog textarea', nota);
  }
  await pag.click('dialog .botao:not(.sec)');
  await pag.waitForSelector('dialog', { state: 'detached' });
  await pag.waitForTimeout(150);
}
const m5 = await marcasNaPagina(5);
ok('3 marcações na p. 5, cores diferentes', m5.length === 3 && new Set(m5.map((m) => m.cor)).size === 3, JSON.stringify(m5.map((m) => `${m.cor} ${m.fundo}`)));
ok('salvar sem nota é válido (verde)', m5.find((m) => m.cor === 'verde')?.ponto === false, 'verde sem nota, criada');
ok('indicador (ponto) só nas marcas com nota', m5.filter((m) => m.ponto).map((m) => m.cor).sort().join() === 'amarelo,azul', m5.map((m) => `${m.cor}:${m.ponto ? 'ponto' : '-'}`).join(' '));
ok('retângulo guardado em % da página', m5.every((m) => /%$/.test(m.l) && /%$/.test(m.w)), m5.map((m) => `${m.l},${m.t},${m.w},${m.h}`).join(' | '));
await pag.screenshot({ path: `${SAIDA}/1-marcando-390.png` });

// cancelar a folha nova não cria marca
{
  const y = caixa.t + caixa.h * 0.8;
  await pag.mouse.move(caixa.l + caixa.w * 0.2, y);
  await pag.mouse.down();
  await pag.mouse.move(caixa.l + caixa.w * 0.7, y + caixa.h * 0.03, { steps: 5 });
  await pag.mouse.up();
  await pag.waitForSelector('dialog textarea');
  await pag.click('dialog .botao.sec');
  await pag.waitForSelector('dialog', { state: 'detached' });
  const ap = await pag.evaluate(() => document.querySelectorAll('.pagina[data-p="5"] .marca.previa').length);
  ok('cancelar a folha nova não cria marca e tira o retângulo da tela', (await marcasNaPagina(5)).length === 3 && ap === 0, `marcas=${(await marcasNaPagina(5)).length}, prévias=${ap}`);
}
// toque numa área vazia (sem marca)
await pag.mouse.click(caixa.l + caixa.w * 0.5, caixa.t + caixa.h * 0.9);
await pag.waitForTimeout(200);
ok('toque fora de marca (modo marcar) não cria nem apaga', (await marcasNaPagina(5)).length === 3 && (await pag.$$('dialog')).length === 0, 'continua 3, sem folha');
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
ok('marcas e indicador de nota visíveis ao reabrir', depois.length === 3 && depois.map((m) => m.cor).sort().join() === 'amarelo,azul,verde' && depois.filter((m) => m.ponto).map((m) => m.cor).sort().join() === 'amarelo,azul', depois.map((m) => `${m.cor}:${m.ponto ? 'ponto' : '-'}`).join(' '));
const chip = await pag.evaluate(() => ({ chip: document.querySelector('.chip-cap')?.textContent, vis: getComputedStyle(document.querySelector('.chip-cap')).opacity, topo: document.querySelector('.capatual')?.textContent }));
ok('tela de leitura mostra o capítulo atual (p. 5 ∈ 1–10)', chip.chip === 'Canto I' && chip.topo === 'Canto I' && chip.vis === '1', JSON.stringify(chip));
await pag.screenshot({ path: `${SAIDA}/3-reaberto-390.png` });
const capFora = await pag.evaluate(async (n) => { document.querySelector('.rolagem').scrollTop = document.querySelector('.pagina[data-p="12"]').offsetTop; await new Promise((r) => setTimeout(r, 500)); return document.querySelector('.chip-cap').textContent !== 'Canto I'; }, 0);
ok('p. 12 (fora da faixa 1–10) deixa de mostrar Canto I', capFora === true, String(capFora));
await irParaPagina(5);

// 4. tocar na marca abre a folha (não apaga); trocar a cor; salvar
await irParaPagina(5);
await pag.waitForTimeout(300);
const c0 = await centroDaMarca('amarelo');
await pag.mouse.click(c0.x, c0.y);
await pag.waitForSelector('dialog textarea');
const folha = await pag.evaluate(() => ({ titulo: document.querySelector('dialog h2').textContent, nota: document.querySelector('dialog textarea').value, cor: document.querySelector('dialog .cor[aria-pressed="true"]')?.dataset.cor, botoes: [...document.querySelectorAll('dialog .botao')].map((b) => b.textContent) }));
ok('tocar na marca abre a folha com página, cor, nota e botões', /p\. 5/.test(folha.titulo) && folha.nota === 'abismo' && folha.cor === 'amarelo' && folha.botoes.includes('Salvar') && folha.botoes.includes('Remover marcação'), JSON.stringify(folha));
ok('tocar na marca não apagou nada', (await marcasNaPagina(5)).length === 3, 'continua 3');
await pag.screenshot({ path: `${SAIDA}/5-folha-da-marca-390.png` });
await pag.click('dialog .cor[data-cor="rosa"]');
await pag.click('dialog .botao:has-text("Salvar")');
await pag.waitForSelector('dialog', { state: 'detached' });
await pag.waitForTimeout(200);
const apos = await marcasNaPagina(5);
const rosa = apos.find((m) => m.cor === 'rosa');
ok('trocar a cor mantém marca, posição e nota', apos.length === 3 && !!rosa && rosa.ponto && rosa.t === m5.find((m) => m.cor === 'amarelo').t && !apos.some((m) => m.cor === 'amarelo'), apos.map((m) => `${m.cor}:${m.ponto ? 'ponto' : '-'}`).join(' '));

// toque fora de qualquer marca não apaga nada
await pag.mouse.click(caixa.l + caixa.w * 0.5, caixa.t + caixa.h * 0.9);
await pag.waitForTimeout(300);
ok('toque fora da marca não apaga nada e não abre folha', (await marcasNaPagina(5)).length === 3 && (await pag.$$('dialog')).length === 0, 'continua 3');

// 5. exportar: nota na cor nova
await barras();
await pag.click('.barra.base button:has-text("Notas")');
await pag.waitForSelector('dialog .nota');
const [dl] = await Promise.all([pag.waitForEvent('download'), pag.click('dialog .botao:has-text("Exportar livro")')]);
const md = `${SAIDA}/${dl.suggestedFilename()}`;
await dl.saveAs(md);
const txt = readFileSync(md, 'utf8');
ok('.md traz a faixa do capítulo', /## Canto I\n\n_p\. 1–10_/.test(txt), 'Canto I · p. 1–10');
ok('.md traz a cor nova com a nota logo abaixo', /- \*\*p\. 5\*\* · cor: rosa · área x [^\n]+\n  > abismo\n/.test(txt) && !/cor: amarelo/.test(txt), (txt.match(/cor: \w+/g) ?? []).join(', '));
ok('.md: marca sem nota só com cor e área', /cor: verde · área x [^\n]+\n(?!  >)/.test(txt), 'verde sem sub-linha');
ok('.md mantém a nota de página', /Nota da p\. 5 que não pode sumir\./.test(txt), 'nota presente');
await pag.keyboard.press('Escape');

// 6. remover só pelo botão, em dois toques; a nota vai embora com a marca
await irParaPagina(5);
await pag.waitForTimeout(300);
const c1 = await centroDaMarca('azul');
await pag.mouse.click(c1.x, c1.y);
await pag.waitForSelector('dialog textarea');
ok('folha da marca azul traz a nota dela', (await pag.inputValue('dialog textarea')) === 'para remover', 'para remover');
await pag.click('dialog .botao:has-text("Remover marcação")');
const armado = await pag.evaluate(() => ({ txt: document.querySelector('dialog .perigo-bt').textContent, aberta: !!document.querySelector('dialog') }));
ok('primeiro toque só arma (nada é removido)', armado.aberta && /Toque de novo/.test(armado.txt) && (await marcasNaPagina(5)).length === 3, armado.txt);
await pag.screenshot({ path: `${SAIDA}/6-remover-armado-390.png` });
await pag.click('dialog .perigo-bt');
await pag.waitForSelector('dialog', { state: 'detached' });
await pag.waitForTimeout(250);
const m5b = await marcasNaPagina(5);
const bd = await bancoMarcas();
ok('segundo toque remove só essa marca', m5b.length === 2 && !m5b.some((m) => m.cor === 'azul'), m5b.map((m) => m.cor).join(','));
ok('a nota da marca removida foi embora do banco; a outra ficou', bd.length === 2 && !JSON.stringify(bd).includes('para remover') && JSON.stringify(bd).includes('abismo'), `${bd.length} marcas no banco`);
await barras();
await pag.click('.barra.base button:has-text("Notas")');
await pag.waitForSelector('dialog .nota');
const [dl2] = await Promise.all([pag.waitForEvent('download'), pag.click('dialog .botao:has-text("Exportar livro")')]);
await dl2.saveAs(`${SAIDA}/exportado-depois.md`);
const txt2 = readFileSync(`${SAIDA}/exportado-depois.md`, 'utf8');
ok('.md depois de remover: sem a marca azul nem a nota dela', !/cor: azul/.test(txt2) && !/para remover/.test(txt2) && /> abismo/.test(txt2), 'ok');
await pag.keyboard.press('Escape');
const notasN = await pag.evaluate(async () => { const bd = await new Promise((r) => { const q = indexedDB.open('estante'); q.onsuccess = () => r(q.result); }); return await new Promise((r) => { const q = bd.transaction('notas').objectStore('notas').count(); q.onsuccess = () => r(q.result); }); });
ok('nota de página continua guardada', notasN === 1, `${notasN} nota`);

// 7. marcar por seleção de texto (só quando o PDF tem camada de texto)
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
