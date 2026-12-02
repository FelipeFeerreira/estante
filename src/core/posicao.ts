import type { Posicao } from './tipos';

const ehNumero = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/**
 * Ajusta uma posição vinda de fora (disco, rolagem) para valores válidos.
 * Página fora do livro vai para o limite; deslocamento fora de 0..1 também.
 * Valor ilegível volta ao começo (página 1, 0) em vez de inventar posição.
 */
export function normalizarPosicao(
  entrada: { pagina?: unknown; deslocamento?: unknown },
  totalPaginas: number,
): { pagina: number; deslocamento: number } {
  const total = Math.max(1, Math.floor(totalPaginas) || 1);
  const pagina = ehNumero(entrada.pagina) ? Math.min(total, Math.max(1, Math.floor(entrada.pagina))) : 1;
  const deslocamento = ehNumero(entrada.deslocamento) ? Math.min(1, Math.max(0, entrada.deslocamento)) : 0;
  return { pagina, deslocamento };
}

export function criarPosicao(
  livroId: string,
  entrada: { pagina: number; deslocamento: number },
  totalPaginas: number,
  agora: Date = new Date(),
): Posicao {
  return { livroId, ...normalizarPosicao(entrada, totalPaginas), atualizadoEm: agora.toISOString() };
}

/** Progresso 0..100 (inteiro) a partir da posição. Último pedaço da última página = 100. */
export function percentualLido(pos: { pagina: number; deslocamento: number }, totalPaginas: number): number {
  const total = Math.max(1, Math.floor(totalPaginas) || 1);
  const n = normalizarPosicao(pos, total);
  return Math.min(100, Math.round(((n.pagina - 1 + n.deslocamento) / total) * 100));
}

/** Converte (página, fração) em pixels de rolagem, dada a altura de cada página e o espaço entre elas. */
export function posicaoParaRolagem(
  pos: { pagina: number; deslocamento: number },
  alturas: readonly number[],
  espaco: number,
): number {
  const n = normalizarPosicao(pos, alturas.length);
  let y = 0;
  for (let i = 0; i < n.pagina - 1; i++) y += (alturas[i] ?? 0) + espaco;
  return y + n.deslocamento * (alturas[n.pagina - 1] ?? 0);
}

/** Inverso de posicaoParaRolagem: qual página e fração estão no topo da janela. */
export function rolagemParaPosicao(
  rolagem: number,
  alturas: readonly number[],
  espaco: number,
): { pagina: number; deslocamento: number } {
  let topo = 0;
  for (let i = 0; i < alturas.length; i++) {
    const h = alturas[i] ?? 0;
    if (rolagem < topo + h + espaco || i === alturas.length - 1) {
      const frac = h > 0 ? (rolagem - topo) / h : 0;
      return normalizarPosicao({ pagina: i + 1, deslocamento: frac }, alturas.length);
    }
    topo += h + espaco;
  }
  return { pagina: 1, deslocamento: 0 };
}
