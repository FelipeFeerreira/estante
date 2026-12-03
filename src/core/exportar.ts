import { rotuloPagina } from './caderno';
import { capituloDaPagina, faixaDoCapitulo } from './capitulos';
import { CORES, ordenarMarcas } from './marcas';
import { ordenarNotas } from './notas';
import type { Capitulo, Livro, Marca, Nota } from './tipos';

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
  const cabeca = `- **${rotuloPagina(nota.pagina)}** · ${dataLocal(nota.criadoEm)} — `;
  const partes = [itemDeLista(cabeca, nota.texto)];
  if (nota.trecho) partes.push(itemDeLista('  > ', nota.trecho.replace(/\n/g, ' ')));
  return partes.join('\n');
}

function blocoDeMarca(m: Marca): string {
  const nome = CORES.find((c) => c.id === m.cor)?.id ?? m.cor;
  const area = `x ${m.x}%, y ${m.y}%, ${m.w}×${m.h}%`;
  const base = `- **p. ${m.pagina}** · cor: ${nome} · área ${area}`;
  const linha = m.trecho ? itemDeLista(`${base} — `, m.trecho.replace(/\n/g, ' ')) : base;
  // Nota da marcação: sub-linha em citação, uma por linha do texto. Sem nota, nada é escrito.
  if (!m.nota) return linha;
  const citada = m.nota.replace(/\r\n?/g, '\n').split('\n').map((l) => `  > ${l}`.trimEnd());
  return [linha, ...citada].join('\n');
}

const faixaTexto = (ini: number, fim: number) => (ini === fim ? `p. ${ini}` : `p. ${ini}–${fim}`);

export interface OpcoesExportacao {
  /** Marcações coloridas do livro (cor + página + área). */
  marcas?: readonly Marca[];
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
  const total = livro.paginas;
  const alvo = opcoes.capitulo;
  const deste = (pagina: number) => {
    const cap = capituloDaPagina(capitulos, pagina, total);
    if (alvo && (cap?.titulo !== alvo.titulo || cap?.pagina !== alvo.pagina)) return { incluir: false, cap };
    return { incluir: true, cap };
  };

  const notasPor = new Map<string, Nota[]>();
  for (const n of ordenarNotas(notas.filter((x) => x.livroId === livro.id))) {
    const { incluir, cap } = deste(n.pagina);
    if (!incluir) continue;
    const chave = cap ? cap.titulo : SEM_CAPITULO;
    notasPor.set(chave, [...(notasPor.get(chave) ?? []), n]);
  }
  const marcasPor = new Map<string, Marca[]>();
  for (const m of ordenarMarcas((opcoes.marcas ?? []).filter((x) => x.livroId === livro.id))) {
    const { incluir, cap } = deste(m.pagina);
    if (!incluir) continue;
    const chave = cap ? cap.titulo : SEM_CAPITULO;
    marcasPor.set(chave, [...(marcasPor.get(chave) ?? []), m]);
  }

  const frontmatter = ['---', `livro: ${yamlTexto(livro.titulo)}`, `autor: ${yamlTexto(livro.autor || 'Desconhecido')}`];
  if (alvo) {
    const f = faixaDoCapitulo(capitulos, alvo, total);
    frontmatter.push(`capitulo: ${yamlTexto(alvo.titulo)}`, `paginas: "${f.inicio}-${f.fim}"`);
  } else if (capitulos.length > 0) {
    frontmatter.push(`capitulos: [${capitulos.map((c) => yamlTexto(c.titulo)).join(', ')}]`);
  }
  frontmatter.push(`data: ${dataLocal(agora)}`, '---');

  const corpo: string[] = [`# ${livro.titulo.replace(/\s+/g, ' ').trim()}`];
  if (notasPor.size === 0 && marcasPor.size === 0) corpo.push('', '_Sem notas ainda._');

  const escritos = new Set<string>();
  const secao = (titulo: string, cap: Capitulo | null) => {
    if (escritos.has(titulo)) return;
    const notasDoCap = notasPor.get(titulo);
    const marcasDoCap = marcasPor.get(titulo);
    // Capítulo com faixa definida pelo usuário aparece sempre (a faixa é informação); os demais, só com conteúdo.
    const mostrar = !!notasDoCap || !!marcasDoCap || (cap?.fim !== undefined && (!alvo || alvo.titulo === cap.titulo));
    if (!mostrar) return;
    escritos.add(titulo);
    corpo.push('', `## ${titulo.replace(/\s+/g, ' ').trim()}`);
    if (cap) {
      const f = faixaDoCapitulo(capitulos, cap, total);
      corpo.push('', `_${faixaTexto(f.inicio, f.fim)}_`);
    }
    if (notasDoCap) corpo.push('', notasDoCap.map(blocoDeNota).join('\n'));
    if (marcasDoCap) corpo.push('', '**Marcações**', '', marcasDoCap.map(blocoDeMarca).join('\n'));
  };
  for (const c of capitulos) secao(c.titulo, c);
  secao(SEM_CAPITULO, null);

  return [...frontmatter, '', ...corpo].join('\n') + '\n';
}
