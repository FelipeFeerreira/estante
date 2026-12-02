import pg from 'pg';
import type { Registro } from '../../src/core/sync';
import type { Armazem, Linha, Tx } from './servico';

const ESQUEMA = `
CREATE SEQUENCE IF NOT EXISTS estante_seq;
CREATE TABLE IF NOT EXISTS registros (
  tipo   text   NOT NULL,
  id     text   NOT NULL,
  campos jsonb  NOT NULL,
  seq    bigint NOT NULL,
  PRIMARY KEY (tipo, id)
);
CREATE INDEX IF NOT EXISTS registros_seq ON registros (seq);
`;

/** Armazém em Postgres. Uma transação por vez (trava consultiva), para o número de sequência sair na ordem do commit. */
export class ArmazemPg implements Armazem {
  private constructor(private readonly pool: pg.Pool) {}

  static async abrir(urlConexao: string): Promise<ArmazemPg> {
    const pool = new pg.Pool({ connectionString: urlConexao, max: 4 });
    await pool.query(ESQUEMA);
    return new ArmazemPg(pool);
  }

  async fechar(): Promise<void> {
    await this.pool.end();
  }

  async transacao<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query('SELECT pg_advisory_xact_lock(7243001)');
      const tx: Tx = {
        obter: async (tipo, id) => {
          const r = await c.query('SELECT campos FROM registros WHERE tipo = $1 AND id = $2', [tipo, id]);
          return r.rows[0] ? ({ tipo, id, campos: r.rows[0].campos } as Registro) : null;
        },
        gravar: async (reg) => {
          const r = await c.query(
            `INSERT INTO registros (tipo, id, campos, seq) VALUES ($1, $2, $3::jsonb, nextval('estante_seq'))
             ON CONFLICT (tipo, id) DO UPDATE SET campos = EXCLUDED.campos, seq = EXCLUDED.seq
             RETURNING seq`,
            [reg.tipo, reg.id, JSON.stringify(reg.campos)],
          );
          return Number(r.rows[0].seq);
        },
        desde: async (cursor, limite) => {
          const r = await c.query('SELECT tipo, id, campos, seq FROM registros WHERE seq > $1 ORDER BY seq LIMIT $2', [cursor, limite]);
          return r.rows.map((x): Linha => ({ tipo: x.tipo, id: x.id, campos: x.campos, seq: Number(x.seq) }));
        },
      };
      const resultado = await fn(tx);
      await c.query('COMMIT');
      return resultado;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }
}
