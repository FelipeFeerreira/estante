import { describe, expect, it } from 'vitest';
import { adicionarCapitulo, capituloDaPagina, limparCapitulos, removerCapitulo } from '../src/core/capitulos';
import { criarNota, editarNota, ordenarNotas } from '../src/core/notas';

const caps = [
  { titulo: 'Canto I', pagina: 5 },
  { titulo: 'Canto II', pagina: 20 },
];

describe('capítulos', () => {
  it('acha o capítulo da página; antes do primeiro = nenhum', () => {
    expect(capituloDaPagina(caps, 4)).toBeNull();
    expect(capituloDaPagina(caps, 5)?.titulo).toBe('Canto I');
    expect(capituloDaPagina(caps, 19)?.titulo).toBe('Canto I');
    expect(capituloDaPagina(caps, 20)?.titulo).toBe('Canto II');
    expect(capituloDaPagina(caps, 300)?.titulo).toBe('Canto II');
  });
  it('limpa: ordena, tira vazios, fora do livro e repetidos', () => {
    const sujo = [
      { titulo: 'B', pagina: 9 },
      { titulo: ' ', pagina: 3 },
      { titulo: 'A', pagina: 2 },
      { titulo: 'A', pagina: 2 },
      { titulo: 'Fora', pagina: 999 },
    ];
    expect(limparCapitulos(sujo, 100)).toEqual([
      { titulo: 'A', pagina: 2 },
      { titulo: 'B', pagina: 9 },
    ]);
  });
  it('adiciona e remove capítulo manual', () => {
    const com = adicionarCapitulo(caps, { titulo: 'Prefácio', pagina: 1 }, 300);
    expect(com[0]?.titulo).toBe('Prefácio');
    expect(removerCapitulo(com, { titulo: 'Prefácio', pagina: 1 })).toEqual(caps);
  });
});

describe('notas', () => {
  const agora = new Date('2026-12-02T12:00:00Z');
  it('cria nota com data, texto aparado e trecho limpo', () => {
    const n = criarNota({ livroId: 'l1', pagina: 7, texto: '  ideia  ', trecho: 'a  b\n c' }, 300, agora, 'n-1');
    expect(n).toMatchObject({ id: 'n-1', pagina: 7, texto: 'ideia', trecho: 'a b c', criadoEm: agora.toISOString() });
  });
  it('recusa nota vazia', () => {
    expect(() => criarNota({ livroId: 'l1', pagina: 1, texto: '   ' }, 10)).toThrow();
    const n = criarNota({ livroId: 'l1', pagina: 1, texto: 'x' }, 10);
    expect(() => editarNota(n, '')).toThrow();
  });
  it('limita a página ao livro', () => {
    expect(criarNota({ livroId: 'l1', pagina: 900, texto: 'x' }, 300).pagina).toBe(300);
  });
  it('editar muda texto e atualizadoEm, não criadoEm', () => {
    const n = criarNota({ livroId: 'l1', pagina: 1, texto: 'a' }, 10, agora);
    const e = editarNota(n, 'b', new Date('2026-12-03T12:00:00Z'));
    expect(e.texto).toBe('b');
    expect(e.criadoEm).toBe(n.criadoEm);
    expect(e.atualizadoEm).toBe('2026-12-03T12:00:00.000Z');
  });
  it('ordena por página e depois por data', () => {
    const a = criarNota({ livroId: 'l', pagina: 9, texto: 'a' }, 99, new Date('2026-12-02T10:00:00Z'), 'a');
    const b = criarNota({ livroId: 'l', pagina: 3, texto: 'b' }, 99, new Date('2026-12-02T11:00:00Z'), 'b');
    const c = criarNota({ livroId: 'l', pagina: 3, texto: 'c' }, 99, new Date('2026-12-02T09:00:00Z'), 'c');
    expect(ordenarNotas([a, b, c]).map((n) => n.id)).toEqual(['c', 'b', 'a']);
  });
});
