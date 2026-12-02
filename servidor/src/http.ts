import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { tratarSync, type Armazem } from './servico';

export interface OpcoesHttp {
  armazem: Armazem;
  /** Token da conta única. Sem ele válido, nada é lido nem gravado. */
  token: string;
  /** Origens de navegador autorizadas a chamar a API (CORS), ex.: https://usuario.github.io */
  origens: readonly string[];
  limiteCorpo?: number;
}

const MIN_TOKEN = 24;
const JANELA_MS = 60_000;
const MAX_FALHAS = 20;

const hash = (s: string) => createHash('sha256').update(s).digest();
export const tokenConfere = (recebido: string, esperado: string): boolean => timingSafeEqual(hash(recebido), hash(esperado));

export function criarServidorHttp(opcoes: OpcoesHttp): Server {
  if (opcoes.token.length < MIN_TOKEN) throw new Error(`O token precisa ter pelo menos ${MIN_TOKEN} caracteres.`);
  const limite = opcoes.limiteCorpo ?? 5 * 1024 * 1024;
  const falhas = new Map<string, number[]>();

  const bloqueado = (ip: string) => {
    const agora = Date.now();
    const recentes = (falhas.get(ip) ?? []).filter((t) => agora - t < JANELA_MS);
    falhas.set(ip, recentes);
    return recentes.length >= MAX_FALHAS;
  };

  const cors = (req: IncomingMessage, res: ServerResponse) => {
    const origem = req.headers.origin;
    if (origem && opcoes.origens.includes(origem)) {
      res.setHeader('Access-Control-Allow-Origin', origem);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Max-Age', '600');
      if (req.headers['access-control-request-private-network']) res.setHeader('Access-Control-Allow-Private-Network', 'true');
    }
  };

  const json = (res: ServerResponse, status: number, corpo: unknown) => {
    const texto = JSON.stringify(corpo);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(texto);
  };

  const lerCorpo = (req: IncomingMessage) =>
    new Promise<string>((ok, no) => {
      let total = 0;
      const partes: Buffer[] = [];
      req.on('data', (p: Buffer) => {
        total += p.length;
        if (total > limite) {
          no(Object.assign(new Error('corpo grande demais'), { status: 413 }));
          req.destroy();
          return;
        }
        partes.push(p);
      });
      req.on('end', () => ok(Buffer.concat(partes).toString('utf8')));
      req.on('error', no);
    });

  return createServer(async (req, res) => {
    try {
      cors(req, res);
      const caminho = new URL(req.url ?? '/', 'http://x').pathname;
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }
      if (req.method === 'GET' && caminho === '/saude') return json(res, 200, { ok: true });
      if (req.method === 'POST' && caminho === '/sync') {
        const ip = req.socket.remoteAddress ?? '?';
        if (bloqueado(ip)) return json(res, 429, { erro: 'muitas tentativas; espere um minuto' });
        const auth = req.headers.authorization ?? '';
        const recebido = auth.startsWith('Bearer ') ? auth.slice(7) : '';
        if (!recebido || !tokenConfere(recebido, opcoes.token)) {
          falhas.set(ip, [...(falhas.get(ip) ?? []), Date.now()]);
          await new Promise((r) => setTimeout(r, 250));
          return json(res, 401, { erro: 'não autorizado' });
        }
        let entrada: unknown;
        try {
          entrada = JSON.parse(await lerCorpo(req));
        } catch (e) {
          if ((e as { status?: number }).status === 413) return json(res, 413, { erro: 'corpo grande demais' });
          return json(res, 400, { erro: 'JSON inválido' });
        }
        const r = await tratarSync(opcoes.armazem, entrada);
        return json(res, r.status, r.corpo);
      }
      return json(res, 404, { erro: 'não encontrado' });
    } catch {
      // Nunca vaza detalhe interno (nem dado do corpo) na resposta ou no log.
      if (!res.headersSent) json(res, 500, { erro: 'erro interno' });
    }
  });
}
