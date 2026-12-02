import { validarRegistro, type Registro } from '../core/sync';
import type { Repositorio } from '../store/db';

export interface PedidoSync {
  cursor: number;
  registros: Registro[];
}
export interface RespostaSync {
  cursor: number;
  registros: unknown[];
  mais: boolean;
}

/** Como o aparelho fala com o servidor. Em produção é HTTP; nos testes, uma função em memória. */
export interface Transporte {
  enviar(pedido: PedidoSync): Promise<RespostaSync>;
}

export type TipoErroSync = 'rede' | 'nao-autorizado' | 'servidor' | 'resposta' | 'repositorio' | 'permissao' | 'limite' | 'grande' | 'conflito';
export class ErroSync extends Error {
  constructor(
    readonly tipo: TipoErroSync,
    mensagem: string,
  ) {
    super(mensagem);
  }
}

export interface ResultadoSync {
  enviados: number;
  recebidos: number;
  /** Quantos registros mudaram o dado guardado neste aparelho. */
  alterados: number;
}

const TAMANHO_LOTE = 500;

export class Sincronizador {
  constructor(
    private readonly repo: Repositorio,
    private readonly transporte: Transporte,
  ) {}

  /** Envia o que está pendente e recebe o que mudou no servidor. Repete enquanto houver mais a receber. */
  async sincronizar(): Promise<ResultadoSync> {
    const resultado: ResultadoSync = { enviados: 0, recebidos: 0, alterados: 0 };
    const pendentes = await this.repo.registrosPendentes();
    const lotes: Registro[][] = [];
    for (let i = 0; i < pendentes.length; i += TAMANHO_LOTE) lotes.push(pendentes.slice(i, i + TAMANHO_LOTE));
    if (lotes.length === 0) lotes.push([]);

    let mais = false;
    do {
      const lote = lotes.shift() ?? [];
      const cursor = await this.repo.cursor();
      const resposta = await this.transporte.enviar({ cursor, registros: lote });
      if (!resposta || typeof resposta.cursor !== 'number' || !Array.isArray(resposta.registros)) throw new ErroSync('resposta', 'Resposta inesperada do servidor.');
      const validos: Registro[] = [];
      for (const r of resposta.registros) {
        const v = validarRegistro(r);
        if (v.ok) validos.push(v.registro);
      }
      resultado.alterados += await this.repo.aplicarRemotos(validos);
      await this.repo.gravarCursor(resposta.cursor);
      resultado.enviados += lote.length;
      resultado.recebidos += validos.length;
      mais = resposta.mais === true;
    } while (mais || lotes.length > 0);
    return resultado;
  }
}

/** Transporte HTTP para o servidor da Estante. */
export function transporteHttp(urlBase: string, token: string, buscar: typeof fetch = (...a) => fetch(...a)): Transporte {
  const base = urlBase.replace(/\/+$/, '');
  return {
    async enviar(pedido) {
      let r: Response;
      try {
        r = await buscar(`${base}/sync`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify(pedido),
        });
      } catch {
        throw new ErroSync('rede', 'Sem conexão com o servidor.');
      }
      if (r.status === 401) throw new ErroSync('nao-autorizado', 'Token recusado pelo servidor.');
      if (r.status === 429) throw new ErroSync('servidor', 'Muitas tentativas; espere um minuto.');
      if (!r.ok) throw new ErroSync('servidor', `Servidor respondeu ${r.status}.`);
      try {
        return (await r.json()) as RespostaSync;
      } catch {
        throw new ErroSync('resposta', 'Resposta inesperada do servidor.');
      }
    },
  };
}
