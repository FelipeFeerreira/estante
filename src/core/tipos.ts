/** Um capítulo é um marcador: título + página (1-based) onde começa. */
export interface Capitulo {
  titulo: string;
  pagina: number;
}

export interface Livro {
  id: string;
  titulo: string;
  autor: string;
  paginas: number;
  capitulos: Capitulo[];
  adicionadoEm: string; // ISO
}

/** Posição de leitura: página (1-based) e fração (0..1) da altura da página já rolada. */
export interface Posicao {
  livroId: string;
  pagina: number;
  deslocamento: number;
  atualizadoEm: string; // ISO
}

export interface Nota {
  id: string;
  livroId: string;
  pagina: number;
  /** Texto selecionado no PDF, se a nota foi feita sobre um trecho. */
  trecho: string | null;
  texto: string;
  criadoEm: string; // ISO
  atualizadoEm: string; // ISO
}
