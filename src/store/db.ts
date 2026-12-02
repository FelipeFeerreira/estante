import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Livro, Nota, Posicao } from '../core/tipos';

interface EstanteDB extends DBSchema {
  livros: { key: string; value: Livro };
  arquivos: { key: string; value: ArrayBuffer };
  posicoes: { key: string; value: Posicao };
  notas: { key: string; value: Nota; indexes: { porLivro: string } };
}

export type Banco = IDBPDatabase<EstanteDB>;

export function abrirBanco(nome = 'estante'): Promise<Banco> {
  return openDB<EstanteDB>(nome, 1, {
    upgrade(db) {
      db.createObjectStore('livros', { keyPath: 'id' });
      db.createObjectStore('arquivos');
      db.createObjectStore('posicoes', { keyPath: 'livroId' });
      const notas = db.createObjectStore('notas', { keyPath: 'id' });
      notas.createIndex('porLivro', 'livroId');
    },
  });
}

export class Repositorio {
  constructor(private readonly db: Banco) {}

  async adicionarLivro(livro: Livro, arquivo: ArrayBuffer): Promise<void> {
    const tx = this.db.transaction(['livros', 'arquivos'], 'readwrite');
    await Promise.all([tx.objectStore('livros').put(livro), tx.objectStore('arquivos').put(arquivo, livro.id), tx.done]);
  }

  async salvarLivro(livro: Livro): Promise<void> {
    await this.db.put('livros', livro);
  }

  async livro(id: string): Promise<Livro | undefined> {
    return this.db.get('livros', id);
  }

  async livros(): Promise<Livro[]> {
    const todos = await this.db.getAll('livros');
    return todos.sort((a, b) => b.adicionadoEm.localeCompare(a.adicionadoEm));
  }

  async arquivo(id: string): Promise<ArrayBuffer | undefined> {
    return this.db.get('arquivos', id);
  }

  async salvarPosicao(pos: Posicao): Promise<void> {
    await this.db.put('posicoes', pos);
  }

  async posicao(livroId: string): Promise<Posicao | undefined> {
    return this.db.get('posicoes', livroId);
  }

  async posicoes(): Promise<Posicao[]> {
    return this.db.getAll('posicoes');
  }

  async salvarNota(nota: Nota): Promise<void> {
    await this.db.put('notas', nota);
  }

  async removerNota(id: string): Promise<void> {
    await this.db.delete('notas', id);
  }

  async notas(livroId: string): Promise<Nota[]> {
    return this.db.getAllFromIndex('notas', 'porLivro', livroId);
  }
}
