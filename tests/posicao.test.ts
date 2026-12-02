import { describe, expect, it } from 'vitest';
import { criarPosicao, normalizarPosicao, percentualLido, posicaoParaRolagem, rolagemParaPosicao } from '../src/core/posicao';

describe('normalizarPosicao', () => {
  it('mantém posição válida', () => {
    expect(normalizarPosicao({ pagina: 12, deslocamento: 0.25 }, 300)).toEqual({ pagina: 12, deslocamento: 0.25 });
  });
  it('limita página e deslocamento aos extremos', () => {
    expect(normalizarPosicao({ pagina: 999, deslocamento: 5 }, 300)).toEqual({ pagina: 300, deslocamento: 1 });
    expect(normalizarPosicao({ pagina: -4, deslocamento: -1 }, 300)).toEqual({ pagina: 1, deslocamento: 0 });
  });
  it('valor ilegível volta ao começo, sem inventar posição', () => {
    expect(normalizarPosicao({ pagina: 'abc', deslocamento: NaN }, 300)).toEqual({ pagina: 1, deslocamento: 0 });
    expect(normalizarPosicao({}, 300)).toEqual({ pagina: 1, deslocamento: 0 });
  });
  it('arredonda página fracionária para baixo', () => {
    expect(normalizarPosicao({ pagina: 7.9, deslocamento: 0 }, 10).pagina).toBe(7);
  });
});

describe('criarPosicao', () => {
  it('carimba a data e normaliza', () => {
    const p = criarPosicao('l1', { pagina: 500, deslocamento: 0.5 }, 320, new Date('2026-12-02T12:00:00Z'));
    expect(p).toEqual({ livroId: 'l1', pagina: 320, deslocamento: 0.5, atualizadoEm: '2026-12-02T12:00:00.000Z' });
  });
});

describe('percentualLido', () => {
  it('começo = 0, meio = 50, fim = 100', () => {
    expect(percentualLido({ pagina: 1, deslocamento: 0 }, 300)).toBe(0);
    expect(percentualLido({ pagina: 151, deslocamento: 0 }, 300)).toBe(50);
    expect(percentualLido({ pagina: 300, deslocamento: 1 }, 300)).toBe(100);
  });
});

describe('rolagem <-> posição', () => {
  const alturas = [100, 100, 200, 100];
  it('ida e volta preserva página e fração', () => {
    for (const pos of [
      { pagina: 1, deslocamento: 0 },
      { pagina: 3, deslocamento: 0.5 },
      { pagina: 4, deslocamento: 0.25 },
    ]) {
      const y = posicaoParaRolagem(pos, alturas, 10);
      expect(rolagemParaPosicao(y, alturas, 10)).toEqual(pos);
    }
  });
  it('rolagem além do fim fica na última página', () => {
    expect(rolagemParaPosicao(99999, alturas, 10).pagina).toBe(4);
  });
  it('posição calcula pixels com o espaço entre páginas', () => {
    expect(posicaoParaRolagem({ pagina: 3, deslocamento: 0.5 }, alturas, 10)).toBe(100 + 10 + 100 + 10 + 100);
  });
});
