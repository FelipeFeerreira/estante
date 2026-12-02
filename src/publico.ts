/**
 * Livro padrão de DOMÍNIO PÚBLICO, servido aberto (sem código, sem conta).
 * Os arquivos ficam no repositório público do app, pasta `livros-publicos/`, e são lidos por uma lista de
 * endereços tentados em ordem. Nenhum segredo aqui: é só o endereço de um arquivo público.
 */
import type { Repositorio } from './store/db';
import { sha256Hex } from './sync/github';

export interface MetaPublica {
  id: string;
  titulo: string;
  autor: string;
  traducao?: string;
  paginas: number;
  bytes: number;
  sha256: string;
  idioma?: string;
  licenca: string;
  fonte: string;
  padrao?: boolean;
}

const REPO_PUBLICO = 'FelipeFeerreira/estante';
const PASTA = 'livros-publicos';
const PREFIXO_CONFIG = 'publico:';

/** Meta embutida: a estante mostra o livro mesmo sem internet na primeira vez. O meta.json do repositório a atualiza. */
export const PADRAO_EMBUTIDO: MetaPublica = {
  id: 'divina-comedia',
  titulo: 'A Divina Comédia',
  autor: 'Dante Alighieri',
  traducao: 'José Pedro Xavier Pinheiro (1822–1882)',
  paginas: 788,
  bytes: 1797156,
  sha256: 'ce38fdedba280781270c4affe4ed8dbabd691c8bc7ef7377d9327833d315684f',
  idioma: 'pt',
  licenca: 'Domínio público (Public Domain Mark 1.0)',
  fonte: 'https://archive.org/details/divinaComediaDante',
  padrao: true,
};
/** Ids de livros públicos que o app procura no repositório para atualizar a meta. */
const PADROES = [PADRAO_EMBUTIDO.id];

/** O livro público ganha id próprio para nunca colidir com uma pasta de mesmo nome no repositório privado. */
export const idLocalPublico = (idMeta: string): string => `publico-${idMeta}`;
export const chaveConfigPublico = (idLocal: string): string => `${PREFIXO_CONFIG}${idLocal}`;

interface Fonte {
  url: string;
  accept?: string;
}

/** Ordem: jsDelivr (CDN), API do GitHub (conteúdo bruto), raw.githubusercontent. */
export function fontesDe(arquivo: string): Fonte[] {
  const caminho = `${PASTA}/${arquivo}`;
  return [
    { url: `https://cdn.jsdelivr.net/gh/${REPO_PUBLICO}@main/${caminho}` },
    { url: `https://api.github.com/repos/${REPO_PUBLICO}/contents/${caminho}`, accept: 'application/vnd.github.raw' },
    { url: `https://raw.githubusercontent.com/${REPO_PUBLICO}/main/${caminho}` },
  ];
}

export function validarMetaPublica(x: unknown): MetaPublica | null {
  if (!x || typeof x !== 'object') return null;
  const m = x as Record<string, unknown>;
  const txt = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
  if (!txt(m.id) || !/^[A-Za-z0-9_-]{1,60}$/.test(m.id) || !txt(m.titulo) || typeof m.paginas !== 'number' || m.paginas < 1 || typeof m.bytes !== 'number' || m.bytes < 1) return null;
  if (!txt(m.sha256) || !/^[0-9a-f]{64}$/.test(m.sha256)) return null;
  return {
    id: m.id,
    titulo: m.titulo,
    autor: typeof m.autor === 'string' ? m.autor : '',
    ...(txt(m.traducao) ? { traducao: m.traducao } : {}),
    paginas: m.paginas,
    bytes: m.bytes,
    sha256: m.sha256,
    ...(txt(m.idioma) ? { idioma: m.idioma } : {}),
    licenca: txt(m.licenca) ? m.licenca : 'Domínio público',
    fonte: txt(m.fonte) ? m.fonte : '',
    padrao: m.padrao === true,
  };
}

export class ErroPublico extends Error {
  constructor(
    readonly tipo: 'rede' | 'divergente',
    mensagem: string,
  ) {
    super(mensagem);
  }
}

type Buscar = typeof fetch;
const doGlobal: Buscar = (...a) => fetch(...a);

/** Nome curto da tradução, sem as datas: "José Pedro Xavier Pinheiro (1822–1882)" → "José Pedro Xavier Pinheiro". */
export const traducaoCurta = (m: MetaPublica): string => (m.traducao ?? '').replace(/\s*\(.*\)\s*$/, '');

export function lerMetaGuardada(texto: string | number | undefined): MetaPublica | null {
  if (typeof texto !== 'string') return null;
  try {
    return validarMetaPublica(JSON.parse(texto));
  } catch {
    return null;
  }
}

/** Lê o meta.json atual do repositório (primeira fonte que responder). `null` se nenhuma responder. */
export async function lerMetaRemota(id: string, buscar: Buscar = doGlobal): Promise<MetaPublica | null> {
  for (const f of fontesDe(`${id}.meta.json`)) {
    try {
      const r = await buscar(f.url, { headers: f.accept ? { Accept: f.accept } : undefined, cache: 'no-store' });
      if (!r.ok) continue;
      const m = validarMetaPublica(await r.json());
      if (m && m.id === id) return m;
    } catch {
      /* tenta a próxima fonte */
    }
  }
  return null;
}

/**
 * Baixa o PDF tentando as fontes em ordem. Só aceita conteúdo cujo tamanho e sha256 batem com o meta;
 * conteúdo divergente (cache velho da CDN, por exemplo) conta como falha daquela fonte e passa à próxima.
 */
export async function baixarPdfPublico(meta: MetaPublica, progresso?: (lidos: number, total: number) => void, buscar: Buscar = doGlobal): Promise<ArrayBuffer> {
  let divergiu = false;
  for (const f of fontesDe(`${meta.id}.pdf`)) {
    try {
      const r = await buscar(f.url, { headers: f.accept ? { Accept: f.accept } : undefined, cache: 'no-store' });
      if (!r.ok) continue;
      const partes: Uint8Array[] = [];
      let lidos = 0;
      if (r.body) {
        const leitor = r.body.getReader();
        for (;;) {
          const { done, value } = await leitor.read();
          if (done) break;
          partes.push(value);
          lidos += value.length;
          progresso?.(lidos, Math.max(meta.bytes, lidos));
        }
      } else {
        const b = new Uint8Array(await r.arrayBuffer());
        partes.push(b);
        lidos = b.length;
        progresso?.(lidos, lidos);
      }
      const saida = new Uint8Array(lidos);
      let pos = 0;
      for (const p of partes) {
        saida.set(p, pos);
        pos += p.length;
      }
      if (saida.length === meta.bytes && (await sha256Hex(saida)) === meta.sha256) return saida.buffer;
      divergiu = true;
    } catch {
      /* tenta a próxima fonte */
    }
  }
  if (divergiu) throw new ErroPublico('divergente', 'O arquivo baixado não confere com o original (tamanho ou sha256 diferente) e foi recusado. Tente de novo mais tarde.');
  throw new ErroPublico('rede', 'Não consegui baixar o livro. Ele precisa de internet só uma vez: depois fica salvo no aparelho. Confira a conexão e tente de novo.');
}

/** Garante, sem rede, que os livros públicos embutidos estão na estante (e a meta guardada). */
export async function garantirLivrosPublicos(repo: Repositorio): Promise<void> {
  const m = PADRAO_EMBUTIDO;
  const id = idLocalPublico(m.id);
  if (typeof (await repo.lerConfigValor(chaveConfigPublico(id))) !== 'string') await repo.gravarConfigValor(chaveConfigPublico(id), JSON.stringify(m));
  if (!(await repo.livro(id))) {
    await repo.salvarLivro({ id, titulo: m.titulo, autor: m.autor, paginas: m.paginas, capitulos: [], adicionadoEm: '2026-12-02T00:00:00.000Z' });
  }
}

/**
 * Em segundo plano: lê o meta.json do repositório (que pode ser modificado) e atualiza título, autor, páginas e
 * sha256 esperado. Um PDF já baixado não é trocado. Devolve se algo mudou na estante.
 */
export async function atualizarPadroes(repo: Repositorio, buscar: Buscar = doGlobal): Promise<boolean> {
  let mudou = false;
  for (const idMeta of PADROES) {
    const nova = await lerMetaRemota(idMeta, buscar);
    if (!nova) continue;
    const id = idLocalPublico(idMeta);
    if ((await repo.arquivo(id)) !== undefined) continue;
    const atual = lerMetaGuardada(await repo.lerConfigValor(chaveConfigPublico(id)));
    if (JSON.stringify(atual) !== JSON.stringify(nova)) {
      await repo.gravarConfigValor(chaveConfigPublico(id), JSON.stringify(nova));
      mudou = true;
    }
    const livro = await repo.livro(id);
    if (livro && (livro.titulo !== nova.titulo || livro.autor !== nova.autor || livro.paginas !== nova.paginas)) {
      await repo.salvarLivro({ ...livro, titulo: nova.titulo, autor: nova.autor, paginas: nova.paginas });
      mudou = true;
    }
  }
  return mudou;
}
