// Prova com um PDF real (qualquer um que você tenha): importa, abre, confere que as páginas 1 e N
// renderizam com tinta (não em branco) e que a capa apareceu na estante.
// Uso: node scripts/prova-pdf-real.mjs /caminho/livro.pdf [paginaN]
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
import { chromium } from 'playwright';

const arquivo = process.argv[2];
const paginaN = Number(process.argv[3] ?? 100);
if (!arquivo) throw new Error('Informe o caminho do PDF.');
const SAIDA = 'prova-saida/real';
mkdirSync(SAIDA, { recursive: true });

// As provas constroem o site num diretório próprio (prova-saida/site): não tocam em docs/ (a pasta publicada).
const SITE = 'prova-saida/site';
execFileSync('node', ['scripts/copiar-pdfjs.mjs'], { stdio: 'ignore' });
execFileSync('npx', ['vite', 'build', '--outDir', SITE, '--emptyOutDir'], { stdio: 'ignore' });
const servidor = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', '4174', '--strictPort', '--bypass-lock', '--outDir', SITE], { stdio: 'ignore', detached: true });
const URL = 'http://127.0.0.1:4174/';
for (let i = 0; i < 50; i++) {
  try { if ((await fetch(URL)).ok) break; } catch { /* espera */ }
  await new Promise((r) => setTimeout(r, 200));
}

const nav = await chromium.launch();
const ctx = await nav.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const pag = await ctx.newPage();
const erros = [];
const recursos = [];
pag.on('pageerror', (e) => erros.push(String(e)));
pag.on('console', (m) => ['error', 'warning'].includes(m.type()) && erros.push(`${m.type()}: ${m.text()}`));
pag.on('response', (r) => { if (r.url().includes('/pdfjs/')) recursos.push(`${r.status()} ${r.url().replace(URL, '')}`); });

let falhas = 0;
const ok = (nome, passou, detalhe) => { if (!passou) falhas++; console.log(`${passou ? 'OK  ' : 'FALHA'} ${nome}: ${detalhe}`); };

const tinta = (seletor) => pag.evaluate((sel) => {
  const c = document.querySelector(sel);
  if (!c) return null;
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let escuros = 0, naoBrancos = 0;
  for (let i = 0; i < d.length; i += 4) {
    const luma = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    if (luma < 128) escuros++;
    if (luma < 245) naoBrancos++;
  }
  const n = d.length / 4;
  return { largura: c.width, altura: c.height, escurosPct: +(100 * escuros / n).toFixed(2), naoBrancosPct: +(100 * naoBrancos / n).toFixed(2) };
}, seletor);

await pag.goto(URL);
await pag.waitForSelector('#arquivo', { state: 'attached' });
const t0 = Date.now();
await pag.setInputFiles('#arquivo', arquivo);
await pag.waitForSelector('.leitor[data-pronto="1"]', { timeout: 180000 });
const ms = Date.now() - t0;
const mb = (statSync(arquivo).size / 1048576).toFixed(1);
const total = await pag.evaluate(() => Number(document.querySelector('.rotulo')?.textContent?.match(/\/(\d+)/)?.[1] ?? 0));
ok('importou e abriu', total > 0, `${total} páginas, ${mb} MB, leitor pronto em ${ms} ms`);

await pag.waitForSelector('.pagina[data-p="1"] canvas', { timeout: 60000 });
await pag.waitForTimeout(1500);
const t1 = await tinta('.pagina[data-p="1"] canvas');
ok('página 1 com tinta', !!t1 && t1.naoBrancosPct > 0.3, JSON.stringify(t1));
await pag.screenshot({ path: `${SAIDA}/pagina-1.png` });

await pag.evaluate((n) => {
  const r = document.querySelector('.rolagem');
  r.scrollTop = document.querySelector(`.pagina[data-p="${n}"]`).offsetTop;
}, paginaN);
await pag.waitForSelector(`.pagina[data-p="${paginaN}"] canvas`, { timeout: 60000 });
await pag.waitForTimeout(1500);
const tn = await tinta(`.pagina[data-p="${paginaN}"] canvas`);
ok(`página ${paginaN} com tinta`, !!tn && tn.naoBrancosPct > 0.3, JSON.stringify(tn));
await pag.screenshot({ path: `${SAIDA}/pagina-${paginaN}.png` });
const sel = await pag.evaluate((n) => document.querySelectorAll(`.pagina[data-p="${n}"] .textLayer span`).length, paginaN);
console.log(`INFO camada de texto na p. ${paginaN}: ${sel} trechos selecionáveis (0 = PDF escaneado sem texto)`);

await pag.waitForTimeout(800);
await pag.goto(URL + '#/');
await pag.waitForSelector('.catalogo .capa', { timeout: 15000 });
await pag.waitForTimeout(500);
const capa = await pag.evaluate(async () => {
  const img = document.querySelector('.catalogo img.capa');
  if (!img) return { tipo: 'sem imagem (cartão de iniciais)' };
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const x = c.getContext('2d'); x.drawImage(img, 0, 0);
  const d = x.getImageData(0, 0, c.width, c.height).data;
  let nb = 0;
  for (let i = 0; i < d.length; i += 4) if (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] < 245) nb++;
  return { tipo: 'imagem', largura: c.width, altura: c.height, naoBrancosPct: +(100 * nb / (d.length / 4)).toFixed(2) };
});
ok('capa criada na estante', capa.tipo === 'imagem' && capa.naoBrancosPct > 0.3, JSON.stringify(capa));
const adicionar = await pag.evaluate(() => !!document.querySelector('.catalogo .cartao.adicionar'));
ok('cartão "Adicionar PDF" na grade', adicionar, String(adicionar));
const h = await pag.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
ok('estante a 390 px sem rolagem horizontal', h, String(h));
await pag.screenshot({ path: `${SAIDA}/estante-390.png` });

const wasm = recursos.filter((r) => r.includes('wasm') || r.includes('icc') || r.includes('standard_fonts') || r.includes('cmaps'));
console.log(`INFO recursos do PDF.js pedidos: ${wasm.length ? wasm.slice(0, 6).join(' | ') : 'nenhum (o PDF não precisou)'}`);
const ruins = recursos.filter((r) => !r.startsWith('200') && !r.startsWith('304'));
ok('recursos do PDF.js sem 404', ruins.length === 0, ruins.length ? ruins.join(' | ') : 'ok');
const graves = erros.filter((e) => /JBig2|failed|Cannot|TypeError|Unable/i.test(e));
ok('sem erro do PDF.js no console', graves.length === 0, graves.length ? graves.slice(0, 3).join(' | ') : `nenhum (${erros.length} avisos no total)`);

await nav.close();
try { process.kill(-servidor.pid); } catch { /* já encerrou */ }
console.log(falhas === 0 ? '\nPROVA REAL COMPLETA' : `\n${falhas} FALHA(S)`);
process.exit(falhas === 0 ? 0 : 1);
