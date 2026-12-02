import type { Registro } from '../../src/core/sync';
import type { Armazem, Linha, Tx } from './servico';

/** Armazém em memória: usado nos testes e para experimentar sem Docker. Perde tudo ao reiniciar. */
export class ArmazemMemoria implements Armazem {
  private dados = new Map<string, Linha>();
  private seq = 0;
  private fila: Promise<unknown> = Promise.resolve();

  transacao<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    const rodar = async () => {
      // Cópia: se a transação falhar, nada fica pela metade.
      const copia = new Map([...this.dados].map(([k, v]) => [k, { ...v, campos: { ...v.campos } }]));
      const seqAntes = this.seq;
      const tx: Tx = {
        obter: async (tipo, id) => {
          const l = copia.get(`${tipo}:${id}`);
          return l ? { tipo: l.tipo, id: l.id, campos: structuredClone(l.campos) } : null;
        },
        gravar: async (r: Registro) => {
          const seq = ++this.seq;
          copia.set(`${r.tipo}:${r.id}`, { ...structuredClone(r), seq });
          return seq;
        },
        desde: async (cursor, limite) =>
          [...copia.values()].filter((l) => l.seq > cursor).sort((a, b) => a.seq - b.seq).slice(0, limite).map((l) => structuredClone(l)),
      };
      try {
        const r = await fn(tx);
        this.dados = copia;
        return r;
      } catch (e) {
        this.seq = seqAntes;
        throw e;
      }
    };
    const p = this.fila.then(rodar, rodar);
    this.fila = p.catch(() => undefined);
    return p;
  }

  /** Para os testes: quantos registros há. */
  get tamanho(): number {
    return this.dados.size;
  }
}
