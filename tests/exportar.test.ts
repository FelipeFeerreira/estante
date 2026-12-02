import { describe, expect, it } from 'vitest';
import { exportarMarkdown, nomeDeArquivo } from '../src/core/exportar';
import { alterarMarca } from '../src/core/marcas';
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

describe('exportarMarkdown com marcações e faixas', () => {
  const agora = new Date('2026-12-02T12:00:00Z');
  const lv: Livro = {
    ...livro,
    capitulos: [
      { titulo: 'Canto I', pagina: 1, fim: 10 },
      { titulo: 'Canto II', pagina: 12, fim: 20 },
    ],
  };
  const marcas = [
    { id: 'm1', livroId: 'l1', pagina: 5, cor: 'amarelo' as const, x: 10, y: 20, w: 30, h: 4, trecho: null, nota: null, criadoEm: agora.toISOString() },
    { id: 'm2', livroId: 'l1', pagina: 5, cor: 'azul' as const, x: 10, y: 40, w: 50, h: 4, trecho: 'um trecho', nota: null, criadoEm: agora.toISOString() },
    { id: 'm3', livroId: 'l1', pagina: 5, cor: 'rosa' as const, x: 10, y: 60, w: 20, h: 4, trecho: null, nota: null, criadoEm: agora.toISOString() },
    { id: 'mx', livroId: 'outro', pagina: 5, cor: 'verde' as const, x: 0, y: 0, w: 5, h: 5, trecho: null, nota: null, criadoEm: agora.toISOString() },
  ];
  const md = exportarMarkdown(lv, [criarNota({ livroId: 'l1', pagina: 5, texto: 'uma nota' }, 300, agora, 'n')], { agora, marcas });

  it('mostra a faixa de cada capítulo (também o que só tem faixa, sem nota)', () => {
    expect(md).toContain('## Canto I\n\n_p. 1–10_');
    expect(md).toContain('## Canto II\n\n_p. 12–20_');
  });
  it('lista as marcações do capítulo com cor, página e área; trecho quando houver', () => {
    expect(md).toContain('**Marcações**');
    expect(md).toContain('- **p. 5** · cor: amarelo · área x 10%, y 20%, 30×4%');
    expect(md).toContain('- **p. 5** · cor: azul · área x 10%, y 40%, 50×4% — um trecho');
    expect(md).toContain('- **p. 5** · cor: rosa · área x 10%, y 60%, 20×4%');
    expect(md).not.toContain('verde');
  });
  it('nota e marcações ficam sob o mesmo capítulo, nesta ordem', () => {
    const i = md.indexOf('uma nota');
    const j = md.indexOf('**Marcações**');
    const k = md.indexOf('## Canto II');
    expect(i).toBeGreaterThan(-1);
    expect(j).toBeGreaterThan(i);
    expect(k).toBeGreaterThan(j);
  });
  it('só marcações (sem nota) já não vira "Sem notas ainda"', () => {
    const so = exportarMarkdown(lv, [], { agora, marcas });
    expect(so).not.toContain('_Sem notas ainda._');
    expect(so).toContain('cor: amarelo');
  });
  it('exportar um capítulo põe capitulo e paginas no frontmatter e só as marcas dele', () => {
    const um = exportarMarkdown(lv, [], { agora, marcas, capitulo: { titulo: 'Canto I', pagina: 1, fim: 10 } });
    expect(um).toContain('capitulo: "Canto I"');
    expect(um).toContain('paginas: "1-10"');
    expect(um).toContain('cor: azul');
    const outro = exportarMarkdown(lv, [], { agora, marcas, capitulo: { titulo: 'Canto II', pagina: 12, fim: 20 } });
    expect(outro).not.toContain('cor: azul');
    expect(outro).toContain('_p. 12–20_');
  });
});

describe('exportarMarkdown: nota da marcação', () => {
  const agora = new Date('2026-12-02T12:00:00Z');
  const lv: Livro = { ...livro, capitulos: [{ titulo: 'Canto I', pagina: 1, fim: 10 }] };
  const base = { livroId: 'l1', pagina: 5, x: 10, y: 20, w: 30, h: 4, trecho: null, criadoEm: agora.toISOString() };
  const comNota = { ...base, id: 'a', cor: 'rosa' as const, nota: 'abismo' };
  const semNota = { ...base, id: 'b', y: 50, cor: 'verde' as const, nota: null };

  it('com nota: sub-linha em citação logo depois da linha da cor e da área', () => {
    const md = exportarMarkdown(lv, [], { agora, marcas: [comNota] });
    expect(md).toContain('- **p. 5** · cor: rosa · área x 10%, y 20%, 30×4%\n  > abismo\n');
  });
  it('sem nota: só cor e área, nenhuma sub-linha', () => {
    const md = exportarMarkdown(lv, [], { agora, marcas: [semNota] });
    expect(md).toContain('- **p. 5** · cor: verde · área x 10%, y 50%, 30×4%\n');
    expect(md).not.toMatch(/cor: verde[^\n]*\n  >/);
  });
  it('com e sem nota juntas: a nota fica só com a marca dela', () => {
    const md = exportarMarkdown(lv, [], { agora, marcas: [comNota, semNota] });
    expect(md.indexOf('  > abismo')).toBeGreaterThan(md.indexOf('cor: rosa'));
    expect(md.indexOf('  > abismo')).toBeLessThan(md.indexOf('cor: verde'));
  });
  it('nota de várias linhas: cada linha em citação; trecho continua na linha da marca', () => {
    const m = { ...comNota, trecho: 'um trecho', nota: 'linha 1\nlinha 2' };
    const md = exportarMarkdown(lv, [], { agora, marcas: [m] });
    expect(md).toContain('30×4% — um trecho\n  > linha 1\n  > linha 2\n');
  });
  it('a cor exportada é a cor nova depois de alterar', () => {
    const nova = alterarMarca({ ...comNota, cor: 'amarelo' }, { cor: 'rosa' });
    const md = exportarMarkdown(lv, [], { agora, marcas: [nova] });
    expect(md).toContain('cor: rosa');
    expect(md).not.toContain('cor: amarelo');
  });
});
