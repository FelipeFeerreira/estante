import { novoId } from './notas';
import type { CorMarca, Marca, Retangulo } from './tipos';

export const CORES: readonly { id: CorMarca; nome: string; hex: string }[] = [
  { id: 'amarelo', nome: 'Amarelo', hex: '#ffd93b' },
  { id: 'verde', nome: 'Verde', hex: '#5ed36e' },
  { id: 'azul', nome: 'Azul', hex: '#4aa8ff' },
  { id: 'rosa', nome: 'Rosa', hex: '#ff6fae' },
  { id: 'laranja', nome: 'Laranja', hex: '#ff9a3c' },
];

export const ehCor = (x: unknown): x is CorMarca => CORES.some((c) => c.id === x);

/** Menor marca aceita, em % da página: evita criar marca por um toque sem querer. */
export const MINIMO_PCT = 1;

const limitar = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const arredondar = (n: number) => Math.round(n * 100) / 100;

/**
 * Retângulo de um arrasto entre dois pontos (em pixels, relativos ao canto da página),
 * convertido para % da página. Aceita arrasto em qualquer direção e limita ao quadro da página.
 * Devolve null se o retângulo for menor que MINIMO_PCT em largura ou altura.
 */
export function retanguloDeArrasto(
  a: { x: number; y: number },
  b: { x: number; y: number },
  larguraPx: number,
  alturaPx: number,
): Retangulo | null {
  if (!(larguraPx > 0) || !(alturaPx > 0)) return null;
  const x1 = limitar((Math.min(a.x, b.x) / larguraPx) * 100, 0, 100);
  const x2 = limitar((Math.max(a.x, b.x) / larguraPx) * 100, 0, 100);
  const y1 = limitar((Math.min(a.y, b.y) / alturaPx) * 100, 0, 100);
  const y2 = limitar((Math.max(a.y, b.y) / alturaPx) * 100, 0, 100);
  const w = x2 - x1;
  const h = y2 - y1;
  if (!(w >= MINIMO_PCT) || !(h >= MINIMO_PCT)) return null;
  return { x: arredondar(x1), y: arredondar(y1), w: arredondar(w), h: arredondar(h) };
}

/** O contrário: onde desenhar o retângulo (em px) numa página de tamanho dado. */
export function retanguloEmPixels(r: Retangulo, larguraPx: number, alturaPx: number) {
  return {
    left: (r.x / 100) * larguraPx,
    top: (r.y / 100) * alturaPx,
    width: (r.w / 100) * larguraPx,
    height: (r.h / 100) * alturaPx,
  };
}

/** Retângulo de um bloco de pixels (caixa de uma seleção de texto) dentro da página, em %. */
export function retanguloDeCaixa(
  caixa: { left: number; top: number; width: number; height: number },
  pagina: { left: number; top: number; width: number; height: number },
): Retangulo | null {
  return retanguloDeArrasto(
    { x: caixa.left - pagina.left, y: caixa.top - pagina.top },
    { x: caixa.left - pagina.left + caixa.width, y: caixa.top - pagina.top + caixa.height },
    pagina.width,
    pagina.height,
  );
}

export function criarMarca(
  entrada: { livroId: string; pagina: number; cor: CorMarca; retangulo: Retangulo; trecho?: string | null; nota?: string | null },
  totalPaginas: number,
  agora: Date = new Date(),
  id: string = novoId('m'),
): Marca {
  if (!ehCor(entrada.cor)) throw new Error('Cor inválida.');
  const r = entrada.retangulo;
  const ok = [r.x, r.y, r.w, r.h].every(Number.isFinite) && r.w >= MINIMO_PCT && r.h >= MINIMO_PCT &&
    r.x >= 0 && r.y >= 0 && r.x + r.w <= 100.01 && r.y + r.h <= 100.01;
  if (!ok) throw new Error('Retângulo fora da página.');
  const pagina = Math.floor(entrada.pagina);
  if (!(pagina >= 1 && pagina <= totalPaginas)) throw new Error('Página fora do livro.');
  const trecho = entrada.trecho?.replace(/\s+/g, ' ').trim() || null;
  return { id, livroId: entrada.livroId, pagina, cor: entrada.cor, x: r.x, y: r.y, w: r.w, h: r.h, trecho, nota: limparNota(entrada.nota), criadoEm: agora.toISOString() };
}

/** Nota opcional: só espaço em branco ou ausente = sem nota (null). Quebras de linha do usuário são mantidas. */
export function limparNota(nota: unknown): string | null {
  if (typeof nota !== 'string') return null;
  const limpa = nota.replace(/\r\n?/g, '\n').trim();
  return limpa === '' ? null : limpa;
}

/**
 * Altera cor e/ou nota de uma marca existente. Posição, página, trecho e data não mudam.
 * `nota: ''` ou `null` tira a nota; `undefined` mantém a que está.
 */
export function alterarMarca(marca: Marca, mudanca: { cor?: CorMarca; nota?: string | null }): Marca {
  if (mudanca.cor !== undefined && !ehCor(mudanca.cor)) throw new Error('Cor inválida.');
  return {
    ...marca,
    cor: mudanca.cor ?? marca.cor,
    nota: mudanca.nota === undefined ? marca.nota : limparNota(mudanca.nota),
  };
}

/** Lista sem a marca de id dado (só ela; nada mais sai junto). */
export function removerMarca(marcas: readonly Marca[], id: string): Marca[] {
  return marcas.filter((m) => m.id !== id);
}

/** Marca lida do banco ou de arquivo antigo: garante o campo `nota` (vazio quando ausente). */
export function normalizarMarca(bruta: Marca | (Omit<Marca, 'nota'> & { nota?: unknown })): Marca {
  return { ...bruta, nota: limparNota(bruta.nota) };
}

export function marcasDaPagina(marcas: readonly Marca[], pagina: number): Marca[] {
  return marcas.filter((m) => m.pagina === pagina);
}

/** Ordem de leitura: página, de cima para baixo, esquerda para direita, depois data. */
export function ordenarMarcas(marcas: readonly Marca[]): Marca[] {
  return [...marcas].sort((a, b) => a.pagina - b.pagina || a.y - b.y || a.x - b.x || a.criadoEm.localeCompare(b.criadoEm) || a.id.localeCompare(b.id));
}

type Caixa = { left: number; top: number; width: number; height: number };

/**
 * Junta as caixas de uma seleção de texto que estão na mesma linha (o navegador devolve uma por trecho),
 * para virar uma marca por linha em vez de dezenas de retalhos.
 */
export function agruparCaixasPorLinha(caixas: readonly Caixa[]): Caixa[] {
  const validas = caixas.filter((c) => c.width > 0 && c.height > 0).sort((a, b) => a.top - b.top || a.left - b.left);
  const linhas: { left: number; top: number; right: number; bottom: number }[] = [];
  for (const c of validas) {
    const centro = c.top + c.height / 2;
    const linha = linhas.find((l) => centro >= l.top && centro <= l.bottom && c.top + c.height > l.top + (l.bottom - l.top) * 0.5);
    if (linha) {
      linha.left = Math.min(linha.left, c.left);
      linha.right = Math.max(linha.right, c.left + c.width);
      linha.top = Math.min(linha.top, c.top);
      linha.bottom = Math.max(linha.bottom, c.top + c.height);
    } else {
      linhas.push({ left: c.left, top: c.top, right: c.left + c.width, bottom: c.top + c.height });
    }
  }
  return linhas.map((l) => ({ left: l.left, top: l.top, width: l.right - l.left, height: l.bottom - l.top }));
}

/** A marca (a de cima, a mais recente) que contém o ponto, dado em % da página. */
export function marcaNoPonto(marcas: readonly Marca[], pagina: number, ponto: { x: number; y: number }): Marca | null {
  const dentro = marcas
    .filter((m) => m.pagina === pagina && ponto.x >= m.x && ponto.x <= m.x + m.w && ponto.y >= m.y && ponto.y <= m.y + m.h)
    .sort((a, b) => a.criadoEm.localeCompare(b.criadoEm));
  return dentro[dentro.length - 1] ?? null;
}
