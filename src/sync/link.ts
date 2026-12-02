/**
 * Código por link: https://…/estante/#codigo=<token>
 * O token vem no FRAGMENTO (depois do #), que o navegador nunca envia a servidor algum.
 * Mesmo assim o app o apaga da barra de endereço assim que abre (history.replaceState).
 */

/** Formato de um token do GitHub (fine-grained `github_pat_…` ou clássico `ghp_…`): só letras, números, _ . - */
export function codigoPareceValido(t: string): boolean {
  return /^[A-Za-z0-9_.-]{20,255}$/.test(t);
}

/** Lê `#codigo=…` de um hash. `null` se o hash não for desse tipo (ex.: `#/livro/x`). */
export function extrairCodigoDoHash(hash: string): string | null {
  const m = hash.match(/^#codigo=([^&]*)/);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1] ?? '').trim();
  } catch {
    return '';
  }
}

/** Tira o fragmento da barra de endereço sem recarregar e sem deixar entrada nova no histórico. */
export function limparFragmento(): void {
  history.replaceState(null, '', location.pathname + location.search);
}
