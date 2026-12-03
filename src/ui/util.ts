export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...filhos: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else e.setAttribute(k, v);
  }
  e.append(...filhos);
  return e;
}

export function baixar(nome: string, texto: string): void {
  const blob = new Blob([texto], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: nome });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function dataBonita(iso: string): string {
  return new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function avisar(texto: string): void {
  const t = el('div', { class: 'aviso', role: 'status' }, texto);
  document.body.append(t);
  setTimeout(() => t.remove(), 2600);
}

/** Folha de baixo (dialog modal). Fecha ao tocar fora e some do DOM ao fechar. */
export function folha(...filhos: Node[]): HTMLDialogElement {
  const d = el('dialog', { class: 'folha' }, ...filhos);
  d.addEventListener('close', () => d.remove());
  d.addEventListener('click', (e) => {
    if (e.target === d) d.close();
  });
  document.body.append(d);
  d.showModal();
  return d;
}

export function haQuanto(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 10) return 'agora há pouco';
  if (s < 60) return `há ${s} s`;
  if (s < 3600) return `há ${Math.round(s / 60)} min`;
  return `há ${Math.round(s / 3600)} h`;
}

export function abas(atual: 'estante' | 'notas'): HTMLElement {
  const aba = (id: 'estante' | 'notas', href: string, nome: string) => el('a', { href, class: 'aba', ...(id === atual ? { 'aria-current': 'page' } : {}) }, nome);
  return el('nav', { class: 'abas' }, aba('estante', '#/', 'Estante'), aba('notas', '#/notas', 'Notas de livros'));
}
