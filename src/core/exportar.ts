import { capituloDaPagina } from './capitulos';
import { ordenarNotas } from './notas';
import type { Capitulo, Livro, Nota } from './tipos';

const SEM_CAPITULO = 'Sem capítulo';

/** Data local AAAA-MM-DD (o Obsidian reconhece como propriedade de data). */
export function dataLocal(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Texto YAML entre aspas duplas (JSON é YAML válido para strings). */
function yamlTexto(s: string): string {
  return JSON.stringify(s.replace(/\s+/g, ' ').trim());
}

/** Indenta continuação de item de lista em 2 espaços, preservando parágrafos. */
function itemDeLista(prefixo: string, texto: string): string {
  const linhas = texto.replace(/\r\n?/g, '\n').trim().split('\n');
  const [primeira, ...resto] = linhas;
  return [prefixo + (primeira ?? ''), ...resto.map((l) => (l.trim() === '' ? '' : `  ${l}`))].join('\n');
}

export function nomeDeArquivo(titulo: string, sufixo = ''): string {
  const base =
    titulo
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'livro';
  return `${base}${sufixo ? '-' + sufixo : ''}.md`;
}

function blocoDeNota(nota: Nota): string {
  const cabeca = `- **p. ${nota.pagina}** · ${dataLocal(nota.criadoEm)} — `;
  const partes = [itemDeLista(cabeca, nota.texto)];
  if (nota.trecho) partes.push(itemDeLista('  > ', nota.trecho.replace(/\n/g, ' ')));
  return partes.join('\n');
}

export interface OpcoesExportacao {
  /** Quando informado, exporta só as notas desse capítulo e o grava no frontmatter. */
  capitulo?: Capitulo;
  /** Data da exportação (injetável para teste). */
  agora?: Date;
}

/**
 * Markdown pronto para o Obsidian: frontmatter simples (livro, autor, capítulo(s), data)
 * e as notas em lista, agrupadas por capítulo, na ordem de leitura.
 */
export function exportarMarkdown(livro: Livro, notas: readonly Nota[], opcoes: OpcoesExportacao = {}): string {
  const agora = opcoes.agora ?? new Date();
  const capitulos = livro.capitulos;
  const daqui = ordenarNotas(notas.filter((n) => n.livroId === livro.id));

  const grupos = new Map<string, Nota[]>();
  for (const n of daqui) {
    const cap = capituloDaPagina(capitulos, n.pagina);
    if (opcoes.capitulo && cap?.titulo !== opcoes.capitulo.titulo) continue;
    if (opcoes.capitulo && cap?.pagina !== opcoes.capitulo.pagina) continue;
    const chave = cap ? cap.titulo : SEM_CAPITULO;
    const lista = grupos.get(chave) ?? [];
    lista.push(n);
    grupos.set(chave, lista);
  }

  const frontmatter = ['---', `livro: ${yamlTexto(livro.titulo)}`, `autor: ${yamlTexto(livro.autor || 'Desconhecido')}`];
  if (opcoes.capitulo) {
    frontmatter.push(`capitulo: ${yamlTexto(opcoes.capitulo.titulo)}`);
  } else if (capitulos.length > 0) {
    frontmatter.push(`capitulos: [${capitulos.map((c) => yamlTexto(c.titulo)).join(', ')}]`);
  }
  frontmatter.push(`data: ${dataLocal(agora)}`, '---');

  const corpo: string[] = [`# ${livro.titulo.replace(/\s+/g, ' ').trim()}`];
  if (grupos.size === 0) corpo.push('', '_Sem notas ainda._');

  const ordem = [...capitulos.map((c) => c.titulo), SEM_CAPITULO];
  const jaEscritos = new Set<string>();
  for (const titulo of ordem) {
    const lista = grupos.get(titulo);
    if (!lista || jaEscritos.has(titulo)) continue;
    jaEscritos.add(titulo);
    corpo.push('', `## ${titulo.replace(/\s+/g, ' ').trim()}`, '', lista.map(blocoDeNota).join('\n'));
  }

  return [...frontmatter, '', ...corpo].join('\n') + '\n';
}
