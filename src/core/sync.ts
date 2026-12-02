/**
 * Núcleo da sincronização: registros com versão por campo e mesclagem determinística.
 * Puro, sem DOM, sem rede, sem banco.
 */
import { ehCor, limparNota } from './marcas';
import type { Capitulo, Livro, Marca, Nota, Posicao } from './tipos';

export type TipoRegistro = 'livro' | 'posicao' | 'nota' | 'marca';
export const TIPOS: readonly TipoRegistro[] = ['livro', 'posicao', 'nota', 'marca'];

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

/** Um campo versionado: `t` é o relógio do aparelho que escreveu, `d` o id desse aparelho. */
export interface CampoVersionado {
  valor: Json;
  t: number;
  d: string;
}

export interface Registro {
  tipo: TipoRegistro;
  id: string;
  campos: Record<string, CampoVersionado>;
}

/** Só a versão (sem o valor): é o que o aparelho guarda ao lado dos dados que já tem. */
export interface Versao {
  t: number;
  d: string;
}

/** Campos permitidos por tipo. Nada fora desta lista entra nem sai. */
export const CAMPOS: Record<TipoRegistro, readonly string[]> = {
  livro: ['titulo', 'autor', 'paginas', 'capitulos', 'adicionadoEm', 'pdf', 'apagado'],
  posicao: ['pos', 'apagado'],
  nota: ['livroId', 'pagina', 'trecho', 'texto', 'criadoEm', 'apagado'],
  marca: ['livroId', 'pagina', 'cor', 'area', 'trecho', 'nota', 'criadoEm', 'apagado'],
};

/** Ordem total das versões: maior t vence; empate decide o id do aparelho (texto). */
export function comparar(a: Versao, b: Versao): number {
  if (a.t !== b.t) return a.t < b.t ? -1 : 1;
  if (a.d !== b.d) return a.d < b.d ? -1 : 1;
  return 0;
}

const igual = (a: Json, b: Json) => JSON.stringify(a) === JSON.stringify(b);

/**
 * União de dois registros do mesmo (tipo, id): para cada campo, vale a versão maior.
 * Comutativa, associativa e idempotente: a ordem em que se mescla não muda o resultado.
 * Se as versões forem idênticas mas os valores diferirem (não deveria acontecer), vence o valor de menor JSON,
 * só para o resultado continuar determinístico.
 */
export function mesclar(a: Registro | null, b: Registro | null): Registro {
  if (!a && !b) throw new Error('mesclar precisa de ao menos um registro');
  const base = (a ?? b)!;
  const campos: Record<string, CampoVersionado> = {};
  for (const nome of new Set([...Object.keys(a?.campos ?? {}), ...Object.keys(b?.campos ?? {})])) {
    const x = a?.campos[nome];
    const y = b?.campos[nome];
    if (!x) campos[nome] = y!;
    else if (!y) campos[nome] = x;
    else {
      const c = comparar(x, y);
      if (c > 0) campos[nome] = x;
      else if (c < 0) campos[nome] = y;
      else campos[nome] = JSON.stringify(x.valor) <= JSON.stringify(y.valor) ? x : y;
    }
  }
  return { tipo: base.tipo, id: base.id, campos };
}

export function registrosIguais(a: Registro, b: Registro): boolean {
  const ka = Object.keys(a.campos).sort();
  const kb = Object.keys(b.campos).sort();
  if (ka.join('|') !== kb.join('|')) return false;
  return ka.every((k) => {
    const x = a.campos[k]!;
    const y = b.campos[k]!;
    return x.t === y.t && x.d === y.d && igual(x.valor, y.valor);
  });
}

/** O registro está apagado se o campo `apagado` vencedor for true. */
export const estaApagado = (r: Registro): boolean => r.campos.apagado?.valor === true;

/** A versão local cobre a remota? (nenhum campo da remota é mais novo ou ausente aqui) */
export function remotaCobreLocal(local: Record<string, Versao>, remota: Registro): boolean {
  return Object.keys(local).every((nome) => {
    const r = remota.campos[nome];
    return !!r && comparar(local[nome]!, r) <= 0;
  });
}

/* ---------- dados ⇄ campos ---------- */

type Valor = Livro | Posicao | Nota | Marca;

/** Campos sincronizáveis de um dado local (sem `apagado`). */
export function camposDe(tipo: TipoRegistro, v: Valor): Record<string, Json> {
  switch (tipo) {
    case 'livro': {
      const l = v as Livro;
      return { titulo: l.titulo, autor: l.autor, paginas: l.paginas, capitulos: l.capitulos as unknown as Json, adicionadoEm: l.adicionadoEm, ...(l.pdf ? { pdf: l.pdf } : {}) };
    }
    case 'posicao': {
      const p = v as Posicao;
      return { pos: { pagina: p.pagina, deslocamento: p.deslocamento } };
    }
    case 'nota': {
      const n = v as Nota;
      return { livroId: n.livroId, pagina: n.pagina, trecho: n.trecho, texto: n.texto, criadoEm: n.criadoEm };
    }
    case 'marca': {
      const m = v as Marca;
      return {
        livroId: m.livroId,
        pagina: m.pagina,
        cor: m.cor,
        area: { x: m.x, y: m.y, w: m.w, h: m.h },
        trecho: m.trecho,
        nota: m.nota,
        criadoEm: m.criadoEm,
      };
    }
  }
}

const ehTexto = (x: unknown): x is string => typeof x === 'string';
const ehNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const ehObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const textoOuNull = (x: unknown): string | null => (ehTexto(x) ? x : null);
const isoOuAgora = (x: unknown, t: number): string => (ehTexto(x) && !Number.isNaN(Date.parse(x)) ? x : new Date(t).toISOString());

/**
 * Valor local a partir de um registro mesclado. Devolve null se faltar campo essencial ou ele for inválido
 * (dado vindo de fora nunca é confiado às cegas). `t` = relógio do campo mais novo, usado nas datas.
 */
export function valorDe(r: Registro): Valor | null {
  const c = (nome: string): unknown => r.campos[nome]?.valor;
  const tMax = Math.max(0, ...Object.values(r.campos).map((x) => x.t));
  switch (r.tipo) {
    case 'livro': {
      if (!ehTexto(c('titulo')) || !ehNum(c('paginas')) || (c('paginas') as number) < 1) return null;
      const caps = Array.isArray(c('capitulos')) ? (c('capitulos') as unknown[]) : [];
      const capitulos: Capitulo[] = caps.flatMap((x) => {
        if (!ehObj(x) || !ehTexto(x.titulo) || !ehNum(x.pagina)) return [];
        return [ehNum(x.fim) ? { titulo: x.titulo, pagina: x.pagina, fim: x.fim } : { titulo: x.titulo, pagina: x.pagina }];
      });
      return { id: r.id, titulo: c('titulo') as string, autor: textoOuNull(c('autor')) ?? '', paginas: c('paginas') as number, capitulos, adicionadoEm: isoOuAgora(c('adicionadoEm'), tMax), ...(ehTexto(c('pdf')) && /^[A-Za-z0-9_-]{1,80}$/.test(c('pdf') as string) ? { pdf: c('pdf') as string } : {}) };
    }
    case 'posicao': {
      const pos = c('pos');
      if (!ehObj(pos) || !ehNum(pos.pagina) || !ehNum(pos.deslocamento)) return null;
      return { livroId: r.id, pagina: pos.pagina, deslocamento: pos.deslocamento, atualizadoEm: new Date(tMax).toISOString() };
    }
    case 'nota': {
      if (!ehTexto(c('livroId')) || !ehNum(c('pagina')) || !ehTexto(c('texto')) || (c('texto') as string).trim() === '') return null;
      const criado = isoOuAgora(c('criadoEm'), tMax);
      return { id: r.id, livroId: c('livroId') as string, pagina: c('pagina') as number, trecho: textoOuNull(c('trecho')), texto: c('texto') as string, criadoEm: criado, atualizadoEm: new Date(Math.max(tMax, Date.parse(criado))).toISOString() };
    }
    case 'marca': {
      const a = c('area');
      if (!ehTexto(c('livroId')) || !ehNum(c('pagina')) || !ehCor(c('cor')) || !ehObj(a) || ![a.x, a.y, a.w, a.h].every(ehNum)) return null;
      return {
        id: r.id,
        livroId: c('livroId') as string,
        pagina: c('pagina') as number,
        cor: c('cor') as Marca['cor'],
        x: a.x as number,
        y: a.y as number,
        w: a.w as number,
        h: a.h as number,
        trecho: textoOuNull(c('trecho')),
        nota: limparNota(c('nota')),
        criadoEm: isoOuAgora(c('criadoEm'), tMax),
      };
    }
  }
}

/* ---------- relógio ---------- */

/**
 * Relógio lógico híbrido: segue o relógio do aparelho, mas nunca repete nem anda para trás,
 * e avança ao ver um `t` maior vindo de fora (assim uma edição feita depois de receber algo novo
 * sempre vence, mesmo que o relógio deste aparelho esteja atrasado).
 */
export class Relogio {
  private ultimo = 0;
  constructor(private readonly agora: () => number = () => Date.now()) {}
  proximo(): number {
    this.ultimo = Math.max(this.agora(), this.ultimo + 1);
    return this.ultimo;
  }
  ver(t: number): void {
    if (Number.isFinite(t) && t > this.ultimo) this.ultimo = t;
  }
}

/** Confere a forma de um registro vindo da rede. Devolve o registro limpo ou um texto de erro. */
export function validarRegistro(x: unknown): { ok: true; registro: Registro } | { ok: false; erro: string } {
  if (!ehObj(x)) return { ok: false, erro: 'registro não é objeto' };
  if (!TIPOS.includes(x.tipo as TipoRegistro)) return { ok: false, erro: 'tipo inválido' };
  if (!ehTexto(x.id) || x.id === '' || x.id.length > 200) return { ok: false, erro: 'id inválido' };
  if (!ehObj(x.campos)) return { ok: false, erro: 'campos inválidos' };
  const tipo = x.tipo as TipoRegistro;
  const campos: Record<string, CampoVersionado> = {};
  for (const [nome, cv] of Object.entries(x.campos)) {
    if (!CAMPOS[tipo].includes(nome)) return { ok: false, erro: `campo não permitido: ${nome}` };
    if (!ehObj(cv) || !ehNum(cv.t) || cv.t < 0 || !ehTexto(cv.d) || cv.d === '' || cv.d.length > 64 || !('valor' in cv)) return { ok: false, erro: `campo mal formado: ${nome}` };
    if (JSON.stringify(cv.valor).length > 200_000) return { ok: false, erro: `campo grande demais: ${nome}` };
    campos[nome] = { valor: cv.valor as Json, t: cv.t, d: cv.d };
  }
  return { ok: true, registro: { tipo, id: x.id, campos } };
}
