import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { criarNota } from '../src/core/notas';
import { criarPosicao } from '../src/core/posicao';
import type { Livro } from '../src/core/tipos';
import { abrirBanco, Repositorio } from '../src/store/db';

const livro: Livro = { id: 'l1', titulo: 'T', autor: 'A', paginas: 320, capitulos: [], adicionadoEm: '2026-12-02T12:00:00.000Z' };
let n = 0;
async function novoRepo(nome = `teste-${n++}`) {
  return { nome, repo: new Repositorio(await abrirBanco(nome)) };
}

describe('Repositorio (IndexedDB)', () => {
  let ctx: Awaited<ReturnType<typeof novoRepo>>;
  beforeEach(async () => {
    ctx = await novoRepo();
  });

  it('guarda o arquivo do livro byte a byte', async () => {
    const bytes = new Uint8Array([1, 2, 3, 250]).buffer;
    await ctx.repo.adicionarLivro(livro, bytes);
    const volta = await ctx.repo.arquivo('l1');
    expect(Array.from(new Uint8Array(volta!))).toEqual([1, 2, 3, 250]);
    expect((await ctx.repo.livros()).map((l) => l.id)).toEqual(['l1']);
  });

  it('salva a posição e ela volta depois de reabrir o banco (reload)', async () => {
    await ctx.repo.adicionarLivro(livro, new ArrayBuffer(1));
    await ctx.repo.salvarPosicao(criarPosicao('l1', { pagina: 150, deslocamento: 0.4 }, 320));
    const reaberto = new Repositorio(await abrirBanco(ctx.nome));
    const pos = await reaberto.posicao('l1');
    expect(pos).toMatchObject({ pagina: 150, deslocamento: 0.4 });
  });

  it('a última posição vence a anterior', async () => {
    await ctx.repo.salvarPosicao(criarPosicao('l1', { pagina: 10, deslocamento: 0 }, 320));
    await ctx.repo.salvarPosicao(criarPosicao('l1', { pagina: 11, deslocamento: 0.5 }, 320));
    expect((await ctx.repo.posicao('l1'))?.pagina).toBe(11);
  });

  it('notas ficam por livro; remover uma nota não toca as outras', async () => {
    const a = criarNota({ livroId: 'l1', pagina: 1, texto: 'a' }, 320);
    const b = criarNota({ livroId: 'l1', pagina: 2, texto: 'b' }, 320);
    const c = criarNota({ livroId: 'l2', pagina: 1, texto: 'c' }, 320);
    for (const x of [a, b, c]) await ctx.repo.salvarNota(x);
    expect((await ctx.repo.notas('l1')).length).toBe(2);
    await ctx.repo.removerNota(a.id);
    expect((await ctx.repo.notas('l1')).map((x) => x.id)).toEqual([b.id]);
    expect((await ctx.repo.notas('l2')).length).toBe(1);
  });
});
