/** Um capítulo é um marcador: título + página (1-based) onde começa. */
export interface Capitulo {
  titulo: string;
  /** Página inicial (1-based). */
  pagina: number;
  /** Página final, inclusive. Sem ela (capítulos vindos do índice do PDF), vai até o início do próximo. */
  fim?: number;
}

export interface Livro {
  id: string;
  titulo: string;
  autor: string;
  paginas: number;
  capitulos: Capitulo[];
  adicionadoEm: string; // ISO
  /** Pasta do PDF no repositório privado quando é outra que `id` (mesmo arquivo, mesmo sha256). */
  pdf?: string;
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

export type CorMarca = 'amarelo' | 'verde' | 'azul' | 'rosa' | 'laranja';

/** Retângulo em % da página (0..100): independe de zoom e do tamanho da tela. */
export interface Retangulo {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Marcação colorida sobre a página. Funciona em PDF escaneado: não depende de texto. */
export interface Marca extends Retangulo {
  id: string;
  livroId: string;
  pagina: number;
  cor: CorMarca;
  /** Texto selecionado, quando a marca nasceu de uma seleção de texto. */
  trecho: string | null;
  /** Anotação do leitor sobre a marca (opcional). null = marca sem nota. */
  nota: string | null;
  criadoEm: string; // ISO
}
