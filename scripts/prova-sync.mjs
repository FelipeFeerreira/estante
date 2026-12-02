// Prova ponta a ponta da sincronização: dois "aparelhos" (dois perfis Playwright isolados)
// trocando progresso por um Postgres DESCARTÁVEL em Docker (projeto estante-prova, porta 8788,
// credenciais aleatórias, destruído no fim). Não toca no servidor real nem em docs/.
// Uso: node scripts/prova-sync.mjs [pasta-de-saida]
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, statSync } from 'node:fs';
import { chromium } from 'playwright';

const SAIDA = process.argv[2] ?? 'prova-saida/sync';
mkdirSync(SAIDA, { recursive: true });
const PDF = `${SAIDA}/livro-sintetico.pdf`;
execFileSync('node', ['scripts/gerar-pdf-teste.mjs', PDF, '320'], { stdio: 'ignore' });

const segredo = randomBytes(24).toString('hex');
const senhaPg = randomBytes(16).toString('hex');
const PORTA_API = 8788;
const PORTA_SITE = 4176;
const SITE_URL = `http://127.0.0.1:${PORTA_SITE}/`;
const API = `http://127.0.0.1:${PORTA_API}`;
const env = { ...process.env, POSTGRES_PASSWORD: senhaPg, ESTANTE_TOKEN: segredo, ESTANTE_BIND: '127.0.0.1', ESTANTE_PORTA: String(PORTA_API), ORIGENS: SITE_URL.replace(/\/$/, '') };
const compose = (...args) => execFileSync('docker', ['compose', '-p', 'estante-prova', '-f', 'servidor/docker-compose.yml', ...args], { env, stdio: 'pipe' }).toString();
const psql = (sql) => execFileSync('docker', ['compose', '-p', 'estante-prova', '-f', 'servidor/docker-compose.yml', 'exec', '-T', 'db', 'psql', '-U', 'estante', '-d', 'estante', '-At', '-c', sql], { env, stdio: 'pipe' }).toString().trim();

let falhas = 0;
const ok = (nome, passou, detalhe) => { if (!passou) falhas++; console.log(`${passou ? 'OK  ' : 'FALHA'} ${nome}: ${detalhe}`); };
let servidorSite;
let nav;

async function limpar() {
  try { await nav?.close(); } catch { /* já fechado */ }
  try { if (servidorSite?.pid) process.kill(-servidorSite.pid); } catch { /* já parou */ }
  try { compose('down', '-v', '--remove-orphans'); } catch { /* nada a remover */ }
}

try {
  // 1. site de prova + servidor descartável
  execFileSync('node', ['scripts/copiar-pdfjs.mjs'], { stdio: 'ignore' });
  execFileSync('npx', ['vite', 'build', '--outDir', 'prova-saida/site', '--emptyOutDir'], { stdio: 'ignore' });
  servidorSite = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PORTA_SITE), '--strictPort', '--bypass-lock', '--outDir', 'prova-saida/site'], { stdio: 'ignore', detached: true });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(SITE_URL)).ok) break; } catch { /* espera */ } await new Promise((r) => setTimeout(r, 200)); }

  compose('up', '-d', '--build', '--wait');
  const publicado = execFileSync('docker', ['compose', '-p', 'estante-prova', '-f', 'servidor/docker-compose.yml', 'ps', '--format', '{{.Service}} {{.Publishers}}'], { env }).toString();
  ok('Postgres sem porta no computador', /db\s*(\[\])?\s*$/m.test(publicado) || !/db .*:5432->/.test(publicado), publicado.split('\n').find((l) => l.startsWith('db')) ?? '');
  const semToken = await fetch(`${API}/sync`, { method: 'POST', body: '{}' });
  ok('API recusa pedido sem token', semToken.status === 401, `HTTP ${semToken.status}`);
  const tokenErrado = await fetch(`${API}/sync`, { method: 'POST', headers: { authorization: 'Bearer errado-errado-errado-errado-errado' }, body: '{}' });
  ok('API recusa token errado', tokenErrado.status === 401, `HTTP ${tokenErrado.status}`);

  // 2. dois aparelhos
  nav = await chromium.launch();
  const cfg = JSON.stringify({ url: API, token: segredo });
  const novoAparelho = async (opcoes) => {
    const ctx = await nav.newContext(opcoes);
    await ctx.addInitScript((c) => { if (!localStorage.getItem('estante-sync')) localStorage.setItem('estante-sync', c); }, cfg);
    const pag = await ctx.newPage();
    pag.on('dialog', (d) => d.accept());
    pag.on('pageerror', (e) => console.log('erro de página:', String(e)));
    return { ctx, pag };
  };
  const A = await novoAparelho({ viewport: { width: 1280, height: 800 } });
  const B = await novoAparelho({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });

  const irParaPagina = async (pag, n) => {
    await pag.evaluate((p) => { document.querySelector('.rolagem').scrollTop = document.querySelector(`.pagina[data-p="${p}"]`).offsetTop; }, n);
    await pag.waitForSelector(`.pagina[data-p="${n}"] canvas`, { timeout: 60000 });
    await pag.waitForTimeout(1800); // posição é gravada com atraso
  };
  const rotulo = (pag) => pag.textContent('.rotulo');
  const posNoServidor = () => { const l = psql("select campos->'pos'->'valor'->>'pagina' from registros where tipo='posicao'"); return l ? Number(l.split('\n')[0]) : null; };
  const esperar = async (fn, ms = 30000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return Date.now() - t0; await new Promise((r) => setTimeout(r, 100)); } return -1; };

  // A (PC): importa o PDF e lê até a p. 150
  await A.pag.goto(SITE_URL);
  await A.pag.waitForSelector('#arquivo', { state: 'attached' });
  await A.pag.setInputFiles('#arquivo', PDF);
  await A.pag.waitForSelector('.leitor[data-pronto="1"]', { timeout: 180000 });
  await irParaPagina(A.pag, 150);
  ok('A lê na p. 150', /p\. 150\//.test(await rotulo(A.pag)), await rotulo(A.pag));
  const tA1 = await esperar(() => posNoServidor() === 150, 20000);
  ok('posição de A chegou ao Postgres', tA1 >= 0, tA1 >= 0 ? `${tA1} ms (inclui o atraso de envio de 4 s)` : 'não chegou');
  ok('Postgres guarda o livro mas não o PDF', psql("select count(*) from registros where tipo='livro'") === '1' && Number(psql("select pg_total_relation_size('registros')")) < 200_000, `tabela de registros: ${psql("select pg_size_pretty(pg_total_relation_size('registros'))")} (o PDF tem ${Math.round(statSync(PDF).size / 1024)} kB)`);

  // B (celular): abre a estante, vê o livro sem PDF
  await B.pag.goto(SITE_URL);
  const tB1 = await esperar(() => B.pag.evaluate(() => !!document.querySelector('.etiqueta-pdf')), 30000);
  ok('B recebe o livro e marca "PDF só em outro aparelho"', tB1 >= 0, `${tB1} ms após abrir`);
  const detalheB = await B.pag.textContent('.catalogo');
  ok('B mostra a posição de A na estante', /p\. 150 de 320/.test(detalheB), detalheB.replace(/\s+/g, ' ').slice(0, 120));
  await B.pag.screenshot({ path: `${SAIDA}/1-celular-estante-sem-pdf-390.png` });

  // B anexa o mesmo PDF e abre na posição de A
  await B.pag.click('.catalogo a[href^="#/livro/"]');
  await B.pag.waitForSelector('#anexo', { state: 'attached' });
  await B.pag.screenshot({ path: `${SAIDA}/2-celular-anexar-390.png` });
  await B.pag.setInputFiles('#anexo', PDF);
  await B.pag.waitForSelector('.leitor[data-pronto="1"]', { timeout: 120000 });
  await B.pag.waitForTimeout(1500);
  ok('B abre o livro na p. 150 depois de anexar o PDF', /p\. 150\//.test(await rotulo(B.pag)), await rotulo(B.pag));
  await B.pag.screenshot({ path: `${SAIDA}/3-celular-leitor-p150-390.png` });

  // PDF errado é recusado (outro número de páginas)
  // (verificado nos testes unitários do cliente; aqui só o fluxo feliz)

  // B avança para a p. 200; A recebe
  await irParaPagina(B.pag, 200);
  const tB2 = await esperar(() => posNoServidor() === 200, 20000);
  ok('posição de B (p. 200) chegou ao Postgres', tB2 >= 0, `${tB2} ms`);
  // B escreve uma nota na p. 200
  const barras = async (pag, x, y) => {
    if (!(await pag.evaluate(() => document.querySelector('.leitor')?.classList.contains('barras')))) { await pag.mouse.click(x, y); await pag.waitForTimeout(300); }
  };
  await barras(B.pag, 195, 420);
  await B.pag.click('.barra.base button:has-text("Nota")');
  await B.pag.waitForSelector('dialog textarea');
  await B.pag.fill('dialog textarea', 'nota escrita no celular');
  await B.pag.click('dialog .botao:not(.sec)');
  const tNota = await esperar(() => psql("select count(*) from registros where tipo='nota'") === '1', 20000);
  ok('nota de B chegou ao Postgres', tNota >= 0, `${tNota} ms`);
  await A.pag.evaluate(() => { location.hash = '#/'; });
  await A.pag.reload();
  const tA2 = await esperar(() => A.pag.evaluate(() => /p\. 200 de 320/.test(document.querySelector('.catalogo')?.textContent ?? '')), 30000);
  ok('A recebe a p. 200 vinda de B', tA2 >= 0, `${tA2} ms após reabrir`);
  await A.pag.screenshot({ path: `${SAIDA}/4-pc-estante-p200.png` });

  // A abre o livro e vê a nota de B
  await A.pag.click('.catalogo a[href^="#/livro/"]');
  await A.pag.waitForSelector('.leitor[data-pronto="1"]', { timeout: 120000 });
  await barras(A.pag, 640, 400);
  await A.pag.click('.barra.base button:has-text("Notas")');
  await A.pag.waitForSelector('dialog .nota');
  const notaEmA = await A.pag.textContent('dialog');
  ok('A mostra a nota escrita em B', /nota escrita no celular/.test(notaEmA), 'texto presente na folha de notas');
  await A.pag.screenshot({ path: `${SAIDA}/4b-pc-nota-de-b.png` });
  await A.pag.keyboard.press('Escape');
  await A.pag.evaluate(() => { location.hash = '#/'; });

  // divergência offline: ambos sem rede, A vai à p. 10, depois B à p. 20; volta a rede
  await A.pag.click('.catalogo a[href^="#/livro/"]');
  await A.pag.waitForSelector('.leitor[data-pronto="1"]', { timeout: 120000 });
  await A.ctx.setOffline(true);
  await B.ctx.setOffline(true);
  await irParaPagina(A.pag, 10);
  await A.pag.waitForTimeout(1200);
  await irParaPagina(B.pag, 20);
  ok('offline: cada um mantém a própria posição', /p\. 10\//.test(await rotulo(A.pag)) && /p\. 20\//.test(await rotulo(B.pag)), `A ${await rotulo(A.pag)} · B ${await rotulo(B.pag)}`);
  await A.ctx.setOffline(false);
  await B.ctx.setOffline(false);
  const tConv = await esperar(() => posNoServidor() === 20, 45000);
  ok('divergência resolvida: vale a escrita mais recente (B, p. 20)', tConv >= 0, `${tConv} ms; servidor: p. ${posNoServidor()}`);
  await A.pag.evaluate(() => { location.hash = '#/'; });
  await A.pag.reload();
  const tA3 = await esperar(() => A.pag.evaluate(() => /p\. 20 de 320/.test(document.querySelector('.catalogo')?.textContent ?? '')), 30000);
  ok('A converge para p. 20', tA3 >= 0, `${tA3} ms`);

  // painel de sincronização no celular (390 px)
  await B.pag.evaluate(() => { location.hash = '#/'; });
  await B.pag.waitForSelector('#sync-abrir');
  await B.pag.click('#sync-abrir');
  await B.pag.waitForSelector('dialog.folha');
  const texto = await B.pag.textContent('dialog.folha');
  ok('folha de sincronização avisa que o PDF não sincroniza', /arquivo PDF não é sincronizado/.test(texto), 'texto presente');
  ok('token não aparece em texto da página', !texto.includes(segredo), 'campo é password');
  await B.pag.screenshot({ path: `${SAIDA}/5-celular-folha-sync-390.png` });

  ok('Postgres: registros guardados', Number(psql('select count(*) from registros')) >= 2, `${psql('select count(*) from registros')} registros, seq até ${psql("select coalesce(max(seq),0) from registros")}`);
} catch (e) {
  falhas++;
  console.log('FALHA inesperada:', e instanceof Error ? e.message : e);
} finally {
  await limpar();
}
console.log(falhas === 0 ? '\nTUDO OK' : `\n${falhas} FALHA(S)`);
process.exit(falhas === 0 ? 0 : 1);
