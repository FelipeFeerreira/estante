import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { cadernoMarkdown, criarAnotacao, filtrarAnotacoes, listarAnotacoes } from '../src/core/caderno';
import { camposDe, valorDe } from '../src/core/sync';
import { abrirBanco, Repositorio } from '../src/store/db';

const livro = { id: 'l1', titulo: 'Dom Casmurro', autor: '', paginas: 100, capitulos: [], adicionadoEm: '2026-12-01T00:00:00.000Z' };

describe('caderno', () => {
  it('liga ao livro da estante pelo título e aceita livro sem PDF, com ou sem página', () => {
    expect(criarAnotacao({ titulo: ' dom casmurro ', pagina: '7', texto: 'a' }, [livro], []).livroId).toBe('l1');
    const fisico = criarAnotacao({ titulo: 'Bíblia', pagina: '', texto: 'b' }, [livro], []);
    expect([fisico.livroId, fisico.pagina]).toEqual(['solto:Bíblia', 0]);
    expect(criarAnotacao({ titulo: 'biblia', pagina: '3', texto: 'c' }, [], [fisico]).livroId).toBe('solto:Bíblia');
  });
  it('recusa sem livro, sem texto, página quebrada ou além do fim', () => {
    for (const e of [{ titulo: '', pagina: '1', texto: 'x' }, { titulo: 'A', pagina: '1', texto: ' ' }, { titulo: 'A', pagina: '1.5', texto: 'x' }, { titulo: 'Dom Casmurro', pagina: '101', texto: 'x' }])
      expect(() => criarAnotacao(e, [livro], [])).toThrow();
  });
  it('guarda, lista junto com notas de marcação, procura e exporta; passa pela sincronização', async () => {
    const repo = new Repositorio(await abrirBanco('caderno'));
    const n = criarAnotacao({ titulo: 'Bíblia', pagina: '', texto: 'salmo' }, [], []);
    await repo.salvarNota(n);
    await repo.salvarMarca({ id: 'm1', livroId: 'l1', pagina: 5, cor: 'verde', x: 1, y: 1, w: 5, h: 5, trecho: null, nota: 'ciúme', criadoEm: livro.adicionadoEm });
    const lista = listarAnotacoes([livro], await repo.todasNotas(), await repo.todasMarcas());
    expect(lista.map((a) => a.livro)).toEqual(['Bíblia', 'Dom Casmurro']);
    expect(filtrarAnotacoes(lista, 'ciume').map((a) => a.id)).toEqual(['m1']);
    expect(cadernoMarkdown(lista)).toContain('**livro todo**');
    const campos = Object.fromEntries(Object.entries(camposDe('nota', n)).map(([k, valor]) => [k, { valor, t: 1, d: 'a' }]));
    expect(valorDe({ tipo: 'nota', id: n.id, campos })).toMatchObject({ livroId: 'solto:Bíblia', pagina: 0 });
  });
});
