import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { criarMarca } from '../src/core/marcas';
import { criarNota } from '../src/core/notas';
import { criarPosicao } from '../src/core/posicao';
import type { Livro } from '../src/core/tipos';
import { abrirBanco, Repositorio } from '../src/store/db';
import { ErroSync } from '../src/sync/cliente';
import { lerConfig } from '../src/sync/config';
import { ClienteGitHub, LIMITE_PDF, MotorGitHub, paraBase64, sha256Hex, type ConfigGitHub } from '../src/sync/github';
import { Controlador } from '../src/sync/controlador';
import { codigoPareceValido, extrairCodigoDoHash, limparFragmento } from '../src/sync/link';

const TOKEN = 'github_pat_TESTE_nunca_aparece_em_url_0123456789';
const livro: Livro = { id: 'l1', titulo: 'Divina Comédia', autor: 'Dante', paginas: 220, capitulos: [{ titulo: 'Canto I', pagina: 1, fim: 10 }], adicionadoEm: '2026-12-02T12:00:00.000Z' };

/** Mini GitHub em memória: a parte da "contents API" que a Estante usa, com sha, 401/403/404/409/422 e acesso bruto. */
class GitHubFalso {
  arquivos = new Map<string, { bytes: Uint8Array; sha: string }>();
  privado = true;
  push = true;
  token = TOKEN;
  semRede = false;
  limite = false;
  proibido = false;
  aoGravar: ((path: string) => Promise<void>) | null = null;
  urls: string[] = [];
  metodos: string[] = [];
  private n = 0;

  guardar(ramo: string, path: string, bytes: Uint8Array): string {
    const sha = `sha${++this.n}`;
    this.arquivos.set(`${ramo}:${path}`, { bytes, sha });
    return sha;
  }
  texto(path: string, ramo = ''): string | null {
    const a = this.arquivos.get(`${ramo}:${path}`);
    return a ? new TextDecoder().decode(a.bytes) : null;
  }
  gravacoes(path: string): number {
    return this.metodos.filter((m) => m === `PUT ${path}`).length;
  }

  fetch = async (entrada: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(entrada));
    this.urls.push(String(entrada));
    if (this.semRede) throw new TypeError('Failed to fetch');
    const h = new Headers(init?.headers);
    const json = (status: number, corpo: unknown, extra: Record<string, string> = {}) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json', ...extra } });
    if (h.get('authorization') !== `Bearer ${this.token}`) return json(401, { message: 'Bad credentials' });
    if (this.limite) return json(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0' });
    if (this.proibido) return json(403, { message: 'Resource not accessible by personal access token' });
    const metodo = init?.method ?? 'GET';
    if (url.pathname === '/user') return json(200, { login: 'dona' });
    if (url.pathname === '/repos/dona/estante-biblioteca') return json(200, { private: this.privado, permissions: { push: this.push } });
    const m = url.pathname.match(/^\/repos\/dona\/estante-biblioteca\/contents\/(.+)$/);
    if (!m) return json(404, { message: 'Not Found' });
    const path = decodeURIComponent(m[1]!);
    this.metodos.push(`${metodo} ${path}`);
    const ramo = url.searchParams.get('ref') ?? '';
    if (metodo === 'GET') {
      const a = this.arquivos.get(`${ramo}:${path}`);
      if (!a) {
        // pasta: lista as subpastas (como a contents API)
        const prefixo = `${ramo}:${path}/`;
        const nomes = new Set([...this.arquivos.keys()].filter((k) => k.startsWith(prefixo)).map((k) => k.slice(prefixo.length).split('/')[0]!));
        if (nomes.size > 0) return json(200, [...nomes].map((name) => ({ name, type: 'dir' })));
        return json(404, { message: 'Not Found' });
      }
      if ((h.get('accept') ?? '').includes('raw')) return new Response(a.bytes as BodyInit, { status: 200, headers: { 'content-length': String(a.bytes.length) } });
      const grande = a.bytes.length > 1024 * 1024;
      return json(200, { type: 'file', sha: a.sha, size: a.bytes.length, encoding: grande ? 'none' : 'base64', content: grande ? '' : Buffer.from(a.bytes).toString('base64').replace(/(.{60})/g, '$1\n') });
    }
    if (metodo === 'PUT') {
      await this.aoGravar?.(path);
      const corpo = JSON.parse(await (init!.body as Blob).text()) as { content: string; sha?: string; branch?: string };
      const r = corpo.branch ?? '';
      const a = this.arquivos.get(`${r}:${path}`);
      if (a && !corpo.sha) return json(422, { message: 'Invalid request.\n\n"sha" wasn\'t supplied.' });
      if (a && corpo.sha !== a.sha) return json(409, { message: `${path} does not match ${a.sha}` });
      const sha = this.guardar(r, path, new Uint8Array(Buffer.from(corpo.content, 'base64')));
      return json(a ? 200 : 201, { content: { sha } });
    }
    return json(405, {});
  };
}

let n = 0;
async function aparelho(nome: string, gh: GitHubFalso, relogio: { agora: number }, extra: Partial<ConfigGitHub> = {}) {
  const repo = new Repositorio(await abrirBanco(`gh-${n++}-${nome}`, nome), { dispositivo: nome, agora: () => relogio.agora });
  const cfg: ConfigGitHub = { tipo: 'github', token: TOKEN, repo: 'dona/estante-biblioteca', perfil: 'principal', ...extra };
  return { repo, motor: new MotorGitHub(repo, cfg, gh.fetch as typeof fetch), relogio, cfg };
}
const pdf = (tam: number, semente = 1) => {
  const u = new Uint8Array(tam);
  for (let i = 0; i < tam; i++) u[i] = (i * 31 + semente) & 255;
  return u.buffer;
};

describe('base64 em blocos', () => {
  it('blocos de 3 MB concatenados dão o mesmo base64 do arquivo inteiro (tamanho que não é múltiplo de 3)', () => {
    const bytes = new Uint8Array(pdf(7 * 1024 * 1024 + 1, 7));
    const BLOCO = 3 * 1024 * 1024;
    let junto = '';
    for (let i = 0; i < bytes.length; i += BLOCO) junto += paraBase64(bytes.subarray(i, i + BLOCO));
    expect(junto).toBe(Buffer.from(bytes).toString('base64'));
  });
});

describe('sincronização pelo GitHub (dois aparelhos, repositório privado)', () => {
  it('primeira conexão sobe o PDF e o estado; o aparelho novo recebe o livro, baixa o PDF e vê marca, nota e capítulo', async () => {
    const gh = new GitHubFalso();
    const rel = { agora: 1_000_000 };
    const a = await aparelho('pc', gh, rel);
    const b = await aparelho('celular', gh, rel);
    const bytes = pdf(1_300_000, 3);
    await a.repo.adicionarLivro(livro, bytes);
    await a.repo.salvarPosicao(criarPosicao('l1', { pagina: 5, deslocamento: 0.2 }, 220));
    const marca = criarMarca({ livroId: 'l1', pagina: 5, cor: 'amarelo', retangulo: { x: 10, y: 20, w: 30, h: 4 }, nota: 'ver depois' }, 220, new Date(1000), 'm1');
    await a.repo.salvarMarca(marca);
    await a.repo.salvarNota(criarNota({ livroId: 'l1', pagina: 5, texto: 'nota da p.5', trecho: null }, 220));
    const ra = await a.motor.sincronizar();
    expect(ra.avisos).toEqual([]);
    expect(gh.texto('estado/principal.json')).toContain('"formato": "estante-estado-1"');
    expect(gh.arquivos.has(':livros/l1/livro.pdf')).toBe(true);
    expect(JSON.parse(gh.texto('livros/l1/meta.json')!)).toMatchObject({ id: 'l1', paginas: 220, tamanho: 1_300_000, sha256: await sha256Hex(bytes) });

    const rb = await b.motor.sincronizar();
    expect(rb.alterados).toBeGreaterThan(0);
    expect((await b.repo.livro('l1'))?.capitulos).toEqual([{ titulo: 'Canto I', pagina: 1, fim: 10 }]);
    expect((await b.repo.posicao('l1'))?.pagina).toBe(5);
    expect((await b.repo.marcas('l1'))[0]?.nota).toBe('ver depois');
    expect((await b.repo.notas('l1'))[0]?.texto).toBe('nota da p.5');
    expect((await b.repo.livrosComArquivo()).has('l1')).toBe(false); // o PDF só vem quando o usuário abre o livro

    const antes = gh.metodos.filter((m) => m === 'GET livros/l1/livro.pdf').length;
    const baixado = await b.motor.baixarPdf('l1');
    expect(new Uint8Array(baixado)).toEqual(new Uint8Array(bytes));
    expect(gh.metodos.filter((m) => m === 'GET livros/l1/livro.pdf').length - antes).toBe(1);
  });

  it('não reenvia o PDF a cada sincronização', async () => {
    const gh = new GitHubFalso();
    const a = await aparelho('pc', gh, { agora: 1_000_000 });
    await a.repo.adicionarLivro(livro, pdf(2000));
    await a.motor.sincronizar();
    await a.motor.sincronizar();
    await a.motor.sincronizar();
    expect(gh.gravacoes('livros/l1/livro.pdf')).toBe(1);
    expect(gh.gravacoes('livros/l1/meta.json')).toBe(1);
  });

  it('duas posições divergentes convergem para a mais recente, nos dois sentidos', async () => {
    const gh = new GitHubFalso();
    const rel = { agora: 1_000_000 };
    const a = await aparelho('pc', gh, rel);
    const b = await aparelho('celular', gh, rel);
    await a.repo.adicionarLivro(livro, pdf(100));
    await a.motor.sincronizar();
    await b.motor.sincronizar();
    rel.agora = 2_000_000;
    await a.repo.salvarPosicao(criarPosicao('l1', { pagina: 10, deslocamento: 0 }, 220)); // offline
    rel.agora = 2_000_500;
    await b.repo.salvarPosicao(criarPosicao('l1', { pagina: 20, deslocamento: 0 }, 220)); // offline, mais recente
    await b.motor.sincronizar();
    await a.motor.sincronizar();
    await b.motor.sincronizar();
    expect((await a.repo.posicao('l1'))?.pagina).toBe(20);
    expect((await b.repo.posicao('l1'))?.pagina).toBe(20);
  });

  it('conflito de escrita (outro aparelho gravou no meio): relê, mescla e reenvia sem perder nada', async () => {
    const gh = new GitHubFalso();
    const rel = { agora: 1_000_000 };
    const a = await aparelho('pc', gh, rel);
    const b = await aparelho('celular', gh, rel);
    await a.repo.adicionarLivro(livro, pdf(100));
    await a.motor.sincronizar();
    await b.motor.sincronizar();
    await a.repo.salvarNota(criarNota({ livroId: 'l1', pagina: 1, texto: 'nota de A', trecho: null }, 220));
    await b.repo.salvarNota(criarNota({ livroId: 'l1', pagina: 2, texto: 'nota de B', trecho: null }, 220));
    // B grava "no meio" da gravação de A: A leva um 409 e tenta de novo
    let injetou = false;
    gh.aoGravar = async (path) => {
      if (injetou || path !== 'estado/principal.json') return;
      injetou = true;
      await b.motor.sincronizar(); // B grava primeiro
    };
    await a.motor.sincronizar();
    await b.motor.sincronizar();
    expect(injetou).toBe(true);
    for (const x of [a, b]) expect((await x.repo.notas('l1')).map((nt) => nt.texto).sort()).toEqual(['nota de A', 'nota de B']);
  });
});

describe('erros legíveis, sem travar', () => {
  it('código recusado (401): mensagem clara e o código nunca aparece em URL nem na mensagem', async () => {
    const gh = new GitHubFalso();
    gh.token = 'outro-token';
    const a = await aparelho('pc', gh, { agora: 1 });
    await a.repo.adicionarLivro(livro, pdf(10));
    const erro = await a.motor.sincronizar().catch((e) => e);
    expect(erro).toBeInstanceOf(ErroSync);
    expect(erro.tipo).toBe('nao-autorizado');
    expect(erro.message).toMatch(/inválido, revogado ou expirado/);
    expect(erro.message).not.toContain(TOKEN);
    expect(gh.urls.every((u) => !u.includes(TOKEN) && !u.includes('github_pat_'))).toBe(true);
    expect((await a.repo.livro('l1'))?.titulo).toBe('Divina Comédia'); // dado local intacto
  });

  it('sem rede: erro "rede" e os dados continuam pendentes', async () => {
    const gh = new GitHubFalso();
    gh.semRede = true;
    const a = await aparelho('pc', gh, { agora: 1 });
    await a.repo.adicionarLivro(livro, pdf(10));
    const erro = await a.motor.sincronizar().catch((e) => e);
    expect(erro.tipo).toBe('rede');
    expect(await a.repo.pendentes()).toBeGreaterThan(0);
    gh.semRede = false;
    await a.motor.sincronizar();
    expect(await a.repo.pendentes()).toBe(0);
  });

  it('limite de uso (403 + ratelimit) e falta de permissão (403) são distinguidos', async () => {
    const gh = new GitHubFalso();
    const a = await aparelho('pc', gh, { agora: 1 });
    gh.limite = true;
    expect((await a.motor.sincronizar().catch((e) => e)).tipo).toBe('limite');
    gh.limite = false;
    gh.proibido = true;
    const e = await a.motor.sincronizar().catch((x) => x);
    expect(e.tipo).toBe('permissao');
    expect(e.message).toMatch(/Contents: Read and write/);
  });

  it('PDF acima de 90 MB: recusa com aviso, não envia o PDF, mas o estado sincroniza', async () => {
    const gh = new GitHubFalso();
    const a = await aparelho('pc', gh, { agora: 1 });
    await a.repo.adicionarLivro(livro, new ArrayBuffer(LIMITE_PDF + 1));
    const r = await a.motor.sincronizar();
    expect(r.avisos[0]).toMatch(/acima de 90 MB/);
    expect(gh.arquivos.has(':livros/l1/livro.pdf')).toBe(false);
    expect(gh.texto('estado/principal.json')).toContain('"id":"l1"');
    const r2 = await a.motor.sincronizar(); // o aviso continua visível, sem nova tentativa
    expect(r2.avisos).toHaveLength(1);
  });

  it('repositório público é recusado ao conectar e, depois, antes de subir qualquer PDF', async () => {
    const gh = new GitHubFalso();
    gh.privado = false;
    const e = await MotorGitHub.conectar(TOKEN, {}, gh.fetch as typeof fetch).catch((x) => x);
    expect(e.tipo).toBe('repositorio');
    expect(e.message).toMatch(/PÚBLICO/);
    gh.privado = true;
    const a = await aparelho('pc', gh, { agora: 1 });
    await a.repo.adicionarLivro(livro, pdf(500));
    gh.privado = false; // ficou público depois de conectado
    const e2 = await a.motor.sincronizar().catch((x) => x);
    expect(e2.tipo).toBe('repositorio');
    expect(gh.arquivos.has(':livros/l1/livro.pdf')).toBe(false);
  });

  it('repositório inexistente / sem acesso', async () => {
    const gh = new GitHubFalso();
    const e = await MotorGitHub.conectar(TOKEN, { repo: 'dona/outro' }, gh.fetch as typeof fetch).catch((x) => x);
    expect(e.tipo).toBe('repositorio');
    expect(e.message).toMatch(/Não achei o repositório/);
  });

  it('conectar monta dono/estante-biblioteca a partir da conta do código', async () => {
    const gh = new GitHubFalso();
    const cfg = await MotorGitHub.conectar(TOKEN, { ramo: 'prova' }, gh.fetch as typeof fetch);
    expect(cfg).toEqual({ tipo: 'github', token: TOKEN, repo: 'dona/estante-biblioteca', perfil: 'principal', ramo: 'prova' });
    expect((await MotorGitHub.conectar(TOKEN, { perfil: 'Maiúsculo!' }, gh.fetch as typeof fetch).catch((x) => x)).tipo).toBe('repositorio');
  });

  it('estado corrompido no repositório: erro claro e o arquivo não é sobrescrito', async () => {
    const gh = new GitHubFalso();
    gh.guardar('', 'estado/principal.json', new TextEncoder().encode('isto não é json'));
    const a = await aparelho('pc', gh, { agora: 1 });
    await a.repo.adicionarLivro(livro, pdf(10));
    const e = await a.motor.sincronizar().catch((x) => x);
    expect(e.tipo).toBe('resposta');
    expect(gh.texto('estado/principal.json')).toBe('isto não é json');
  });

  it('PDF baixado adulterado (hash diferente) é recusado', async () => {
    const gh = new GitHubFalso();
    const a = await aparelho('pc', gh, { agora: 1 });
    const b = await aparelho('celular', gh, { agora: 1 });
    await a.repo.adicionarLivro(livro, pdf(5000));
    await a.motor.sincronizar();
    const f = gh.arquivos.get(':livros/l1/livro.pdf')!;
    f.bytes = new Uint8Array(f.bytes).map((v, i) => (i === 100 ? v ^ 1 : v));
    await b.motor.sincronizar();
    const e = await b.motor.baixarPdf('l1').catch((x) => x);
    expect(e.tipo).toBe('resposta');
    expect(e.message).toMatch(/não confere/);
  });

  it('baixar antes de o outro aparelho enviar o PDF: mensagem explica o que fazer', async () => {
    const gh = new GitHubFalso();
    const b = await aparelho('celular', gh, { agora: 1 });
    const e = await b.motor.baixarPdf('l1').catch((x) => x);
    expect(e.tipo).toBe('repositorio');
    expect(e.message).toMatch(/ainda não foi enviado/);
  });
});

describe('ramo, estado grande e primeira conexão', () => {
  it('grava no ramo configurado e lê arquivo de estado acima de 1 MB (acesso bruto)', async () => {
    const gh = new GitHubFalso();
    const a = await aparelho('pc', gh, { agora: 1 }, { ramo: 'prova' });
    const b = await aparelho('celular', gh, { agora: 1 }, { ramo: 'prova' });
    await a.repo.adicionarLivro(livro, pdf(10));
    for (let i = 0; i < 1500; i++) await a.repo.salvarNota(criarNota({ livroId: 'l1', pagina: 1, texto: 'x'.repeat(900) + i, trecho: null }, 220));
    await a.motor.sincronizar();
    expect(gh.arquivos.has('prova:estado/principal.json')).toBe(true);
    expect(gh.arquivos.has(':estado/principal.json')).toBe(false);
    expect(gh.arquivos.get('prova:estado/principal.json')!.bytes.length).toBeGreaterThan(1024 * 1024);
    await b.motor.sincronizar();
    expect((await b.repo.notas('l1')).length).toBe(1500);
  });

  it('reiniciarSincronizacao deixa tudo pendente e esquece cursor e marcas de PDF enviado', async () => {
    const gh = new GitHubFalso();
    const a = await aparelho('pc', gh, { agora: 1 });
    await a.repo.adicionarLivro(livro, pdf(10));
    await a.motor.sincronizar();
    expect(await a.repo.pendentes()).toBe(0);
    expect(await a.repo.cursor()).toBeGreaterThan(0);
    await a.repo.reiniciarSincronizacao();
    expect(await a.repo.pendentes()).toBeGreaterThan(0);
    expect(await a.repo.cursor()).toBe(0);
    expect(await a.repo.lerConfigValor('pdf:l1')).toBeUndefined();
    expect((await a.repo.livro('l1'))?.titulo).toBe('Divina Comédia');
  });
});

describe('configuração local e controlador', () => {
  it('lê o formato antigo (servidor), o novo (github) e rejeita lixo; sem config = só local', () => {
    const mem = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) };
    expect(lerConfig()).toBeNull();
    mem.set('estante-sync', JSON.stringify({ url: 'http://127.0.0.1:8787', token: 'x'.repeat(30) }));
    expect(lerConfig()).toEqual({ tipo: 'servidor', url: 'http://127.0.0.1:8787', token: 'x'.repeat(30) });
    mem.set('estante-sync', JSON.stringify({ tipo: 'github', token: 'abc', repo: 'dona/estante-biblioteca' }));
    expect(lerConfig()).toEqual({ tipo: 'github', token: 'abc', repo: 'dona/estante-biblioteca', perfil: 'principal' });
    mem.set('estante-sync', 'lixo');
    expect(lerConfig()).toBeNull();
  });

  it('controlador: desconectado não faz nada; conectado sincroniza e mostra erro legível sem travar', async () => {
    const gh = new GitHubFalso();
    const repo = new Repositorio(await abrirBanco(`gh-ctl-${n++}`, 'pc'), { dispositivo: 'pc' });
    await repo.adicionarLivro(livro, pdf(10));
    const mem = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) };
    const ctl = new Controlador(repo, (r, c) => new MotorGitHub(r, c as ConfigGitHub, gh.fetch as typeof fetch));
    expect(ctl.ligado).toBe(false);
    expect(await ctl.agora()).toBe(false);
    expect(ctl.estado.fase).toBe('desligada');
    await ctl.configurar({ tipo: 'github', token: 'errado', repo: 'dona/estante-biblioteca', perfil: 'principal' });
    expect(await ctl.agora()).toBe(false);
    expect(ctl.estado.fase).toBe('erro');
    expect(ctl.estado.mensagem).toMatch(/recusado pelo GitHub/);
    expect(ctl.estado.mensagem).not.toContain('errado');
    await ctl.configurar({ tipo: 'github', token: TOKEN, repo: 'dona/estante-biblioteca', perfil: 'principal' });
    expect(await ctl.agora()).toBe(true);
    expect(ctl.estado.fase).toBe('ocioso');
    expect(gh.arquivos.has(':livros/l1/livro.pdf')).toBe(true);
    ctl.encerrar();
  });

  it('cliente GitHub: nenhuma requisição leva o código na URL', async () => {
    const gh = new GitHubFalso();
    const c = new ClienteGitHub({ token: TOKEN, repo: 'dona/estante-biblioteca' }, gh.fetch as typeof fetch);
    await c.usuario();
    await c.verificarRepositorio();
    await c.gravar('estado/principal.json', 'x', 'teste');
    await c.ler('estado/principal.json');
    expect(gh.urls.length).toBeGreaterThan(3);
    expect(gh.urls.some((u) => u.includes(TOKEN))).toBe(false);
  });
});


describe('livros padrão do repositório (catálogo)', () => {
  const DIVINA = pdf(40_000, 9);
  /** O que o Felipe/Ditador subiram à mão: pasta com meta.json (campo `bytes`, `padrao`) e livro.pdf. */
  async function repoComDivina(gh: GitHubFalso) {
    gh.guardar('', 'livros/divina-comedia/livro.pdf', new Uint8Array(DIVINA));
    const meta = { id: 'divina-comedia', titulo: 'A Divina Comédia', subtitulo: 'Inferno — edição bilíngue', paginas: 220, bytes: DIVINA.byteLength, sha256: await sha256Hex(DIVINA), idioma: 'pt', padrao: true, criadoEm: '2026-12-02' };
    gh.guardar('', 'livros/divina-comedia/meta.json', new TextEncoder().encode(JSON.stringify(meta)));
  }

  it('ao conectar, o livro padrão aparece na estante sem baixar o PDF; o download vem só ao abrir, conferido por sha256', async () => {
    const gh = new GitHubFalso();
    await repoComDivina(gh);
    const b = await aparelho('celular', gh, { agora: 1 });
    const r = await b.motor.sincronizar();
    expect(r.alterados).toBeGreaterThan(0);
    const l = await b.repo.livro('divina-comedia');
    expect(l).toMatchObject({ titulo: 'A Divina Comédia', paginas: 220, autor: 'Inferno — edição bilíngue', capitulos: [] });
    expect((await b.repo.configComPrefixo('catalogo:')).get('divina-comedia')).toBe('padrao');
    expect(gh.metodos.filter((m) => m === 'GET livros/divina-comedia/livro.pdf')).toEqual([]); // nada baixado ainda
    expect((await b.repo.livrosComArquivo()).size).toBe(0);
    const passos: number[] = [];
    const bytes = await b.motor.baixarPdf('divina-comedia', (lidos, total) => passos.push(lidos / total));
    expect(new Uint8Array(bytes)).toEqual(new Uint8Array(DIVINA));
    expect(passos.at(-1)).toBe(1);
    expect(gh.metodos.filter((m) => m === 'GET livros/divina-comedia/livro.pdf').length).toBe(1);
    // sincronizar de novo não recria nem muda nada
    const r2 = await b.motor.sincronizar();
    expect((await b.repo.livros()).length).toBe(1);
    expect(r2.alterados).toBe(0);
  });

  it('PDF baixado com sha256 diferente do meta.json é recusado', async () => {
    const gh = new GitHubFalso();
    await repoComDivina(gh);
    gh.arquivos.get(':livros/divina-comedia/livro.pdf')!.bytes = new Uint8Array(pdf(40_000, 10)); // mesmo tamanho, outro conteúdo
    const b = await aparelho('celular', gh, { agora: 1 });
    await b.motor.sincronizar();
    const e = await b.motor.baixarPdf('divina-comedia').catch((x) => x);
    expect(e.tipo).toBe('resposta');
    expect(e.message).toMatch(/sha256 diferente/);
  });

  it('mesmo sha256 já neste aparelho = um livro só: liga ao da pasta, não sobe de novo e o outro aparelho não duplica', async () => {
    const gh = new GitHubFalso();
    await repoComDivina(gh);
    const rel = { agora: 1_000_000 };
    const pc = await aparelho('pc', gh, rel);
    const cel = await aparelho('celular', gh, rel);
    await pc.repo.adicionarLivro({ ...livro, id: 'l-local', titulo: 'Divina (minha cópia)', paginas: 220 }, DIVINA); // importada à mão
    await pc.repo.salvarPosicao(criarPosicao('l-local', { pagina: 7, deslocamento: 0 }, 220));
    await pc.motor.sincronizar();
    const l = await pc.repo.livro('l-local');
    expect(l?.pdf).toBe('divina-comedia');
    expect(await pc.repo.livro('divina-comedia')).toBeUndefined(); // sem cartão duplicado
    expect(gh.gravacoes('livros/l-local/livro.pdf')).toBe(0); // nada foi enviado de novo
    await pc.motor.sincronizar(); // o vínculo sobe no estado
    await cel.motor.sincronizar();
    const livros = await cel.repo.livros();
    expect(livros.map((x) => x.id)).toEqual(['l-local']); // um livro só no celular também
    expect((await cel.repo.posicao('l-local'))?.pagina).toBe(7);
    const bytes = await cel.motor.baixarPdf('l-local'); // baixa da pasta do padrão
    expect(new Uint8Array(bytes)).toEqual(new Uint8Array(DIVINA));
  });

  it('meta.json inválido é ignorado e meta com `tamanho` (escrito pelo app) continua válido', async () => {
    const gh = new GitHubFalso();
    gh.guardar('', 'livros/quebrado/meta.json', new TextEncoder().encode('{"titulo":1}'));
    gh.guardar('', 'livros/quebrado/livro.pdf', new Uint8Array(3));
    const a = await aparelho('pc', gh, { agora: 1 });
    await a.repo.adicionarLivro(livro, pdf(500));
    await a.motor.sincronizar();
    expect((await a.repo.livros()).map((x) => x.id)).toEqual(['l1']);
    expect(JSON.parse(gh.texto('livros/l1/meta.json')!)).toMatchObject({ tamanho: 500, bytes: 500 });
    const b = await aparelho('celular', gh, { agora: 1 });
    await b.motor.sincronizar();
    expect((await b.repo.livros()).map((x) => x.id)).toEqual(['l1']);
  });

  it('campo `pdf` com caminho perigoso vindo do repositório é descartado', async () => {
    const gh = new GitHubFalso();
    const estado = { formato: 'estante-estado-1', perfil: 'principal', versao: 1, registros: [{ tipo: 'livro', id: 'x1', campos: { titulo: { valor: 'X', t: 5, d: 'z' }, paginas: { valor: 10, t: 5, d: 'z' }, pdf: { valor: '../../outro', t: 5, d: 'z' } } }] };
    gh.guardar('', 'estado/principal.json', new TextEncoder().encode(JSON.stringify(estado)));
    const a = await aparelho('pc', gh, { agora: 1 });
    await a.motor.sincronizar();
    expect((await a.repo.livro('x1'))?.pdf).toBeUndefined();
  });
});

describe('código por link', () => {
  it('extrai só #codigo=…, decodifica e ignora outros hashes', () => {
    expect(extrairCodigoDoHash('#codigo=github_pat_ABC123_def')).toBe('github_pat_ABC123_def');
    expect(extrairCodigoDoHash('#codigo=abc%2Bdef&x=1')).toBe('abc+def');
    expect(extrairCodigoDoHash('#/livro/l-1')).toBeNull();
    expect(extrairCodigoDoHash('')).toBeNull();
    expect(extrairCodigoDoHash('#codigo=%E0%A4%A')).toBe('');
  });
  it('só aceita formato de token (sem espaço, URL ou lixo)', () => {
    expect(codigoPareceValido('github_pat_11ABCDEFG0123456789_abcdefghijklmnop')).toBe(true);
    expect(codigoPareceValido('curto')).toBe(false);
    expect(codigoPareceValido('com espaço no meio do codigo aqui')).toBe(false);
    expect(codigoPareceValido('https://evil.example/x/xxxxxxxxxxxxxxxxxxxxxxxx')).toBe(false);
  });
  it('limparFragmento troca a URL sem o hash e não cria entrada no histórico', () => {
    const chamadas: unknown[][] = [];
    (globalThis as { history?: unknown }).history = { replaceState: (...a: unknown[]) => chamadas.push(a) };
    (globalThis as { location?: unknown }).location = { pathname: '/estante/', search: '?a=1', hash: '#codigo=segredo' };
    limparFragmento();
    expect(chamadas).toEqual([[null, '', '/estante/?a=1']]);
    expect(JSON.stringify(chamadas)).not.toContain('segredo');
  });
});
