import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ArmazemMemoria } from '../servidor/src/armazem-memoria';
import { criarServidorHttp, tokenConfere } from '../servidor/src/http';

const TOKEN = 'token-de-teste-com-mais-de-24-caracteres';
const ORIGEM = 'https://usuario.github.io';
let base = '';
let servidor: ReturnType<typeof criarServidorHttp>;

beforeAll(async () => {
  servidor = criarServidorHttp({ armazem: new ArmazemMemoria(), token: TOKEN, origens: [ORIGEM] });
  await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((ok) => servidor.close(() => ok())));

const registro = { tipo: 'nota', id: 'n1', campos: { texto: { valor: 'oi', t: 5, d: 'a' } } };
const post = (corpo: unknown, cabecalhos: Record<string, string> = {}) =>
  fetch(`${base}/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...cabecalhos }, body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo) });

describe('autenticação', () => {
  it('sem token, com token errado ou sem "Bearer": 401 e nada é gravado', async () => {
    expect((await post({ cursor: 0, registros: [registro] })).status).toBe(401);
    expect((await post({ cursor: 0, registros: [registro] }, { Authorization: 'Bearer errado' })).status).toBe(401);
    expect((await post({ cursor: 0, registros: [registro] }, { Authorization: TOKEN })).status).toBe(401);
    const ok = await post({ cursor: 0, registros: [] }, { Authorization: `Bearer ${TOKEN}` });
    expect((await ok.json()).registros).toEqual([]); // nada foi gravado pelas tentativas recusadas
  });
  it('com o token certo: grava e devolve', async () => {
    const r = await post({ cursor: 0, registros: [registro] }, { Authorization: `Bearer ${TOKEN}` });
    expect(r.status).toBe(200);
    const corpo = await r.json();
    expect(corpo.registros[0]).toMatchObject({ tipo: 'nota', id: 'n1' });
    expect(corpo.cursor).toBeGreaterThan(0);
  });
  it('comparação de token em tempo constante e token curto é recusado na criação', () => {
    expect(tokenConfere('a', 'a')).toBe(true);
    expect(tokenConfere('a', 'b')).toBe(false);
    expect(() => criarServidorHttp({ armazem: new ArmazemMemoria(), token: 'curto', origens: [] })).toThrow();
  });
});

describe('validação', () => {
  const auth = { Authorization: `Bearer ${TOKEN}` };
  it('JSON ruim, cursor ruim, campo não permitido: 400', async () => {
    expect((await post('{nao e json', auth)).status).toBe(400);
    expect((await post({ cursor: -1, registros: [] }, auth)).status).toBe(400);
    expect((await post({ cursor: 0, registros: 'x' }, auth)).status).toBe(400);
    expect((await post({ cursor: 0, registros: [{ ...registro, campos: { hack: { valor: 1, t: 1, d: 'a' } } }] }, auth)).status).toBe(400);
    expect((await post({ cursor: 0, registros: [{ ...registro, tipo: 'usuarios' }] }, auth)).status).toBe(400);
  });
  it('corpo maior que o limite: 413', async () => {
    const pequeno = criarServidorHttp({ armazem: new ArmazemMemoria(), token: TOKEN, origens: [], limiteCorpo: 200 });
    await new Promise<void>((ok) => pequeno.listen(0, '127.0.0.1', ok));
    const url = `http://127.0.0.1:${(pequeno.address() as AddressInfo).port}/sync`;
    const r = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ cursor: 0, registros: [], enchimento: 'x'.repeat(1000) }) }).catch(() => null);
    expect(r === null || r.status === 413).toBe(true);
    await new Promise<void>((ok) => pequeno.close(() => ok()));
  });
});

describe('CORS e rotas', () => {
  it('origem listada recebe os cabeçalhos; outra origem não', async () => {
    const certa = await fetch(`${base}/sync`, { method: 'OPTIONS', headers: { Origin: ORIGEM, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Private-Network': 'true' } });
    expect(certa.status).toBe(204);
    expect(certa.headers.get('access-control-allow-origin')).toBe(ORIGEM);
    expect(certa.headers.get('access-control-allow-private-network')).toBe('true');
    const outra = await fetch(`${base}/sync`, { method: 'OPTIONS', headers: { Origin: 'https://site-malicioso.exemplo' } });
    expect(outra.headers.get('access-control-allow-origin')).toBeNull();
  });
  it('/saude não revela dado; rota desconhecida: 404', async () => {
    const s = await fetch(`${base}/saude`);
    expect(await s.json()).toEqual({ ok: true });
    expect((await fetch(`${base}/registros`)).status).toBe(404);
    expect((await fetch(`${base}/sync`)).status).toBe(404); // GET não é permitido
  });
});
