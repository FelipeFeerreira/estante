import type { Capitulo } from './tipos';

const inteiro = (x: unknown): number => (typeof x === 'string' && x.trim() === '' ? NaN : Math.floor(Number(x)));

export type ResultadoValidacao = { ok: true; capitulo: Capitulo } | { ok: false; erro: string };

/**
 * Valida um capítulo digitado: título preenchido, páginas inteiras, início ≥ 1,
 * fim ≥ início e fim dentro do livro.
 */
export function validarCapitulo(
  entrada: { titulo: unknown; pagina: unknown; fim: unknown },
  totalPaginas: number,
): ResultadoValidacao {
  const titulo = String(entrada.titulo ?? '').replace(/\s+/g, ' ').trim();
  if (titulo === '') return { ok: false, erro: 'Dê um nome ao capítulo.' };
  const pagina = inteiro(entrada.pagina);
  const fim = inteiro(entrada.fim);
  if (!Number.isFinite(pagina) || !Number.isFinite(fim)) return { ok: false, erro: 'Informe a página inicial e a final.' };
  if (pagina < 1 || pagina > totalPaginas) return { ok: false, erro: `A página inicial precisa estar entre 1 e ${totalPaginas}.` };
  if (fim > totalPaginas) return { ok: false, erro: `O livro tem ${totalPaginas} páginas; a página final não pode passar disso.` };
  if (fim < pagina) return { ok: false, erro: 'A página final não pode vir antes da inicial.' };
  return { ok: true, capitulo: { titulo, pagina, fim } };
}

/** Ordena por página, remove título vazio e página inválida; mantém o primeiro de cada (página,título). Preserva `fim` válido. */
export function limparCapitulos(lista: readonly Capitulo[], totalPaginas: number): Capitulo[] {
  const visto = new Set<string>();
  return lista
    .map((c) => {
      const pagina = Math.floor(Number(c.pagina));
      const fim = c.fim === undefined ? NaN : Math.floor(Number(c.fim));
      const base: Capitulo = { titulo: String(c.titulo ?? '').trim(), pagina };
      return Number.isFinite(fim) && fim >= pagina && fim <= totalPaginas ? { ...base, fim } : base;
    })
    .filter((c) => c.titulo !== '' && Number.isFinite(c.pagina) && c.pagina >= 1 && c.pagina <= totalPaginas)
    .sort((a, b) => a.pagina - b.pagina)
    .filter((c) => {
      const k = `${c.pagina}|${c.titulo}`;
      if (visto.has(k)) return false;
      visto.add(k);
      return true;
    });
}

/** Faixa efetiva do capítulo: `fim` guardado, ou até a página anterior ao próximo início, ou o fim do livro. */
export function faixaDoCapitulo(
  capitulos: readonly Capitulo[],
  capitulo: Capitulo,
  totalPaginas: number,
): { inicio: number; fim: number } {
  if (capitulo.fim !== undefined) return { inicio: capitulo.pagina, fim: capitulo.fim };
  const proximos = capitulos.map((c) => c.pagina).filter((p) => p > capitulo.pagina);
  const fim = proximos.length ? Math.min(...proximos) - 1 : totalPaginas;
  return { inicio: capitulo.pagina, fim: Math.max(capitulo.pagina, fim) };
}

/** Capítulo em que a página está: o último que começou nela ou antes e ainda não terminou. null se nenhum. */
export function capituloDaPagina(capitulos: readonly Capitulo[], pagina: number, totalPaginas = Infinity): Capitulo | null {
  let achado: Capitulo | null = null;
  for (const c of capitulos) {
    if (c.pagina > pagina) break;
    if (pagina <= faixaDoCapitulo(capitulos, c, totalPaginas).fim) achado = c;
  }
  return achado;
}

export function adicionarCapitulo(capitulos: readonly Capitulo[], novo: Capitulo, totalPaginas: number): Capitulo[] {
  return limparCapitulos([...capitulos, novo], totalPaginas);
}

export function removerCapitulo(capitulos: readonly Capitulo[], alvo: Capitulo): Capitulo[] {
  return capitulos.filter((c) => !(c.pagina === alvo.pagina && c.titulo === alvo.titulo));
}

/** Troca um capítulo por outro (título e/ou faixa). Quem chama valida antes com validarCapitulo. */
export function editarCapitulo(
  capitulos: readonly Capitulo[],
  antigo: Capitulo,
  novo: Capitulo,
  totalPaginas: number,
): Capitulo[] {
  return limparCapitulos([...removerCapitulo(capitulos, antigo), novo], totalPaginas);
}
