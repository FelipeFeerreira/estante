import type { Nota } from './tipos';

export interface NovaNota {
  livroId: string;
  pagina: number;
  texto: string;
  trecho?: string | null;
}

let contador = 0;
export function novoId(prefixo: string): string {
  const aleatorio =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${(contador++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return `${prefixo}-${aleatorio}`;
}

/** Cria uma nota. Texto vazio é erro: nota sem texto não é nota. */
export function criarNota(entrada: NovaNota, totalPaginas: number, agora: Date = new Date(), id: string = novoId('n')): Nota {
  const texto = entrada.texto.trim();
  if (texto === '') throw new Error('A nota precisa de texto.');
  const pagina = Math.min(Math.max(1, Math.floor(entrada.pagina) || 1), Math.max(1, totalPaginas));
  const trecho = entrada.trecho?.replace(/\s+/g, ' ').trim() || null;
  const iso = agora.toISOString();
  return { id, livroId: entrada.livroId, pagina, trecho, texto, criadoEm: iso, atualizadoEm: iso };
}

export function editarNota(nota: Nota, texto: string, agora: Date = new Date()): Nota {
  const limpo = texto.trim();
  if (limpo === '') throw new Error('A nota precisa de texto.');
  return { ...nota, texto: limpo, atualizadoEm: agora.toISOString() };
}

/** Ordem de leitura: página, depois data de criação, depois id (estável). */
export function ordenarNotas(notas: readonly Nota[]): Nota[] {
  return [...notas].sort(
    (a, b) => a.pagina - b.pagina || a.criadoEm.localeCompare(b.criadoEm) || a.id.localeCompare(b.id),
  );
}
