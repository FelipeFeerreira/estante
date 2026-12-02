import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { describe, expect, it } from 'vitest';
import { abrirBanco, Repositorio } from '../src/store/db';

describe('migração do banco v1 -> v2', () => {
  it('abre um banco antigo (v1) sem perder livros, posições e notas, e cria as capas', async () => {
    const nome = 'migracao-v1';
    const v1 = await openDB(nome, 1, {
      upgrade(db) {
        db.createObjectStore('livros', { keyPath: 'id' });
        db.createObjectStore('arquivos');
        db.createObjectStore('posicoes', { keyPath: 'livroId' });
        db.createObjectStore('notas', { keyPath: 'id' }).createIndex('porLivro', 'livroId');
      },
    });
    await v1.put('livros', { id: 'l1', titulo: 'Antigo', autor: '', paginas: 10, capitulos: [], adicionadoEm: '2026-12-01T00:00:00.000Z' });
    await v1.put('posicoes', { livroId: 'l1', pagina: 7, deslocamento: 0.5, atualizadoEm: '2026-12-01T00:00:00.000Z' });
    await v1.put('notas', { id: 'n1', livroId: 'l1', pagina: 7, trecho: null, texto: 'guardada', criadoEm: '2026-12-01T00:00:00.000Z', atualizadoEm: '2026-12-01T00:00:00.000Z' });
    v1.close();

    const repo = new Repositorio(await abrirBanco(nome));
    expect((await repo.livros()).map((l) => l.id)).toEqual(['l1']);
    expect((await repo.posicao('l1'))?.pagina).toBe(7);
    expect((await repo.notas('l1')).map((n) => n.texto)).toEqual(['guardada']);
    await repo.salvarCapa('l1', 'data:image/jpeg;base64,AAAA');
    expect((await repo.capas()).get('l1')).toBe('data:image/jpeg;base64,AAAA');
  });
});
