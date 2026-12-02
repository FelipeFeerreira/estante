import type { Capitulo } from './tipos';

/** Ordena por página, remove título vazio e página inválida; mantém o primeiro de cada (página,título). */
export function limparCapitulos(lista: readonly Capitulo[], totalPaginas: number): Capitulo[] {
  const visto = new Set<string>();
  return lista
    .map((c) => ({ titulo: String(c.titulo ?? '').trim(), pagina: Math.floor(Number(c.pagina)) }))
    .filter((c) => c.titulo !== '' && Number.isFinite(c.pagina) && c.pagina >= 1 && c.pagina <= totalPaginas)
    .sort((a, b) => a.pagina - b.pagina)
    .filter((c) => {
      const k = `${c.pagina}|${c.titulo}`;
      if (visto.has(k)) return false;
      visto.add(k);
      return true;
    });
}

/** Capítulo em que a página está: o último que começou nela ou antes. null se nenhum começou ainda. */
export function capituloDaPagina(capitulos: readonly Capitulo[], pagina: number): Capitulo | null {
  let achado: Capitulo | null = null;
  for (const c of capitulos) {
    if (c.pagina <= pagina) achado = c;
    else break;
  }
  return achado;
}

export function adicionarCapitulo(capitulos: readonly Capitulo[], novo: Capitulo, totalPaginas: number): Capitulo[] {
  return limparCapitulos([...capitulos, novo], totalPaginas);
}

export function removerCapitulo(capitulos: readonly Capitulo[], alvo: Capitulo): Capitulo[] {
  return capitulos.filter((c) => !(c.pagina === alvo.pagina && c.titulo === alvo.titulo));
}
