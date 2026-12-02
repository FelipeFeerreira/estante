import { describe, expect, it } from 'vitest';
import { CORES, criarMarca, marcasDaPagina, ordenarMarcas, retanguloDeArrasto, retanguloDeCaixa, retanguloEmPixels } from '../src/core/marcas';

describe('retanguloDeArrasto', () => {
  it('converte pixels em % da página', () => {
    expect(retanguloDeArrasto({ x: 39, y: 84.2 }, { x: 195, y: 168.4 }, 390, 842)).toEqual({ x: 10, y: 10, w: 40, h: 10 });
  });
  it('aceita arrasto em qualquer direção', () => {
    const a = retanguloDeArrasto({ x: 195, y: 168.4 }, { x: 39, y: 84.2 }, 390, 842);
    expect(a).toEqual({ x: 10, y: 10, w: 40, h: 10 });
  });
  it('limita ao quadro da página quando o dedo sai dela', () => {
    expect(retanguloDeArrasto({ x: 300, y: 700 }, { x: 999, y: 9999 }, 400, 800)).toEqual({ x: 75, y: 87.5, w: 25, h: 12.5 });
    expect(retanguloDeArrasto({ x: -50, y: -50 }, { x: 40, y: 80 }, 400, 800)).toEqual({ x: 0, y: 0, w: 10, h: 10 });
  });
  it('toque sem arrastar não cria marca', () => {
    expect(retanguloDeArrasto({ x: 100, y: 100 }, { x: 101, y: 101 }, 400, 800)).toBeNull();
    expect(retanguloDeArrasto({ x: 100, y: 100 }, { x: 300, y: 100 }, 400, 800)).toBeNull(); // sem altura
  });
  it('página sem tamanho não cria marca', () => {
    expect(retanguloDeArrasto({ x: 0, y: 0 }, { x: 10, y: 10 }, 0, 0)).toBeNull();
  });
  it('mesmas % em larguras diferentes: sobrevive ao zoom e ao girar o aparelho', () => {
    const r = { x: 12.5, y: 30, w: 50, h: 5 };
    const retrato = retanguloEmPixels(r, 390, 552);
    const paisagem = retanguloEmPixels(r, 844, 1194);
    const volta = retanguloDeArrasto(
      { x: paisagem.left, y: paisagem.top },
      { x: paisagem.left + paisagem.width, y: paisagem.top + paisagem.height },
      844,
      1194,
    );
    expect(volta).toEqual(r);
    expect(retrato.left).toBeCloseTo(48.75);
    expect(retrato.width).toBeCloseTo(195);
  });
});

describe('retanguloDeCaixa (seleção de texto)', () => {
  it('converte a caixa de uma linha selecionada para % da página', () => {
    expect(retanguloDeCaixa({ left: 150, top: 220, width: 100, height: 20 }, { left: 50, top: 20, width: 400, height: 800 })).toEqual({ x: 25, y: 25, w: 25, h: 2.5 });
  });
});

describe('criarMarca', () => {
  const retangulo = { x: 10, y: 20, w: 30, h: 5 };
  const agora = new Date('2026-12-02T12:00:00Z');
  it('guarda cor, página e retângulo', () => {
    const m = criarMarca({ livroId: 'l1', pagina: 5, cor: 'rosa', retangulo }, 320, agora, 'm-1');
    expect(m).toEqual({ id: 'm-1', livroId: 'l1', pagina: 5, cor: 'rosa', x: 10, y: 20, w: 30, h: 5, trecho: null, criadoEm: agora.toISOString() });
  });
  it('tem 5 cores, na ordem pedida', () => {
    expect(CORES.map((c) => c.id)).toEqual(['amarelo', 'verde', 'azul', 'rosa', 'laranja']);
  });
  it('recusa cor inválida, página fora do livro e retângulo fora da página', () => {
    expect(() => criarMarca({ livroId: 'l', pagina: 5, cor: 'roxo' as never, retangulo }, 320)).toThrow(/Cor/);
    expect(() => criarMarca({ livroId: 'l', pagina: 321, cor: 'azul', retangulo }, 320)).toThrow(/Página/);
    expect(() => criarMarca({ livroId: 'l', pagina: 0, cor: 'azul', retangulo }, 320)).toThrow(/Página/);
    expect(() => criarMarca({ livroId: 'l', pagina: 5, cor: 'azul', retangulo: { x: 80, y: 0, w: 30, h: 5 } }, 320)).toThrow(/Retângulo/);
    expect(() => criarMarca({ livroId: 'l', pagina: 5, cor: 'azul', retangulo: { x: 0, y: 0, w: 0.2, h: 5 } }, 320)).toThrow(/Retângulo/);
    expect(() => criarMarca({ livroId: 'l', pagina: 5, cor: 'azul', retangulo: { x: NaN, y: 0, w: 5, h: 5 } }, 320)).toThrow(/Retângulo/);
  });
  it('guarda o trecho limpo quando nasce de uma seleção', () => {
    expect(criarMarca({ livroId: 'l', pagina: 5, cor: 'azul', retangulo, trecho: ' a \n b ' }, 320).trecho).toBe('a b');
  });
});

describe('marcasDaPagina / ordenarMarcas', () => {
  const mk = (id: string, pagina: number, y: number, x = 0) => criarMarca({ livroId: 'l', pagina, cor: 'amarelo', retangulo: { x, y, w: 10, h: 5 } }, 99, new Date('2026-12-02T12:00:00Z'), id);
  it('filtra por página e ordena de cima para baixo', () => {
    const todas = [mk('c', 5, 50), mk('a', 4, 10), mk('b', 5, 10, 30), mk('d', 5, 10, 5)];
    expect(marcasDaPagina(todas, 5).map((m) => m.id).sort()).toEqual(['b', 'c', 'd']);
    expect(ordenarMarcas(todas).map((m) => m.id)).toEqual(['a', 'd', 'b', 'c']);
  });
});

import { agruparCaixasPorLinha, marcaNoPonto } from '../src/core/marcas';

describe('agruparCaixasPorLinha', () => {
  it('junta trechos da mesma linha e separa linhas diferentes', () => {
    const caixas = [
      { left: 10, top: 100, width: 40, height: 12 },
      { left: 55, top: 101, width: 60, height: 12 },
      { left: 10, top: 120, width: 80, height: 12 },
    ];
    expect(agruparCaixasPorLinha(caixas)).toEqual([
      { left: 10, top: 100, width: 105, height: 13 },
      { left: 10, top: 120, width: 80, height: 12 },
    ]);
  });
  it('ignora caixas vazias', () => {
    expect(agruparCaixasPorLinha([{ left: 0, top: 0, width: 0, height: 10 }])).toEqual([]);
  });
});

describe('marcaNoPonto', () => {
  const m = (id: string, pagina: number, x: number, criado: string) =>
    criarMarca({ livroId: 'l', pagina, cor: 'verde', retangulo: { x, y: 10, w: 20, h: 10 } }, 99, new Date(criado), id);
  const todas = [m('velha', 5, 10, '2026-12-02T10:00:00Z'), m('nova', 5, 15, '2026-12-02T11:00:00Z'), m('outra', 6, 10, '2026-12-02T12:00:00Z')];
  it('acha a marca sob o toque; na sobreposição, a mais recente', () => {
    expect(marcaNoPonto(todas, 5, { x: 12, y: 15 })?.id).toBe('velha');
    expect(marcaNoPonto(todas, 5, { x: 20, y: 15 })?.id).toBe('nova');
  });
  it('fora de qualquer marca ou em outra página: null', () => {
    expect(marcaNoPonto(todas, 5, { x: 90, y: 90 })).toBeNull();
    expect(marcaNoPonto(todas, 7, { x: 12, y: 15 })).toBeNull();
  });
});
