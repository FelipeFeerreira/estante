import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { describe, expect, it } from 'vitest';
import { abrirBanco, Repositorio } from '../src/store/db';

const ISO = '2026-12-01T00:00:00.000Z';

async function criarBancoAntigo(nome: string, versao: 1 | 2) {
  const antigo = await openDB(nome, versao, {
    upgrade(db) {
      db.createObjectStore('livros', { keyPath: 'id' });
      db.createObjectStore('arquivos');
      db.createObjectStore('posicoes', { keyPath: 'livroId' });
      db.createObjectStore('notas', { keyPath: 'id' }).createIndex('porLivro', 'livroId');
      if (versao === 2) db.createObjectStore('capas');
    },
  });
  await antigo.put('livros', { id: 'l1', titulo: 'Antigo', autor: '', paginas: 10, capitulos: [{ titulo: 'Cap A', pagina: 2 }], adicionadoEm: ISO });
  await antigo.put('arquivos', new Uint8Array([9, 8, 7]).buffer, 'l1');
  await antigo.put('posicoes', { livroId: 'l1', pagina: 7, deslocamento: 0.5, atualizadoEm: ISO });
  await antigo.put('notas', { id: 'n1', livroId: 'l1', pagina: 7, trecho: null, texto: 'guardada', criadoEm: ISO, atualizadoEm: ISO });
  antigo.close();
}

describe('migração do banco até v4', () => {
  for (const versao of [1, 2] as const) {
    it(`abre um banco v${versao} sem perder livro, arquivo, posição e notas; capítulos antigos seguem sem faixa; cria capas e marcas`, async () => {
      const nome = `migracao-v${versao}`;
      await criarBancoAntigo(nome, versao);

      const repo = new Repositorio(await abrirBanco(nome));
      const livros = await repo.livros();
      expect(livros.map((l) => l.id)).toEqual(['l1']);
      expect(livros[0]?.capitulos).toEqual([{ titulo: 'Cap A', pagina: 2 }]);
      expect(Array.from(new Uint8Array((await repo.arquivo('l1'))!))).toEqual([9, 8, 7]);
      expect((await repo.posicao('l1'))?.pagina).toBe(7);
      expect((await repo.notas('l1')).map((n) => n.texto)).toEqual(['guardada']);

      await repo.salvarCapa('l1', 'data:image/jpeg;base64,AAAA');
      expect((await repo.capas()).get('l1')).toBe('data:image/jpeg;base64,AAAA');

      const marca = { id: 'm1', livroId: 'l1', pagina: 5, cor: 'verde' as const, x: 10, y: 20, w: 30, h: 4, trecho: null, nota: null, criadoEm: ISO };
      await repo.salvarMarca(marca);
      expect(await repo.marcas('l1')).toEqual([marca]);
      expect(await repo.marcas('outro')).toEqual([]);
      await repo.removerMarca('m1');
      expect(await repo.marcas('l1')).toEqual([]);
      expect((await repo.notas('l1')).length).toBe(1);
    });
  }
});

describe('migração v3 -> v4: marcas ganham nota vazia', () => {
  it('marca guardada sem o campo nota passa a ter nota null; o resto fica igual', async () => {
    const nome = 'migracao-v3';
    const antigo = await openDB(nome, 3, {
      upgrade(db) {
        db.createObjectStore('livros', { keyPath: 'id' });
        db.createObjectStore('arquivos');
        db.createObjectStore('posicoes', { keyPath: 'livroId' });
        db.createObjectStore('notas', { keyPath: 'id' }).createIndex('porLivro', 'livroId');
        db.createObjectStore('capas');
        db.createObjectStore('marcas', { keyPath: 'id' }).createIndex('porLivro', 'livroId');
      },
    });
    const velha = { id: 'm-velha', livroId: 'l1', pagina: 5, cor: 'azul', x: 1, y: 2, w: 30, h: 4, trecho: 'um trecho', criadoEm: ISO };
    await antigo.put('marcas', velha);
    await antigo.put('notas', { id: 'n1', livroId: 'l1', pagina: 5, trecho: null, texto: 'segue aqui', criadoEm: ISO, atualizadoEm: ISO });
    antigo.close();

    const repo = new Repositorio(await abrirBanco(nome));
    expect(await repo.marcas('l1')).toEqual([{ ...velha, nota: null }]);
    expect((await repo.notas('l1')).map((n) => n.texto)).toEqual(['segue aqui']);
  });
});

describe('migração v4 -> v5: sincronização', () => {
  it('banco v4 com livro, posição, nota e marcas abre sem perder nada e tudo entra na fila de envio', async () => {
    const nome = 'migracao-v4';
    const antigo = await openDB(nome, 4, {
      upgrade(db) {
        db.createObjectStore('livros', { keyPath: 'id' });
        db.createObjectStore('arquivos');
        db.createObjectStore('posicoes', { keyPath: 'livroId' });
        db.createObjectStore('notas', { keyPath: 'id' }).createIndex('porLivro', 'livroId');
        db.createObjectStore('capas');
        db.createObjectStore('marcas', { keyPath: 'id' }).createIndex('porLivro', 'livroId');
      },
    });
    const livro = { id: 'l1', titulo: 'Antigo', autor: 'A', paginas: 220, capitulos: [{ titulo: 'Canto I', pagina: 1, fim: 10 }], adicionadoEm: ISO };
    const marca1 = { id: 'm1', livroId: 'l1', pagina: 5, cor: 'amarelo', x: 12, y: 18, w: 73, h: 5, trecho: null, nota: 'abismo', criadoEm: ISO };
    const marca2 = { id: 'm2', livroId: 'l1', pagina: 5, cor: 'verde', x: 12, y: 38, w: 73, h: 5, trecho: 'tr', nota: null, criadoEm: ISO };
    const nota = { id: 'n1', livroId: 'l1', pagina: 5, trecho: null, texto: 'nota que não pode sumir', criadoEm: ISO, atualizadoEm: ISO };
    const pos = { livroId: 'l1', pagina: 150, deslocamento: 0.4, atualizadoEm: ISO };
    await antigo.put('livros', livro);
    await antigo.put('arquivos', new Uint8Array([7]).buffer, 'l1');
    await antigo.put('marcas', marca1);
    await antigo.put('marcas', marca2);
    await antigo.put('notas', nota);
    await antigo.put('posicoes', pos);
    antigo.close();

    const repo = new Repositorio(await abrirBanco(nome, 'pc'), { dispositivo: 'pc' });
    // nada mudou nos dados
    expect(await repo.livros()).toEqual([livro]);
    expect((await repo.marcas('l1')).sort((a, b) => a.id.localeCompare(b.id))).toEqual([marca1, marca2]);
    expect(await repo.notas('l1')).toEqual([nota]);
    expect(await repo.posicao('l1')).toEqual(pos);
    expect(Array.from(new Uint8Array((await repo.arquivo('l1'))!))).toEqual([7]);
    // 1 livro + 1 posição + 1 nota + 2 marcas esperando envio
    expect(await repo.pendentes()).toBe(5);
    const pend = await repo.registrosPendentes();
    expect(pend.map((r) => `${r.tipo}:${r.id}`).sort()).toEqual(['livro:l1', 'marca:m1', 'marca:m2', 'nota:n1', 'posicao:l1']);
    // a versão de cada campo é a data do próprio dado (não "agora")
    expect(pend.find((r) => r.id === 'm1')!.campos.cor).toMatchObject({ valor: 'amarelo', t: Date.parse(ISO), d: 'pc' });
    expect(pend.find((r) => r.id === 'm1')!.campos.nota?.valor).toBe('abismo');
  });

  it('reabrir o banco já migrado não duplica nem reenvia nada', async () => {
    const nome = 'migracao-v4-reabre';
    const antigo = await openDB(nome, 4, {
      upgrade(db) {
        db.createObjectStore('livros', { keyPath: 'id' });
        db.createObjectStore('arquivos');
        db.createObjectStore('posicoes', { keyPath: 'livroId' });
        db.createObjectStore('notas', { keyPath: 'id' }).createIndex('porLivro', 'livroId');
        db.createObjectStore('capas');
        db.createObjectStore('marcas', { keyPath: 'id' }).createIndex('porLivro', 'livroId');
      },
    });
    await antigo.put('notas', { id: 'n1', livroId: 'l1', pagina: 5, trecho: null, texto: 'x', criadoEm: ISO, atualizadoEm: ISO });
    antigo.close();
    const primeiro = new Repositorio(await abrirBanco(nome, 'pc'));
    expect(await primeiro.pendentes()).toBe(1);
    const segundo = new Repositorio(await abrirBanco(nome, 'pc'));
    expect(await segundo.pendentes()).toBe(1);
    expect((await segundo.notas('l1')).length).toBe(1);
  });
});
