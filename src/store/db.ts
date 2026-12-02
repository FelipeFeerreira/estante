import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { normalizarMarca } from '../core/marcas';
import type { Livro, Marca, Nota, Posicao } from '../core/tipos';

interface EstanteDB extends DBSchema {
  livros: { key: string; value: Livro };
  arquivos: { key: string; value: ArrayBuffer };
  posicoes: { key: string; value: Posicao };
  notas: { key: string; value: Nota; indexes: { porLivro: string } };
  capas: { key: string; value: string };
  marcas: { key: string; value: Marca; indexes: { porLivro: string } };
}

export type Banco = IDBPDatabase<EstanteDB>;

export function abrirBanco(nome = 'estante'): Promise<Banco> {
  return openDB<EstanteDB>(nome, 4, {
    async upgrade(db, versaoAntiga, _nova, transacao) {
      // Só cria o que ainda não existe: com o banco já em v1, recriar 'livros' derruba a
      // transação (ConstraintError) e o app não abre — foi o que aconteceu em 02/12.
      if (versaoAntiga < 1) {
        db.createObjectStore('livros', { keyPath: 'id' });
        db.createObjectStore('arquivos');
        db.createObjectStore('posicoes', { keyPath: 'livroId' });
        const notas = db.createObjectStore('notas', { keyPath: 'id' });
        notas.createIndex('porLivro', 'livroId');
      }
      // v2: capa do livro (data URL JPEG), gerada na importação a partir da página 1.
      if (versaoAntiga < 2) db.createObjectStore('capas');
      // v3: marcações coloridas (retângulo em % da página). Nada do que já existe é tocado.
      if (versaoAntiga < 3) db.createObjectStore('marcas', { keyPath: 'id' }).createIndex('porLivro', 'livroId');
      // v4: toda marca ganha o campo `nota` (vazio nas que já existiam). Só acrescenta; nada é apagado.
      if (versaoAntiga === 3) {
        let cursor = await transacao.objectStore('marcas').openCursor();
        while (cursor) {
          if ((cursor.value as { nota?: unknown }).nota === undefined) await cursor.update(normalizarMarca(cursor.value));
          cursor = await cursor.continue();
        }
      }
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

  async salvarCapa(livroId: string, dataUrl: string): Promise<void> {
    await this.db.put('capas', dataUrl, livroId);
  }

  async capa(livroId: string): Promise<string | undefined> {
    return this.db.get('capas', livroId);
  }

  async capas(): Promise<Map<string, string>> {
    const chaves = await this.db.getAllKeys('capas');
    const valores = await this.db.getAll('capas');
    const mapa = new Map<string, string>();
    chaves.forEach((chave, i) => {
      const valor = String(valores[i] ?? '');
      if (valor) mapa.set(String(chave), valor);
    });
    return mapa;
  }

  async salvarMarca(marca: Marca): Promise<void> {
    await this.db.put('marcas', marca);
  }

  async removerMarca(id: string): Promise<void> {
    await this.db.delete('marcas', id);
  }

  async marcas(livroId: string): Promise<Marca[]> {
    return (await this.db.getAllFromIndex('marcas', 'porLivro', livroId)).map(normalizarMarca);
  }

  async notas(livroId: string): Promise<Nota[]> {
    return this.db.getAllFromIndex('notas', 'porLivro', livroId);
  }
}
