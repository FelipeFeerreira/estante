import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { abrirBanco, Repositorio } from '../src/store/db';
import { atualizarPadroes, baixarPdfPublico, chaveConfigPublico, ErroPublico, fontesDe, garantirLivrosPublicos, idLocalPublico, lerMetaGuardada, lerMetaRemota, PADRAO_EMBUTIDO, validarMetaPublica, type MetaPublica } from '../src/publico';
import { MotorGitHub, type ConfigGitHub } from '../src/sync/github';

const PDF = new Uint8Array(5000).map((_, i) => (i * 7 + 3) & 255);
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const meta: MetaPublica = { ...PADRAO_EMBUTIDO, bytes: PDF.length, sha256: sha(PDF), paginas: 3 };
let n = 0;
const novoRepo = async (nome = 'pc') => new Repositorio(await abrirBanco(`pub-${n++}`, nome), { dispositivo: nome });

/** fetch falso por endereço: cada fonte pode responder, falhar na rede ou devolver outro conteúdo. */
function fetchFalso(regras: Record<string, 'ok' | 'rede' | 'divergente' | '404'>, corpoMeta: unknown = meta) {
  const chamadas: string[] = [];
  const f = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const url = String(entrada);
    chamadas.push(url);
    const chave = url.includes('jsdelivr') ? 'cdn' : url.includes('api.github.com') ? 'api' : 'raw';
    const regra = regras[chave] ?? 'ok';
    if (regra === 'rede') throw new TypeError('Failed to fetch');
    if (regra === '404') return new Response('nope', { status: 404 });
    if (chave === 'api') expect(new Headers(init?.headers).get('accept')).toBe('application/vnd.github.raw');
    if (url.endsWith('.meta.json')) return new Response(JSON.stringify(corpoMeta), { status: 200 });
    const bytes = regra === 'divergente' ? PDF.map((v) => v ^ 1) : PDF;
    return new Response(bytes as BodyInit, { status: 200, headers: { 'content-length': String(bytes.length) } });
  }) as typeof fetch;
  return { f, chamadas };
}

describe('livro padrão de domínio público', () => {
  it('fontes na ordem jsDelivr → API do GitHub (bruto) → raw.githubusercontent, sem token', () => {
    const f = fontesDe('divina-comedia.pdf');
    expect(f.map((x) => new URL(x.url).host)).toEqual(['cdn.jsdelivr.net', 'api.github.com', 'raw.githubusercontent.com']);
    expect(f[1]?.accept).toBe('application/vnd.github.raw');
    expect(f.every((x) => !/token|Bearer/i.test(JSON.stringify(x)))).toBe(true);
  });

  it('baixa pela CDN, com progresso, e confere o sha256', async () => {
    const { f, chamadas } = fetchFalso({});
    const passos: number[] = [];
    const buf = await baixarPdfPublico(meta, (l, t) => passos.push(l / t), f);
    expect(new Uint8Array(buf)).toEqual(PDF);
    expect(passos.at(-1)).toBe(1);
    expect(chamadas).toHaveLength(1);
  });

  it('CDN bloqueada: cai para a API do GitHub; API também: cai para raw', async () => {
    let r = fetchFalso({ cdn: 'rede' });
    expect(new Uint8Array(await baixarPdfPublico(meta, undefined, r.f))).toEqual(PDF);
    expect(r.chamadas.map((u) => new URL(u).host)).toEqual(['cdn.jsdelivr.net', 'api.github.com']);
    r = fetchFalso({ cdn: '404', api: 'rede' });
    expect(new Uint8Array(await baixarPdfPublico(meta, undefined, r.f))).toEqual(PDF);
    expect(r.chamadas.map((u) => new URL(u).host)).toEqual(['cdn.jsdelivr.net', 'api.github.com', 'raw.githubusercontent.com']);
  });

  it('conteúdo divergente da CDN (cache velho) é recusado e a próxima fonte é usada', async () => {
    const r = fetchFalso({ cdn: 'divergente' });
    expect(new Uint8Array(await baixarPdfPublico(meta, undefined, r.f))).toEqual(PDF);
    expect(r.chamadas).toHaveLength(2);
  });

  it('tudo divergente: erro "divergente" claro; sem rede: erro "rede" com o aviso de internet só uma vez', async () => {
    const e1 = await baixarPdfPublico(meta, undefined, fetchFalso({ cdn: 'divergente', api: 'divergente', raw: 'divergente' }).f).catch((e) => e);
    expect(e1).toBeInstanceOf(ErroPublico);
    expect(e1.tipo).toBe('divergente');
    expect(e1.message).toMatch(/sha256 diferente.*recusado/);
    const e2 = await baixarPdfPublico(meta, undefined, fetchFalso({ cdn: 'rede', api: 'rede', raw: 'rede' }).f).catch((e) => e);
    expect(e2.tipo).toBe('rede');
    expect(e2.message).toMatch(/internet só uma vez/);
  });

  it('meta remota é validada; meta quebrada ou de outro id é ignorada', async () => {
    expect(validarMetaPublica({ ...meta, sha256: 'xyz' })).toBeNull();
    expect(validarMetaPublica({ ...meta, id: '../x' })).toBeNull();
    expect((await lerMetaRemota('divina-comedia', fetchFalso({}).f))?.paginas).toBe(3);
    expect(await lerMetaRemota('divina-comedia', fetchFalso({}, { ...meta, id: 'outro' }).f)).toBeNull();
    expect(await lerMetaRemota('divina-comedia', fetchFalso({ cdn: 'rede', api: 'rede', raw: 'rede' }).f)).toBeNull();
  });

  it('sempre na estante: criado sem rede, uma vez só, com a meta guardada', async () => {
    const repo = await novoRepo();
    await garantirLivrosPublicos(repo);
    await garantirLivrosPublicos(repo);
    const livros = await repo.livros();
    expect(livros.map((l) => l.id)).toEqual([idLocalPublico('divina-comedia')]);
    expect(livros[0]).toMatchObject({ titulo: 'A Divina Comédia', autor: 'Dante Alighieri', paginas: 788 });
    expect(lerMetaGuardada(await repo.lerConfigValor(chaveConfigPublico(livros[0]!.id)))?.sha256).toBe(PADRAO_EMBUTIDO.sha256);
  });

  it('o meta.json do repositório pode ser modificado: atualiza título/páginas/sha; PDF já baixado não é trocado', async () => {
    const repo = await novoRepo();
    await garantirLivrosPublicos(repo);
    const id = idLocalPublico('divina-comedia');
    const nova = { ...meta, titulo: 'A Divina Comédia (revisada)', paginas: 790 };
    expect(await atualizarPadroes(repo, fetchFalso({}, nova).f)).toBe(true);
    expect(await repo.livro(id)).toMatchObject({ titulo: 'A Divina Comédia (revisada)', paginas: 790 });
    expect(lerMetaGuardada(await repo.lerConfigValor(chaveConfigPublico(id)))?.sha256).toBe(meta.sha256);
    expect(await atualizarPadroes(repo, fetchFalso({}, nova).f)).toBe(false); // nada mudou
    await repo.anexarArquivo(id, PDF.buffer.slice(0) as ArrayBuffer);
    expect(await atualizarPadroes(repo, fetchFalso({}, { ...nova, titulo: 'Outro' }).f)).toBe(false); // já baixado: mantém
    expect((await repo.livro(id))?.titulo).toBe('A Divina Comédia (revisada)');
    expect(await atualizarPadroes(await novoRepo('x'), fetchFalso({ cdn: 'rede', api: 'rede', raw: 'rede' }).f)).toBe(false); // sem rede: não quebra
  });
});

describe('livro público e repositório privado', () => {
  const TOKEN = 'github_pat_TESTE_publico_0123456789';
  it('o livro público não é enviado ao repositório privado e o mesmo sha256 na pasta privada não duplica o cartão', async () => {
    const puts: string[] = [];
    const arquivos = new Map<string, Uint8Array>();
    arquivos.set('livros/divina-comedia/livro.pdf', PDF);
    arquivos.set('livros/divina-comedia/meta.json', new TextEncoder().encode(JSON.stringify({ ...meta, padrao: true })));
    const gh = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(entrada));
      const j = (s: number, c: unknown) => new Response(JSON.stringify(c), { status: s });
      if (url.pathname === '/user') return j(200, { login: 'dona' });
      if (url.pathname === '/repos/dona/estante-biblioteca') return j(200, { private: true, permissions: { push: true } });
      const m = url.pathname.match(/contents\/(.+)$/);
      const path = decodeURIComponent(m![1]!);
      if ((init?.method ?? 'GET') === 'PUT') { puts.push(path); return j(201, { content: { sha: 's' + puts.length } }); }
      const a = arquivos.get(path);
      if (a) return j(200, { type: 'file', sha: 'x', encoding: 'base64', content: Buffer.from(a).toString('base64') });
      const nomes = new Set([...arquivos.keys()].filter((k) => k.startsWith(path + '/')).map((k) => k.slice(path.length + 1).split('/')[0]));
      return nomes.size ? j(200, [...nomes].map((name) => ({ name, type: 'dir' }))) : j(404, {});
    }) as typeof fetch;
    const repo = await novoRepo();
    await garantirLivrosPublicos(repo);
    await repo.gravarConfigValor(chaveConfigPublico(idLocalPublico('divina-comedia')), JSON.stringify(meta)); // meta do teste
    await repo.anexarArquivo(idLocalPublico('divina-comedia'), PDF.buffer.slice(0) as ArrayBuffer); // já baixado
    const cfg: ConfigGitHub = { tipo: 'github', token: TOKEN, repo: 'dona/estante-biblioteca', perfil: 'principal' };
    await repo.reiniciarSincronizacao();
    await new MotorGitHub(repo, cfg, gh).sincronizar();
    expect(puts.filter((p) => p.startsWith('livros/publico-'))).toEqual([]); // nenhum PDF público foi para o privado
    expect((await repo.livros()).map((l) => l.id)).toEqual(['publico-divina-comedia']); // pasta privada de mesmo sha256 não virou 2º cartão
    expect((await repo.configComPrefixo('catalogo:')).get('divina-comedia')).toBe('padrao');
  });

  it('pasta privada com OUTRO arquivo e mesmo nome de pasta vira um livro à parte (sem colidir com o público)', async () => {
    const arquivos = new Map<string, Uint8Array>();
    arquivos.set('livros/divina-comedia/meta.json', new TextEncoder().encode(JSON.stringify({ ...meta, sha256: 'a'.repeat(64), titulo: 'A Divina Comédia (edição particular)', paginas: 220, bytes: 10 })));
    const gh = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(entrada));
      const j = (s: number, c: unknown) => new Response(JSON.stringify(c), { status: s });
      if (url.pathname === '/user') return j(200, { login: 'dona' });
      if (url.pathname === '/repos/dona/estante-biblioteca') return j(200, { private: true, permissions: { push: true } });
      const path = decodeURIComponent(url.pathname.match(/contents\/(.+)$/)![1]!);
      if ((init?.method ?? 'GET') === 'PUT') return j(201, { content: { sha: 'novo' } });
      const a = arquivos.get(path);
      if (a) return j(200, { type: 'file', sha: 'x', encoding: 'base64', content: Buffer.from(a).toString('base64') });
      return path === 'livros' ? j(200, [{ name: 'divina-comedia', type: 'dir' }]) : j(404, {});
    }) as typeof fetch;
    const repo = await novoRepo();
    await garantirLivrosPublicos(repo);
    await repo.reiniciarSincronizacao();
    await new MotorGitHub(repo, { tipo: 'github', token: TOKEN, repo: 'dona/estante-biblioteca', perfil: 'principal' }, gh).sincronizar();
    expect((await repo.livros()).map((l) => l.id).sort()).toEqual(['divina-comedia', 'publico-divina-comedia']);
  });
});
