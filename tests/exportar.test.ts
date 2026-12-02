import { describe, expect, it } from 'vitest';
import { exportarMarkdown, nomeDeArquivo } from '../src/core/exportar';
import { criarNota } from '../src/core/notas';
import type { Livro } from '../src/core/tipos';

const livro: Livro = {
  id: 'l1',
  titulo: 'Livro de Teste',
  autor: 'Autora Fictícia',
  paginas: 300,
  capitulos: [
    { titulo: 'Capítulo 1', pagina: 5 },
    { titulo: 'Capítulo 2', pagina: 50 },
  ],
  adicionadoEm: '2026-12-01T12:00:00.000Z',
};
const dia = (h: number) => new Date(`2026-12-02T${String(h).padStart(2, '0')}:00:00Z`);
const notas = [
  criarNota({ livroId: 'l1', pagina: 60, texto: 'segunda do cap. 2' }, 300, dia(15), 'c'),
  criarNota({ livroId: 'l1', pagina: 7, texto: 'primeira', trecho: 'trecho citado' }, 300, dia(12), 'a'),
  criarNota({ livroId: 'l1', pagina: 2, texto: 'antes de tudo' }, 300, dia(13), 'b'),
  criarNota({ livroId: 'outro', pagina: 7, texto: 'de outro livro' }, 300, dia(14), 'x'),
];
const agora = new Date('2026-12-02T12:00:00Z');

describe('exportarMarkdown', () => {
  const md = exportarMarkdown(livro, notas, { agora });

  it('frontmatter simples com livro, autor, capítulos e data', () => {
    expect(md.startsWith('---\n')).toBe(true);
    expect(md).toContain('livro: "Livro de Teste"');
    expect(md).toContain('autor: "Autora Fictícia"');
    expect(md).toContain('capitulos: ["Capítulo 1", "Capítulo 2"]');
    expect(md).toContain('data: 2026-12-02');
    expect(md.split('---')[2]).toContain('# Livro de Teste');
  });

  it('agrupa por capítulo, na ordem do livro, notas em lista', () => {
    const i1 = md.indexOf('## Capítulo 1');
    const i2 = md.indexOf('## Capítulo 2');
    const iSem = md.indexOf('## Sem capítulo');
    expect(i1).toBeGreaterThan(-1);
    expect(i2).toBeGreaterThan(i1);
    expect(iSem).toBeGreaterThan(i2);
    expect(md).toContain('- **p. 7** · 2026-12-02 — primeira\n  > trecho citado');
    expect(md).toContain('- **p. 60** · 2026-12-02 — segunda do cap. 2');
    expect(md).toContain('- **p. 2** · 2026-12-02 — antes de tudo');
  });

  it('não mistura notas de outro livro', () => {
    expect(md).not.toContain('de outro livro');
  });

  it('exporta só um capítulo, com capitulo no frontmatter', () => {
    const um = exportarMarkdown(livro, notas, { agora, capitulo: { titulo: 'Capítulo 2', pagina: 50 } });
    expect(um).toContain('capitulo: "Capítulo 2"');
    expect(um).not.toContain('capitulos:');
    expect(um).toContain('segunda do cap. 2');
    expect(um).not.toContain('primeira');
  });

  it('nota de várias linhas continua dentro do item da lista', () => {
    const n = criarNota({ livroId: 'l1', pagina: 6, texto: 'linha 1\nlinha 2\n\nparágrafo' }, 300, dia(12), 'm');
    const out = exportarMarkdown(livro, [n], { agora });
    expect(out).toContain('— linha 1\n  linha 2\n\n  parágrafo');
  });

  it('aspas e dois-pontos no título não quebram o YAML', () => {
    const l = { ...livro, titulo: 'Dom: "Casmurro"', capitulos: [] };
    const out = exportarMarkdown(l, [], { agora });
    expect(out).toContain('livro: "Dom: \\"Casmurro\\""');
    expect(out).toContain('_Sem notas ainda._');
  });
});

describe('nomeDeArquivo', () => {
  it('slug sem acento', () => {
    expect(nomeDeArquivo('A Divina Comédia')).toBe('a-divina-comedia.md');
    expect(nomeDeArquivo('!!!')).toBe('livro.md');
    expect(nomeDeArquivo('Livro', 'canto-1')).toBe('livro-canto-1.md');
  });
});
