/**
 * Sincronização pelo GitHub: um repositório PRIVADO do próprio usuário guarda o estado de leitura
 * (`estado/<perfil>.json`) e os PDFs (`livros/<id>/livro.pdf` + `meta.json`).
 * O "código de sincronização" é um token fine-grained do GitHub, guardado só neste aparelho (localStorage).
 * Ele só viaja no cabeçalho Authorization para api.github.com: nunca em URL, HTML, log ou mensagem de erro.
 */
import { mesclar, registrosIguais, validarRegistro, type Registro } from '../core/sync';
import type { Repositorio } from '../store/db';
import { ErroSync, Sincronizador, type PedidoSync, type RespostaSync, type ResultadoSync, type Transporte } from './cliente';

export const LIMITE_PDF = 90 * 1024 * 1024;
export const REPO_PADRAO = 'estante-biblioteca';
const API = 'https://api.github.com';
const BLOCO = 3 * 1024 * 1024; // múltiplo de 3: cada bloco vira base64 sem preenchimento no meio

export interface ConfigGitHub {
  tipo: 'github';
  token: string;
  /** "dono/nome" */
  repo: string;
  ramo?: string;
  perfil: string;
}

/** meta.json de um livro no repositório. Aceita `tamanho` (escrito pelo app) ou `bytes` (escrito à mão). */
export interface MetaPdf {
  id?: string;
  titulo: string;
  subtitulo?: string;
  autor?: string;
  paginas: number;
  tamanho?: number;
  bytes?: number;
  sha256: string;
  idioma?: string;
  /** Livro padrão: aparece primeiro na estante. */
  padrao?: boolean;
  criadoEm?: string;
  enviadoEm?: string;
  enviadoPor?: string;
}

const tamanhoDe = (m: MetaPdf): number => (typeof m.tamanho === 'number' ? m.tamanho : (m.bytes ?? -1));

export function validarPerfil(p: string): boolean {
  return /^[a-z0-9][a-z0-9_-]{0,39}$/.test(p);
}
export function validarRepo(r: string): boolean {
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(r);
}
function idSeguro(id: string): boolean {
  return /^[A-Za-z0-9_-]{1,80}$/.test(id);
}

/** base64 de um trecho de bytes, sem criar uma string gigante: quem chama passa blocos de até 3 MB. */
export function paraBase64(bytes: Uint8Array): string {
  const B = (globalThis as { Buffer?: { from(b: Uint8Array): { toString(e: string): string } } }).Buffer;
  if (B) return B.from(bytes).toString('base64');
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function deBase64(texto: string): Uint8Array {
  const bin = atob(texto.replace(/\s/g, ''));
  const saida = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) saida[i] = bin.charCodeAt(i);
  return saida;
}

export async function sha256Hex(dados: ArrayBuffer | Uint8Array): Promise<string> {
  const buf = dados instanceof Uint8Array ? (dados.buffer.slice(dados.byteOffset, dados.byteOffset + dados.byteLength) as ArrayBuffer) : dados;
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
  return [...h].map((b) => b.toString(16).padStart(2, '0')).join('');
}

type Buscar = typeof fetch;

export class ClienteGitHub {
  private privadoOk = false;

  constructor(
    private readonly cfg: Pick<ConfigGitHub, 'token' | 'repo' | 'ramo'>,
    private readonly buscar: Buscar = (...a) => fetch(...a),
  ) {}

  private cabecalhos(accept: string, extra: Record<string, string> = {}): Record<string, string> {
    return { Authorization: `Bearer ${this.cfg.token}`, Accept: accept, 'X-GitHub-Api-Version': '2022-11-28', ...extra };
  }

  private async chamar(metodo: string, caminho: string, opcoes: { accept?: string; corpo?: Blob | string; extra?: Record<string, string> } = {}): Promise<Response> {
    let r: Response;
    try {
      r = await this.buscar(`${API}${caminho}`, {
        method: metodo,
        headers: this.cabecalhos(opcoes.accept ?? 'application/vnd.github+json', opcoes.extra),
        body: opcoes.corpo,
        cache: 'no-store',
      });
    } catch {
      throw new ErroSync('rede', 'Sem conexão com o GitHub. Seus dados continuam salvos aqui e serão enviados quando a rede voltar.');
    }
    if (r.status === 401) throw new ErroSync('nao-autorizado', 'O código de sincronização foi recusado pelo GitHub (inválido, revogado ou expirado). Crie outro código no GitHub e conecte de novo.');
    if (r.status === 403 || r.status === 429) {
      const msg = await mensagemDe(r);
      if (r.headers.get('x-ratelimit-remaining') === '0' || /rate limit|abuse|secondary/i.test(msg) || r.status === 429) {
        throw new ErroSync('limite', 'O GitHub pediu para esperar um pouco (limite de uso). Tentarei de novo em instantes.');
      }
      throw new ErroSync('permissao', 'O código não tem permissão neste repositório. Ao criá-lo no GitHub, escolha o repositório estante-biblioteca e "Contents: Read and write".');
    }
    if (r.status >= 500) throw new ErroSync('servidor', `O GitHub está com problema (HTTP ${r.status}). Tente de novo em alguns minutos.`);
    return r;
  }

  private caminhoArquivo(path: string): string {
    const segmentos = path.split('/').map(encodeURIComponent).join('/');
    return `/repos/${this.cfg.repo}/contents/${segmentos}`;
  }
  private ref(): string {
    return this.cfg.ramo ? `?ref=${encodeURIComponent(this.cfg.ramo)}` : '';
  }

  /** Login da conta dona do código. */
  async usuario(): Promise<string> {
    const r = await this.chamar('GET', '/user');
    if (!r.ok) throw new ErroSync('resposta', `O GitHub respondeu ${r.status} ao identificar a conta.`);
    const j = (await r.json()) as { login?: unknown };
    if (typeof j.login !== 'string') throw new ErroSync('resposta', 'Resposta inesperada do GitHub.');
    return j.login;
  }

  /** Confere que o repositório existe, é PRIVADO e aceita escrita. Recusa repositório público. */
  async verificarRepositorio(): Promise<void> {
    const r = await this.chamar('GET', `/repos/${this.cfg.repo}`);
    if (r.status === 404) {
      throw new ErroSync('repositorio', `Não achei o repositório ${this.cfg.repo}. Crie-o (privado) na sua conta do GitHub e dê ao código acesso a ele.`);
    }
    if (!r.ok) throw new ErroSync('repositorio', `Repositório inacessível (HTTP ${r.status}).`);
    const j = (await r.json()) as { private?: unknown; permissions?: { push?: unknown } };
    if (j.private !== true) {
      throw new ErroSync('repositorio', `O repositório ${this.cfg.repo} é PÚBLICO. Recusei: seus livros ficariam baixáveis por qualquer pessoa. Torne-o privado ou use outro.`);
    }
    if (j.permissions && j.permissions.push === false) {
      throw new ErroSync('permissao', 'O código só lê este repositório. Crie outro com "Contents: Read and write".');
    }
    this.privadoOk = true;
  }

  /** Antes de subir um PDF: nunca sobe se o repositório não for privado (confere uma vez por sessão). */
  async garantirPrivado(): Promise<void> {
    if (!this.privadoOk) await this.verificarRepositorio();
  }

  /** Nomes das subpastas de uma pasta do repositório. Pasta inexistente = lista vazia. */
  async listarPastas(path: string): Promise<string[]> {
    const r = await this.chamar('GET', this.caminhoArquivo(path) + this.ref());
    if (r.status === 404) return [];
    if (!r.ok) throw new ErroSync('repositorio', `Não consegui listar ${path} (HTTP ${r.status}).`);
    const j = (await r.json()) as unknown;
    if (!Array.isArray(j)) return [];
    return j.flatMap((x) => (x && typeof x === 'object' && (x as { type?: unknown }).type === 'dir' && typeof (x as { name?: unknown }).name === 'string' ? [(x as { name: string }).name] : []));
  }

  /** Lê um arquivo de texto. `null` se não existe. */
  async ler(path: string): Promise<{ sha: string; texto: string } | null> {
    const r = await this.chamar('GET', this.caminhoArquivo(path) + this.ref());
    if (r.status === 404) return null;
    if (!r.ok) throw new ErroSync('repositorio', `Não consegui ler ${path} (HTTP ${r.status}).`);
    const j = (await r.json()) as { sha?: unknown; content?: unknown; encoding?: unknown; type?: unknown };
    if (typeof j.sha !== 'string' || j.type !== 'file') throw new ErroSync('resposta', `Resposta inesperada do GitHub para ${path}.`);
    if (j.encoding === 'base64' && typeof j.content === 'string' && j.content !== '') {
      return { sha: j.sha, texto: new TextDecoder().decode(deBase64(j.content)) };
    }
    // arquivo acima de 1 MB: a API não manda o conteúdo no JSON; busca o bruto
    const bruto = await this.lerBytes(path);
    return { sha: j.sha, texto: new TextDecoder().decode(bruto) };
  }

  /** Baixa o arquivo bruto (PDF). Sem base64, direto em um único buffer; `progresso` recebe bytes lidos e total. */
  async lerBytes(path: string, progresso?: (lidos: number, total: number) => void): Promise<ArrayBuffer> {
    const r = await this.chamar('GET', this.caminhoArquivo(path) + this.ref(), { accept: 'application/vnd.github.raw+json' });
    if (r.status === 404) throw new ErroSync('repositorio', `Arquivo ${path} não está no repositório.`);
    if (!r.ok) throw new ErroSync('repositorio', `Não consegui baixar ${path} (HTTP ${r.status}).`);
    const total = Number(r.headers.get('content-length')) || 0;
    if (!r.body || !total) {
      const b = await r.arrayBuffer();
      progresso?.(b.byteLength, b.byteLength);
      return b;
    }
    const saida = new Uint8Array(total);
    const leitor = r.body.getReader();
    let lidos = 0;
    for (;;) {
      const { done, value } = await leitor.read();
      if (done) break;
      if (lidos + value.length > total) throw new ErroSync('resposta', 'O GitHub mandou mais bytes do que anunciou.');
      saida.set(value, lidos);
      lidos += value.length;
      progresso?.(lidos, total);
    }
    if (lidos !== total) throw new ErroSync('resposta', 'Download incompleto. Tente de novo.');
    return saida.buffer;
  }

  /** Grava (cria ou atualiza) um arquivo. `sha` = versão que se espera substituir; conflito vira ErroSync('conflito'). */
  async gravar(path: string, conteudo: string | Uint8Array, mensagem: string, sha?: string): Promise<string> {
    const bytes = typeof conteudo === 'string' ? new TextEncoder().encode(conteudo) : conteudo;
    const partes: string[] = [];
    const cab: Record<string, string> = { message: mensagem };
    if (sha) cab.sha = sha;
    if (this.cfg.ramo) cab.branch = this.cfg.ramo;
    const json = JSON.stringify(cab);
    partes.push(json.slice(0, -1) + ',"content":"');
    for (let i = 0; i < bytes.length; i += BLOCO) partes.push(paraBase64(bytes.subarray(i, i + BLOCO)));
    partes.push('"}');
    const corpo = new Blob(partes, { type: 'application/json' });
    const r = await this.chamar('PUT', this.caminhoArquivo(path), { corpo, extra: { 'Content-Type': 'application/json' } });
    if (r.status === 404) throw new ErroSync('repositorio', `Repositório ou ramo inacessível ao gravar (${this.cfg.repo}${this.cfg.ramo ? `@${this.cfg.ramo}` : ''}).`);
    if (r.status === 409) throw new ErroSync('conflito', 'Outro aparelho gravou ao mesmo tempo.');
    if (r.status === 413) throw new ErroSync('grande', 'O GitHub recusou o arquivo por tamanho.');
    if (r.status === 422) {
      const msg = await mensagemDe(r);
      if (/sha/i.test(msg)) throw new ErroSync('conflito', 'Outro aparelho gravou ao mesmo tempo.');
      throw new ErroSync('servidor', `O GitHub recusou a gravação: ${msg.slice(0, 120)}`);
    }
    if (!r.ok) throw new ErroSync('servidor', `O GitHub respondeu ${r.status} ao gravar.`);
    const j = (await r.json()) as { content?: { sha?: unknown } };
    if (typeof j.content?.sha !== 'string') throw new ErroSync('resposta', 'Resposta inesperada do GitHub ao gravar.');
    return j.content.sha;
  }
}

async function mensagemDe(r: Response): Promise<string> {
  try {
    const j = (await r.json()) as { message?: unknown };
    return typeof j.message === 'string' ? j.message : '';
  } catch {
    return '';
  }
}

/* ---------------- estado (posição, capítulos, notas, marcações) ---------------- */

interface Estado {
  versao: number;
  registros: Map<string, Registro>;
}

const FORMATO = 'estante-estado-1';
const chaveDe = (r: Registro) => `${r.tipo}:${r.id}`;

function interpretar(texto: string): Estado {
  let j: unknown;
  try {
    j = JSON.parse(texto);
  } catch {
    throw new ErroSync('resposta', 'O arquivo de estado no repositório está corrompido (não é JSON). Não mexi nele.');
  }
  const o = j as { formato?: unknown; versao?: unknown; registros?: unknown };
  if (!o || o.formato !== FORMATO || typeof o.versao !== 'number' || !Array.isArray(o.registros)) {
    throw new ErroSync('resposta', 'O arquivo de estado no repositório tem formato desconhecido. Não mexi nele.');
  }
  const registros = new Map<string, Registro>();
  for (const bruto of o.registros) {
    const v = validarRegistro(bruto);
    if (!v.ok) throw new ErroSync('resposta', 'O arquivo de estado tem um registro inválido. Não mexi nele.');
    registros.set(chaveDe(v.registro), v.registro);
  }
  return { versao: o.versao, registros };
}

function serializar(perfil: string, e: Estado): string {
  const linhas = [...e.registros.values()]
    .sort((a, b) => chaveDe(a).localeCompare(chaveDe(b)))
    .map((r) => JSON.stringify(r));
  return `{\n"formato": "${FORMATO}",\n"perfil": ${JSON.stringify(perfil)},\n"versao": ${e.versao},\n"registros": [\n${linhas.join(',\n')}\n]\n}\n`;
}

const TENTATIVAS = 5;

/** Transporte do estado pelo GitHub: lê o arquivo, mescla campo a campo, grava com a versão (sha) esperada; refaz se houver conflito. */
export function transporteGitHub(cliente: ClienteGitHub, perfil: string): Transporte {
  const caminho = `estado/${perfil}.json`;
  return {
    async enviar(pedido: PedidoSync): Promise<RespostaSync> {
      for (let tentativa = 0; tentativa < TENTATIVAS; tentativa++) {
        const atual = await cliente.ler(caminho);
        const estado = atual ? interpretar(atual.texto) : { versao: 0, registros: new Map<string, Registro>() };
        let mudou = false;
        const tocados = new Map<string, Registro>();
        for (const r of pedido.registros) {
          const antes = estado.registros.get(chaveDe(r)) ?? null;
          const m = mesclar(antes, r);
          if (!antes || !registrosIguais(antes, m)) {
            estado.registros.set(chaveDe(r), m);
            mudou = true;
          }
          tocados.set(chaveDe(r), m);
        }
        if (mudou) {
          estado.versao += 1;
          try {
            await cliente.gravar(caminho, serializar(perfil, estado), 'Estante: atualiza estado de leitura', atual?.sha);
          } catch (e) {
            if (e instanceof ErroSync && e.tipo === 'conflito') continue;
            throw e;
          }
        }
        const registros = pedido.cursor === estado.versao ? [...tocados.values()] : [...estado.registros.values()];
        return { cursor: estado.versao, registros, mais: false };
      }
      throw new ErroSync('conflito', 'Vários aparelhos gravaram ao mesmo tempo e não consegui encaixar. Tente de novo em instantes.');
    },
  };
}

/* ---------------- PDFs ---------------- */

export class ArquivosGitHub {
  /** meta.json já lidos nesta sessão (são imutáveis): evita reler a cada sincronização. */
  private readonly metas = new Map<string, MetaPdf>();

  constructor(
    private readonly cliente: ClienteGitHub,
    private readonly repo: Repositorio,
  ) {}

  static caminhoPdf(id: string): string {
    return `livros/${id}/livro.pdf`;
  }
  static caminhoMeta(id: string): string {
    return `livros/${id}/meta.json`;
  }

  async metaRemota(id: string): Promise<MetaPdf | null> {
    if (!idSeguro(id)) return null;
    const guardada = this.metas.get(id);
    if (guardada) return guardada;
    const a = await this.cliente.ler(ArquivosGitHub.caminhoMeta(id));
    if (!a) return null;
    try {
      const m = JSON.parse(a.texto) as Partial<MetaPdf>;
      if (typeof m.sha256 === 'string' && /^[0-9a-f]{64}$/.test(m.sha256) && typeof m.paginas === 'number' && m.paginas >= 1 && typeof m.titulo === 'string' && tamanhoDe(m as MetaPdf) >= 0) {
        this.metas.set(id, m as MetaPdf);
        return m as MetaPdf;
      }
    } catch {
      /* cai no erro abaixo */
    }
    throw new ErroSync('resposta', 'O meta.json deste livro no repositório está inválido.');
  }

  /** Livros de domínio público da estante não vão para o repositório privado (já estão abertos na internet). */
  private async eLivroPublico(id: string): Promise<boolean> {
    return typeof (await this.repo.lerConfigValor(`publico:${id}`)) === 'string';
  }

  private async ehPublico(sha: string): Promise<boolean> {
    for (const v of (await this.repo.configComPrefixo('publico:')).values()) {
      try {
        if ((JSON.parse(String(v)) as { sha256?: unknown }).sha256 === sha) return true;
      } catch {
        /* ignora */
      }
    }
    return false;
  }

  /** sha256 do PDF que está neste aparelho (calculado uma vez e guardado). */
  private async hashLocal(id: string): Promise<string | null> {
    const guardado = await this.repo.lerConfigValor(`sha:${id}`);
    if (typeof guardado === 'string') return guardado;
    const dados = await this.repo.arquivo(id);
    if (!dados) return null;
    const h = await sha256Hex(dados);
    await this.repo.gravarConfigValor(`sha:${id}`, h);
    return h;
  }

  /**
   * Lê o `meta.json` de cada pasta de `livros/` do repositório e mostra esses livros na estante sem o usuário fazer nada
   * (o PDF só desce quando ele abre o livro). Livro cujo arquivo já está aqui (mesmo sha256) não duplica:
   * o livro local passa a apontar para a pasta do repositório. Devolve quantos livros novos apareceram.
   */
  async descobrirCatalogo(): Promise<number> {
    let novos = 0;
    for (const pasta of await this.cliente.listarPastas('livros')) {
      if (!idSeguro(pasta)) continue;
      let meta: MetaPdf | null;
      try {
        meta = await this.metaRemota(pasta);
      } catch (e) {
        if (e instanceof ErroSync && e.tipo === 'resposta') continue; // meta quebrado: ignora esta pasta
        throw e;
      }
      if (!meta) continue;
      await this.repo.gravarConfigValor(`catalogo:${pasta}`, meta.padrao === true ? 'padrao' : 'repo');
      // o mesmo arquivo do livro público já está na estante (mesmo sha256): um cartão só
      if (await this.ehPublico(meta.sha256)) continue;
      const livros = await this.repo.livros();
      const jaLigado = livros.some((l) => l.pdf === pasta);
      if (!jaLigado) {
        // o mesmo arquivo já está neste aparelho (importado à mão)? então é o mesmo livro: um cartão só
        const comArquivo = await this.repo.livrosComArquivo();
        let igual: (typeof livros)[number] | undefined;
        for (const l of livros) {
          if (l.id === pasta || !comArquivo.has(l.id) || l.pdf || (await this.eLivroPublico(l.id)) || (await this.repo.lerConfigValor(`pdf:${l.id}`)) === 'ok') continue;
          if ((await this.hashLocal(l.id)) === meta.sha256) {
            igual = l;
            break;
          }
        }
        if (igual) {
          await this.repo.salvarLivro({ ...igual, pdf: pasta });
          await this.repo.gravarConfigValor(`pdf:${igual.id}`, 'ok');
          novos++; // a estante precisa ser redesenhada (o cartão duplicado some)
          continue;
        }
      }
      if (jaLigado || livros.some((l) => l.id === pasta)) continue;
      const criado = meta.criadoEm && !Number.isNaN(Date.parse(meta.criadoEm)) ? new Date(meta.criadoEm).toISOString() : new Date().toISOString();
      await this.repo.salvarLivro({ id: pasta, titulo: meta.titulo, autor: meta.autor ?? meta.subtitulo ?? '', paginas: meta.paginas, capitulos: [], adicionadoEm: criado });
      novos++;
    }
    return novos;
  }

  /** Sobe os PDFs que estão neste aparelho e ainda não estão no repositório. Devolve avisos legíveis. */
  async enviarPendentes(): Promise<{ enviados: number; avisos: string[] }> {
    const avisos: string[] = [];
    let enviados = 0;
    const comArquivo = await this.repo.livrosComArquivo();
    for (const livro of await this.repo.livros()) {
      if (!comArquivo.has(livro.id) || !idSeguro(livro.id) || livro.pdf || (await this.eLivroPublico(livro.id))) continue;
      const chave = `pdf:${livro.id}`;
      const marca = await this.repo.lerConfigValor(chave);
      if (marca === 'ok') continue;
      if (typeof marca === 'string' && marca.startsWith('grande:')) {
        avisos.push(`«${livro.titulo}» tem ${marca.slice(7)} MB: acima de 90 MB, o PDF ficou só neste aparelho.`);
        continue;
      }
      if (await this.metaRemota(livro.id)) {
        await this.repo.gravarConfigValor(chave, 'ok');
        continue;
      }
      const dados = await this.repo.arquivo(livro.id);
      if (!dados) continue;
      if (dados.byteLength > LIMITE_PDF) {
        const mb = (dados.byteLength / 1048576).toFixed(0);
        await this.repo.gravarConfigValor(chave, `grande:${mb}`);
        avisos.push(`«${livro.titulo}» tem ${mb} MB: acima de 90 MB, o PDF ficou só neste aparelho.`);
        continue;
      }
      await this.cliente.garantirPrivado();
      const sha256 = (await this.hashLocal(livro.id)) ?? (await sha256Hex(dados));
      const existente = await this.cliente.ler(ArquivosGitHub.caminhoPdf(livro.id)).catch(() => null);
      // se um envio anterior parou no meio, o PDF já pode existir sem o meta.json: substitui usando o sha dele
      await this.cliente.gravar(ArquivosGitHub.caminhoPdf(livro.id), new Uint8Array(dados), `Estante: PDF de ${livro.id}`, existente?.sha);
      const meta: MetaPdf = { id: livro.id, titulo: livro.titulo, paginas: livro.paginas, tamanho: dados.byteLength, bytes: dados.byteLength, sha256, enviadoEm: new Date().toISOString(), enviadoPor: this.repo.dispositivo };
      const atualMeta = await this.cliente.ler(ArquivosGitHub.caminhoMeta(livro.id));
      await this.cliente.gravar(ArquivosGitHub.caminhoMeta(livro.id), JSON.stringify(meta, null, 2) + '\n', `Estante: meta de ${livro.id}`, atualMeta?.sha);
      await this.repo.gravarConfigValor(chave, 'ok');
      enviados++;
    }
    return { enviados, avisos };
  }

  /** Baixa o PDF de um livro (da pasta dele no repositório) e confere tamanho e sha256 com o meta.json. */
  async baixar(id: string, progresso?: (lidos: number, total: number) => void): Promise<ArrayBuffer> {
    const livro = await this.repo.livro(id);
    const pasta = livro?.pdf ?? id;
    // o mesmo arquivo já pode estar aqui sob o id da pasta (ex.: baixado antes de o aparelho saber que são o mesmo livro)
    if (pasta !== id) {
      const local = await this.repo.arquivo(pasta);
      if (local) return local;
    }
    const meta = await this.metaRemota(pasta);
    if (!meta) throw new ErroSync('repositorio', 'O PDF deste livro ainda não foi enviado ao repositório. No aparelho onde você o adicionou, abra a Estante com internet e espere "Em dia"; depois tente de novo.');
    const bytes = await this.cliente.lerBytes(ArquivosGitHub.caminhoPdf(pasta), progresso);
    if (bytes.byteLength !== tamanhoDe(meta) || (await sha256Hex(bytes)) !== meta.sha256) {
      throw new ErroSync('resposta', 'O PDF baixado não confere com o original (tamanho ou sha256 diferente). Tente de novo.');
    }
    await this.repo.gravarConfigValor(`pdf:${id}`, 'ok');
    return bytes;
  }
}

/* ---------------- motor ---------------- */

export interface ResultadoMotor extends ResultadoSync {
  avisos: string[];
}

export interface Motor {
  sincronizar(): Promise<ResultadoMotor>;
  baixarPdf?(livroId: string, progresso?: (lidos: number, total: number) => void): Promise<ArrayBuffer>;
}

export class MotorGitHub implements Motor {
  private readonly cliente: ClienteGitHub;
  private readonly arquivos: ArquivosGitHub;

  constructor(
    private readonly repo: Repositorio,
    cfg: ConfigGitHub,
    buscar?: Buscar,
  ) {
    this.cliente = new ClienteGitHub(cfg, buscar);
    this.arquivos = new ArquivosGitHub(this.cliente, repo);
    this.perfil = cfg.perfil;
  }
  private readonly perfil: string;

  async sincronizar(): Promise<ResultadoMotor> {
    // 1º o estado (o outro aparelho já vê o livro), 2º os PDFs que faltam subir
    const r = await new Sincronizador(this.repo, transporteGitHub(this.cliente, this.perfil)).sincronizar();
    const novos = await this.arquivos.descobrirCatalogo();
    const { avisos } = await this.arquivos.enviarPendentes();
    return { ...r, alterados: r.alterados + novos, avisos };
  }

  baixarPdf(livroId: string, progresso?: (lidos: number, total: number) => void): Promise<ArrayBuffer> {
    return this.arquivos.baixar(livroId, progresso);
  }

  /** Conecta: identifica a conta, monta "dono/estante-biblioteca" e confere que é privado e gravável. */
  static async conectar(token: string, opcoes: { repo?: string; ramo?: string; perfil?: string } = {}, buscar?: Buscar): Promise<ConfigGitHub> {
    const perfil = opcoes.perfil || 'principal';
    if (!validarPerfil(perfil)) throw new ErroSync('repositorio', 'Perfil inválido: use letras minúsculas, números, - ou _.');
    let repo = opcoes.repo?.trim() ?? '';
    if (repo && !validarRepo(repo)) throw new ErroSync('repositorio', 'Repositório inválido. Use o formato dono/nome.');
    if (!repo) {
      const login = await new ClienteGitHub({ token, repo: 'x/x' }, buscar).usuario();
      repo = `${login}/${REPO_PADRAO}`;
    }
    const cfg: ConfigGitHub = { tipo: 'github', token, repo, perfil, ...(opcoes.ramo ? { ramo: opcoes.ramo } : {}) };
    await new ClienteGitHub(cfg, buscar).verificarRepositorio();
    return cfg;
  }
}

