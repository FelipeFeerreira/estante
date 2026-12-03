import { openDB, type DBSchema, type IDBPDatabase, type IDBPObjectStore } from 'idb';
import { normalizarMarca } from '../core/marcas';
import {
  camposDe,
  estaApagado,
  mesclar,
  Relogio,
  remotaCobreLocal,
  valorDe,
  type Json,
  type Registro,
  type TipoRegistro,
  type Versao,
} from '../core/sync';
import type { Livro, Marca, Nota, Posicao } from '../core/tipos';

interface EstanteDB extends DBSchema {
  livros: { key: string; value: Livro };
  arquivos: { key: string; value: ArrayBuffer };
  posicoes: { key: string; value: Posicao };
  notas: { key: string; value: Nota; indexes: { porLivro: string } };
  capas: { key: string; value: string };
  marcas: { key: string; value: Marca; indexes: { porLivro: string } };
  /** Versão (t, d) de cada campo de cada registro e se há algo a enviar. Não guarda os dados em si. */
  sync: { key: string; value: MetaSync };
  /** Estado da sincronização (cursor do servidor). */
  config: { key: string; value: number | string };
}

export interface MetaSync {
  chave: string; // `${tipo}:${id}`
  tipo: TipoRegistro;
  id: string;
  campos: Record<string, Versao>;
  removido: boolean;
  pendente: boolean;
}

type Valor = Livro | Posicao | Nota | Marca;
const igual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export type Banco = IDBPDatabase<EstanteDB>;

export function abrirBanco(nome = 'estante', dispositivo = 'local'): Promise<Banco> {
  return openDB<EstanteDB>(nome, 5, {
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
      // v5: sincronização. Cria as lojas `sync` e `config` e registra, como pendentes, os livros, posições, notas e
      // marcações que já existiam (com a data deles como versão). Nada que existe é alterado nem apagado.
      if (versaoAntiga < 5) {
        db.createObjectStore('sync', { keyPath: 'chave' });
        db.createObjectStore('config');
        const sync = transacao.objectStore('sync');
        const registrar = async (tipo: TipoRegistro, id: string, valor: Valor, quando: string | undefined) => {
          const ms = Date.parse(quando ?? '');
          const t = Number.isFinite(ms) ? ms : Date.now();
          const campos: Record<string, Versao> = {};
          for (const nome of Object.keys(camposDe(tipo, valor))) campos[nome] = { t, d: dispositivo };
          await sync.put({ chave: `${tipo}:${id}`, tipo, id, campos, removido: false, pendente: true });
        };
        for (const l of await transacao.objectStore('livros').getAll()) await registrar('livro', l.id, l, l.adicionadoEm);
        for (const p of await transacao.objectStore('posicoes').getAll()) await registrar('posicao', p.livroId, p, p.atualizadoEm);
        for (const n of await transacao.objectStore('notas').getAll()) await registrar('nota', n.id, n, n.atualizadoEm);
        for (const m of await transacao.objectStore('marcas').getAll()) await registrar('marca', m.id, normalizarMarca(m), m.criadoEm);
      }
    },
  });
}

export interface OpcoesRepositorio {
  /** Id estável deste aparelho (desempata edições simultâneas). */
  dispositivo?: string;
  /** Relógio em ms; injetável para teste. */
  agora?: () => number;
}

type LojaSync = IDBPObjectStore<EstanteDB, any, 'sync', 'readwrite'>;

export class Repositorio {
  readonly dispositivo: string;
  readonly relogio: Relogio;
  private observadores = new Set<() => void>();

  constructor(
    private readonly db: Banco,
    opcoes: OpcoesRepositorio = {},
  ) {
    this.dispositivo = opcoes.dispositivo ?? 'local';
    this.relogio = new Relogio(opcoes.agora);
  }

  /** Avisa quando algo muda neste aparelho (usado para agendar a sincronização). */
  aoMudar(f: () => void): () => void {
    this.observadores.add(f);
    return () => this.observadores.delete(f);
  }

  private notificar(): void {
    for (const f of this.observadores) f();
  }

  /**
   * Anota, ao lado do dado, que estes campos mudaram agora neste aparelho (versão t) e que há o que enviar.
   * `depois === null` = remoção (marca de remoção, que também é sincronizada).
   */
  private async registrar(sync: LojaSync, tipo: TipoRegistro, id: string, antes: Valor | undefined, depois: Valor | null): Promise<void> {
    const chave = `${tipo}:${id}`;
    const meta: MetaSync = (await sync.get(chave)) ?? { chave, tipo, id, campos: {}, removido: false, pendente: false };
    const t = this.relogio.proximo();
    if (depois === null) {
      if (meta.removido) return;
      meta.removido = true;
      meta.campos.apagado = { t, d: this.dispositivo };
      meta.pendente = true;
    } else {
      const novos = camposDe(tipo, depois);
      const velhos = antes ? camposDe(tipo, antes) : {};
      for (const nome of Object.keys(novos)) {
        if (!meta.campos[nome] || !igual(novos[nome], velhos[nome])) {
          meta.campos[nome] = { t, d: this.dispositivo };
          meta.pendente = true;
        }
      }
    }
    await sync.put(meta);
  }

  async adicionarLivro(livro: Livro, arquivo: ArrayBuffer): Promise<void> {
    const tx = this.db.transaction(['livros', 'arquivos', 'sync'], 'readwrite');
    const antes = await tx.objectStore('livros').get(livro.id);
    await tx.objectStore('livros').put(livro);
    await tx.objectStore('arquivos').put(arquivo, livro.id);
    await this.registrar(tx.objectStore('sync'), 'livro', livro.id, antes, livro);
    await tx.done;
    this.notificar();
  }

  async salvarLivro(livro: Livro): Promise<void> {
    const tx = this.db.transaction(['livros', 'sync'], 'readwrite');
    const antes = await tx.objectStore('livros').get(livro.id);
    await tx.objectStore('livros').put(livro);
    await this.registrar(tx.objectStore('sync'), 'livro', livro.id, antes, livro);
    await tx.done;
    this.notificar();
  }

  /** Guarda o arquivo PDF de um livro que veio de outro aparelho. O arquivo não é sincronizado. */
  async anexarArquivo(livroId: string, arquivo: ArrayBuffer): Promise<void> {
    await this.db.put('arquivos', arquivo, livroId);
  }

  /** Ids dos livros cujo PDF está neste aparelho. */
  async livrosComArquivo(): Promise<Set<string>> {
    return new Set((await this.db.getAllKeys('arquivos')).map(String));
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
    const tx = this.db.transaction(['posicoes', 'sync'], 'readwrite');
    const antes = await tx.objectStore('posicoes').get(pos.livroId);
    await tx.objectStore('posicoes').put(pos);
    await this.registrar(tx.objectStore('sync'), 'posicao', pos.livroId, antes, pos);
    await tx.done;
    this.notificar();
  }

  async posicao(livroId: string): Promise<Posicao | undefined> {
    return this.db.get('posicoes', livroId);
  }

  async posicoes(): Promise<Posicao[]> {
    return this.db.getAll('posicoes');
  }

  async salvarNota(nota: Nota): Promise<void> {
    const tx = this.db.transaction(['notas', 'sync'], 'readwrite');
    const antes = await tx.objectStore('notas').get(nota.id);
    await tx.objectStore('notas').put(nota);
    await this.registrar(tx.objectStore('sync'), 'nota', nota.id, antes, nota);
    await tx.done;
    this.notificar();
  }

  async removerNota(id: string): Promise<void> {
    const tx = this.db.transaction(['notas', 'sync'], 'readwrite');
    await tx.objectStore('notas').delete(id);
    await this.registrar(tx.objectStore('sync'), 'nota', id, undefined, null);
    await tx.done;
    this.notificar();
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
    const tx = this.db.transaction(['marcas', 'sync'], 'readwrite');
    const antes = await tx.objectStore('marcas').get(marca.id);
    await tx.objectStore('marcas').put(marca);
    await this.registrar(tx.objectStore('sync'), 'marca', marca.id, antes ? normalizarMarca(antes) : undefined, marca);
    await tx.done;
    this.notificar();
  }

  async removerMarca(id: string): Promise<void> {
    const tx = this.db.transaction(['marcas', 'sync'], 'readwrite');
    await tx.objectStore('marcas').delete(id);
    await this.registrar(tx.objectStore('sync'), 'marca', id, undefined, null);
    await tx.done;
    this.notificar();
  }

  async marcas(livroId: string): Promise<Marca[]> {
    return (await this.db.getAllFromIndex('marcas', 'porLivro', livroId)).map(normalizarMarca);
  }

  async notas(livroId: string): Promise<Nota[]> {
    return this.db.getAllFromIndex('notas', 'porLivro', livroId);
  }

  async todasNotas(): Promise<Nota[]> {
    return this.db.getAll('notas');
  }

  async todasMarcas(): Promise<Marca[]> {
    return (await this.db.getAll('marcas')).map(normalizarMarca);
  }

  /* ---------- sincronização ---------- */

  async cursor(): Promise<number> {
    const c = await this.db.get('config', 'cursor');
    return typeof c === 'number' ? c : 0;
  }

  async gravarCursor(c: number): Promise<void> {
    await this.db.put('config', c, 'cursor');
  }

  async lerConfigValor(chave: string): Promise<number | string | undefined> {
    return this.db.get('config', chave);
  }

  async gravarConfigValor(chave: string, valor: number | string): Promise<void> {
    await this.db.put('config', valor, chave);
  }

  /**
   * Ao conectar a um destino novo (outro repositório ou servidor): esquece o cursor e as marcas de "PDF já enviado"
   * e deixa tudo o que existe aqui como pendente, para subir o que o aparelho já tem. Não altera nem apaga dados.
   */
  async reiniciarSincronizacao(): Promise<void> {
    const tx = this.db.transaction(['sync', 'config'], 'readwrite');
    const sync = tx.objectStore('sync');
    for (const meta of await sync.getAll()) {
      if (!meta.pendente) await sync.put({ ...meta, pendente: true });
    }
    const config = tx.objectStore('config');
    for (const chave of await config.getAllKeys()) if (chave === 'cursor' || String(chave).startsWith('pdf:') || String(chave).startsWith('catalogo:')) await config.delete(chave);
    await tx.done;
  }

  /** Todas as chaves de config que começam com `prefixo` (ex.: "catalogo:"), sem o prefixo. */
  async configComPrefixo(prefixo: string): Promise<Map<string, number | string>> {
    const faixa = IDBKeyRange.bound(prefixo, prefixo + '\uffff');
    const chaves = await this.db.getAllKeys('config', faixa);
    const valores = await this.db.getAll('config', faixa);
    return new Map(chaves.map((c, i) => [String(c).slice(prefixo.length), valores[i] as number | string]));
  }

  /** Quantos registros esperam para ser enviados. */
  async pendentes(): Promise<number> {
    return (await this.db.getAll('sync')).filter((m) => m.pendente).length;
  }

  private async valorLocal(tx: { objectStore: (n: any) => any }, tipo: TipoRegistro, id: string): Promise<Valor | undefined> {
    const loja = { livro: 'livros', posicao: 'posicoes', nota: 'notas', marca: 'marcas' }[tipo];
    const v = (await tx.objectStore(loja).get(id)) as Valor | undefined;
    return tipo === 'marca' && v ? normalizarMarca(v as Marca) : v;
  }

  /** Registros com algo a enviar, com o valor atual de cada campo e a versão guardada. */
  async registrosPendentes(): Promise<Registro[]> {
    const tx = this.db.transaction(['livros', 'posicoes', 'notas', 'marcas', 'sync'], 'readonly');
    const saida: Registro[] = [];
    for (const meta of await tx.objectStore('sync').getAll()) {
      if (!meta.pendente) continue;
      const campos: Registro['campos'] = {};
      if (meta.removido) {
        const v = meta.campos.apagado;
        if (v) campos.apagado = { valor: true, t: v.t, d: v.d };
      } else {
        const valor = await this.valorLocal(tx, meta.tipo, meta.id);
        if (!valor) continue;
        const atuais = camposDe(meta.tipo, valor);
        for (const [nome, v] of Object.entries(meta.campos)) {
          if (nome === 'apagado') campos.apagado = { valor: false, t: v.t, d: v.d };
          else if (nome in atuais) campos[nome] = { valor: atuais[nome] as Json, t: v.t, d: v.d };
        }
      }
      saida.push({ tipo: meta.tipo, id: meta.id, campos });
    }
    return saida;
  }

  /**
   * Aplica registros vindos do servidor: mescla campo a campo com o que há aqui, grava o resultado nas lojas
   * e deixa como pendente só o que o servidor ainda não tem. Devolve quantos registros mudaram o dado local.
   */
  async aplicarRemotos(registros: readonly Registro[]): Promise<number> {
    const tx = this.db.transaction(['livros', 'posicoes', 'notas', 'marcas', 'sync'], 'readwrite');
    const sync = tx.objectStore('sync');
    let mudou = 0;
    for (const remoto of registros) {
      const chave = `${remoto.tipo}:${remoto.id}`;
      const meta: MetaSync = (await sync.get(chave)) ?? { chave, tipo: remoto.tipo, id: remoto.id, campos: {}, removido: false, pendente: false };
      for (const c of Object.values(remoto.campos)) this.relogio.ver(c.t);

      const valor = meta.removido ? undefined : await this.valorLocal(tx, remoto.tipo, remoto.id);
      const local: Registro | null =
        Object.keys(meta.campos).length === 0
          ? null
          : {
              tipo: remoto.tipo,
              id: remoto.id,
              campos: Object.fromEntries(
                Object.entries(meta.campos).map(([nome, v]) => [
                  nome,
                  { valor: (nome === 'apagado' ? meta.removido : valor ? (camposDe(remoto.tipo, valor)[nome] ?? null) : null) as Json, t: v.t, d: v.d },
                ]),
              ),
            };
      const mesclado = mesclar(local, remoto);

      const loja = { livro: 'livros', posicao: 'posicoes', nota: 'notas', marca: 'marcas' }[remoto.tipo] as 'livros';
      let novoValor: Valor | null = null;
      const apagado = estaApagado(mesclado);
      if (!apagado) {
        novoValor = valorDe(mesclado);
        if (!novoValor) continue; // dado inválido vindo de fora: não entra
      }
      const antes = await this.valorLocal(tx, remoto.tipo, remoto.id);
      if (apagado) {
        if (antes) {
          await tx.objectStore(loja).delete(remoto.id);
          mudou++;
        }
      } else if (!antes || !igual(camposDe(remoto.tipo, antes), camposDe(remoto.tipo, novoValor!))) {
        await tx.objectStore(loja).put(novoValor as never);
        mudou++;
      }
      const versoes: Record<string, Versao> = Object.fromEntries(Object.entries(mesclado.campos).map(([n, c]) => [n, { t: c.t, d: c.d }]));
      await sync.put({
        chave,
        tipo: remoto.tipo,
        id: remoto.id,
        campos: versoes,
        removido: apagado,
        pendente: !remotaCobreLocal(versoes, remoto),
      });
    }
    await tx.done;
    return mudou;
  }
}
