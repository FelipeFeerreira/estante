import type { ConfigGitHub } from './github';

/** Servidor próprio (Postgres em Docker). Opção avançada, desligada por padrão. */
export interface ConfigServidor {
  tipo: 'servidor';
  url: string;
  token: string;
}
/** Onde os dados deste aparelho são sincronizados. Guardado só neste aparelho (localStorage), nunca no código. */
export type ConfigSync = ConfigGitHub | ConfigServidor;

const CHAVE = 'estante-sync';
const CHAVE_DISPOSITIVO = 'estante-dispositivo';

export function lerConfig(): ConfigSync | null {
  try {
    const bruto = localStorage.getItem(CHAVE);
    if (!bruto) return null;
    const c = JSON.parse(bruto) as Record<string, unknown>;
    if (typeof c.token !== 'string' || !c.token) return null;
    if (c.tipo === 'github') {
      if (typeof c.repo !== 'string' || !c.repo) return null;
      return {
        tipo: 'github',
        token: c.token,
        repo: c.repo,
        perfil: typeof c.perfil === 'string' && c.perfil ? c.perfil : 'principal',
        ...(typeof c.ramo === 'string' && c.ramo ? { ramo: c.ramo } : {}),
      };
    }
    // formato da primeira versão (sem "tipo"): servidor próprio
    if (typeof c.url === 'string' && c.url) return { tipo: 'servidor', url: c.url, token: c.token };
    return null;
  } catch {
    return null;
  }
}

export function gravarConfig(c: ConfigSync): void {
  localStorage.setItem(CHAVE, JSON.stringify(c));
}

export function limparConfig(): void {
  localStorage.removeItem(CHAVE);
}

/** Id estável deste aparelho (gerado uma vez). Desempata edições simultâneas. */
export function idDoDispositivo(): string {
  let id = localStorage.getItem(CHAVE_DISPOSITIVO);
  if (!id) {
    id = `ap-${crypto.randomUUID().slice(0, 8)}`;
    localStorage.setItem(CHAVE_DISPOSITIVO, id);
  }
  return id;
}

/** Valida a URL digitada. Devolve a URL limpa ou o motivo da recusa. */
export function validarUrl(texto: string, paginaEhHttps: boolean): { ok: true; url: string } | { ok: false; erro: string } {
  let u: URL;
  try {
    u = new URL(texto.trim());
  } catch {
    return { ok: false, erro: 'Endereço inválido. Exemplo: https://meu-servidor.exemplo' };
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, erro: 'Use um endereço http:// ou https://.' };
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (paginaEhHttps && u.protocol === 'http:' && !local) {
    return { ok: false, erro: 'Esta página é HTTPS: o navegador bloqueia um servidor http://. Use um endereço https:// (túnel) ou abra a Estante pelo endereço http:// da rede local.' };
  }
  return { ok: true, url: u.origin + u.pathname.replace(/\/+$/, '') };
}
