/** Regra do servidor de sincronização, sem rede e sem banco: recebe registros, mescla, devolve o que mudou. */
import { mesclar, registrosIguais, validarRegistro, type Registro } from '../../src/core/sync';

export interface Linha extends Registro {
  seq: number;
}

/** Uma transação do armazém: leituras e gravações enxergam o mesmo estado. */
export interface Tx {
  obter(tipo: string, id: string): Promise<Registro | null>;
  /** Grava e devolve o novo número de sequência (cresce a cada gravação). */
  gravar(r: Registro): Promise<number>;
  desde(cursor: number, limite: number): Promise<Linha[]>;
}

export interface Armazem {
  /** Transações são executadas uma de cada vez (serializadas). */
  transacao<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}

export interface RespostaSync {
  cursor: number;
  registros: Registro[];
  /** Há mais registros além deste lote: o cliente repete o pedido com o novo cursor. */
  mais: boolean;
}

export const LIMITE_REGISTROS_POR_PEDIDO = 2000;
export const LIMITE_POR_RESPOSTA = 1000;

export type Resultado = { status: 200; corpo: RespostaSync } | { status: 400; corpo: { erro: string } };

/**
 * `POST /sync`: { cursor, registros }.
 * Mescla cada registro recebido com o que o servidor já tem (campo a campo), grava o que mudou e devolve
 * (a) tudo o que mudou desde o cursor e (b) o estado mesclado dos registros enviados, para o aparelho saber
 * que eles foram aceitos.
 */
export async function tratarSync(armazem: Armazem, entrada: unknown): Promise<Resultado> {
  if (typeof entrada !== 'object' || entrada === null) return { status: 400, corpo: { erro: 'corpo inválido' } };
  const { cursor, registros } = entrada as { cursor?: unknown; registros?: unknown };
  if (typeof cursor !== 'number' || !Number.isInteger(cursor) || cursor < 0) return { status: 400, corpo: { erro: 'cursor inválido' } };
  if (!Array.isArray(registros) || registros.length > LIMITE_REGISTROS_POR_PEDIDO) return { status: 400, corpo: { erro: 'registros inválidos ou demais' } };

  const limpos: Registro[] = [];
  for (const r of registros) {
    const v = validarRegistro(r);
    if (!v.ok) return { status: 400, corpo: { erro: v.erro } };
    limpos.push(v.registro);
  }

  return armazem.transacao(async (tx) => {
    const tocados = new Map<string, Registro>();
    for (const r of limpos) {
      const existente = await tx.obter(r.tipo, r.id);
      const mesclado = mesclar(existente, r);
      if (!existente || !registrosIguais(existente, mesclado)) await tx.gravar(mesclado);
      tocados.set(`${r.tipo}:${r.id}`, mesclado);
    }
    const lote = await tx.desde(cursor, LIMITE_POR_RESPOSTA + 1);
    const mais = lote.length > LIMITE_POR_RESPOSTA;
    const visiveis = mais ? lote.slice(0, LIMITE_POR_RESPOSTA) : lote;
    const saida = new Map<string, Registro>();
    for (const l of visiveis) saida.set(`${l.tipo}:${l.id}`, { tipo: l.tipo, id: l.id, campos: l.campos });
    for (const [k, r] of tocados) if (!saida.has(k)) saida.set(k, r);
    const novoCursor = visiveis.length ? visiveis[visiveis.length - 1]!.seq : cursor;
    return { status: 200 as const, corpo: { cursor: novoCursor, registros: [...saida.values()], mais } };
  });
}
