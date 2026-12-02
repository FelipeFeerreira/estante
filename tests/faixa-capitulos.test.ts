import { describe, expect, it } from 'vitest';
import { adicionarCapitulo, capituloDaPagina, editarCapitulo, faixaDoCapitulo, limparCapitulos, removerCapitulo, validarCapitulo } from '../src/core/capitulos';

describe('validarCapitulo', () => {
  const v = (titulo: unknown, pagina: unknown, fim: unknown, total = 220) => validarCapitulo({ titulo, pagina, fim }, total);
  it('aceita faixa válida e normaliza', () => {
    expect(v('  Canto   I ', '1', '10')).toEqual({ ok: true, capitulo: { titulo: 'Canto I', pagina: 1, fim: 10 } });
    expect(v('Um só', 7, 7).ok).toBe(true); // capítulo de uma página
    expect(v('Até o fim', 200, 220).ok).toBe(true);
  });
  it('recusa fim antes do começo', () => {
    const r = v('X', 10, 9);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.erro).toMatch(/final não pode vir antes/);
  });
  it('recusa faixa fora do livro', () => {
    expect(v('X', 0, 5).ok).toBe(false);
    expect(v('X', 221, 221).ok).toBe(false);
    expect(v('X', 200, 221).ok).toBe(false);
    expect(v('X', -3, 5).ok).toBe(false);
  });
  it('recusa título vazio e páginas ilegíveis', () => {
    expect(v('   ', 1, 2).ok).toBe(false);
    expect(v('X', '', 5).ok).toBe(false);
    expect(v('X', 'abc', 5).ok).toBe(false);
    expect(v('X', 1, '').ok).toBe(false);
    expect(v('X', 1, null).ok).toBe(false);
  });
});

describe('faixa e capítulo da página', () => {
  const caps = [
    { titulo: 'Canto I', pagina: 1, fim: 10 },
    { titulo: 'Canto II', pagina: 12, fim: 20 },
  ];
  it('usa o fim guardado; páginas fora de qualquer faixa ficam sem capítulo', () => {
    expect(capituloDaPagina(caps, 1, 220)?.titulo).toBe('Canto I');
    expect(capituloDaPagina(caps, 10, 220)?.titulo).toBe('Canto I');
    expect(capituloDaPagina(caps, 11, 220)).toBeNull();
    expect(capituloDaPagina(caps, 12, 220)?.titulo).toBe('Canto II');
    expect(capituloDaPagina(caps, 21, 220)).toBeNull();
  });
  it('capítulo do índice do PDF (sem fim) vai até o início do próximo', () => {
    const legado = [{ titulo: 'A', pagina: 5 }, { titulo: 'B', pagina: 20 }];
    expect(faixaDoCapitulo(legado, legado[0]!, 100)).toEqual({ inicio: 5, fim: 19 });
    expect(faixaDoCapitulo(legado, legado[1]!, 100)).toEqual({ inicio: 20, fim: 100 });
    expect(capituloDaPagina(legado, 19, 100)?.titulo).toBe('A');
    expect(capituloDaPagina(legado, 99, 100)?.titulo).toBe('B');
    expect(capituloDaPagina(legado, 4, 100)).toBeNull();
  });
  it('faixas sobrepostas: vale o que começou por último', () => {
    const sobre = [{ titulo: 'Parte', pagina: 1, fim: 50 }, { titulo: 'Canto', pagina: 10, fim: 20 }];
    expect(capituloDaPagina(sobre, 15, 100)?.titulo).toBe('Canto');
    expect(capituloDaPagina(sobre, 30, 100)?.titulo).toBe('Parte');
  });
});

describe('criar, editar e remover', () => {
  const base = [{ titulo: 'Canto II', pagina: 12, fim: 20 }];
  it('criar mantém a ordem por página e preserva o fim', () => {
    expect(adicionarCapitulo(base, { titulo: 'Canto I', pagina: 1, fim: 10 }, 220)).toEqual([
      { titulo: 'Canto I', pagina: 1, fim: 10 },
      { titulo: 'Canto II', pagina: 12, fim: 20 },
    ]);
  });
  it('editar troca título e faixa sem duplicar', () => {
    const novo = editarCapitulo(base, base[0]!, { titulo: 'Canto II (revisto)', pagina: 11, fim: 22 }, 220);
    expect(novo).toEqual([{ titulo: 'Canto II (revisto)', pagina: 11, fim: 22 }]);
  });
  it('remover tira só o escolhido', () => {
    const dois = [...base, { titulo: 'Canto III', pagina: 30, fim: 40 }];
    expect(removerCapitulo(dois, base[0]!)).toEqual([{ titulo: 'Canto III', pagina: 30, fim: 40 }]);
  });
  it('limparCapitulos descarta fim inválido mas mantém o capítulo', () => {
    expect(limparCapitulos([{ titulo: 'A', pagina: 10, fim: 5 }, { titulo: 'B', pagina: 3, fim: 999 }], 100)).toEqual([
      { titulo: 'B', pagina: 3 },
      { titulo: 'A', pagina: 10 },
    ]);
  });
});
