/**
 * Caderno: todas as anotações, de qualquer livro (com PDF ou não), numa lista só.
 * Livro sem PDF não tem registro próprio: o título vai no `livroId` ("solto:Título"), então a nota
 * sincroniza no mesmo formato das outras, sem mudar o banco.
 */
import { novoId } from './notas';
import type { Livro, Marca, Nota } from './tipos';

const SOLTO = 'solto:';
const normal = (t: string) => t.replace(/\s+/g, ' ').trim();
const chave = (t: string) => normal(t).normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

export interface Anotacao {
  tipo: 'nota' | 'marca';
  id: string;
  livroId: string;
  livro: string;
  /** false = livro anotado sem PDF na estante. */
  temPdf: boolean;
  /** 0 = sobre o livro todo. */
  pagina: number;
  texto: string;
  trecho: string | null;
  criadoEm: string;
}

export const rotuloPagina = (pagina: number): string => (pagina > 0 ? `p. ${pagina}` : 'livro todo');

/** Nota feita no caderno. Título igual ao de um livro da estante liga a nota a ele. Página vazia = livro todo. */
export function criarAnotacao(entrada: { titulo: string; pagina: string; texto: string }, livros: readonly Livro[], notas: readonly Nota[], agora: Date = new Date(), id: string = novoId('n')): Nota {
  const titulo = normal(entrada.titulo).slice(0, 150);
  const texto = entrada.texto.trim();
  if (!titulo) throw new Error('Diga de qual livro é a anotação.');
  if (!texto) throw new Error('A nota precisa de texto.');
  const bruto = entrada.pagina.trim();
  const pagina = bruto === '' ? 0 : Number(bruto);
  if (!Number.isInteger(pagina) || pagina < 0) throw new Error('A página precisa ser um número inteiro.');
  const livro = livros.find((l) => chave(l.titulo) === chave(titulo));
  if (livro && pagina > livro.paginas) throw new Error(`Esse livro vai até a página ${livro.paginas}.`);
  // Mesmo livro sem PDF escrito com outra caixa ou acento: reaproveita o primeiro, para não duplicar.
  const solto = notas.find((n) => n.livroId.startsWith(SOLTO) && chave(n.livroId.slice(SOLTO.length)) === chave(titulo))?.livroId;
  const iso = agora.toISOString();
  return { id, livroId: livro?.id ?? solto ?? SOLTO + titulo, pagina, trecho: null, texto, criadoEm: iso, atualizadoEm: iso };
}

/** Notas e marcações com anotação, de todos os livros: por livro (alfabético) e, dentro dele, por página. */
export function listarAnotacoes(livros: readonly Livro[], notas: readonly Nota[], marcas: readonly Marca[]): Anotacao[] {
  const porId = new Map(livros.map((l) => [l.id, l]));
  const base = (livroId: string) => ({
    livroId,
    livro: porId.get(livroId)?.titulo ?? (livroId.startsWith(SOLTO) ? livroId.slice(SOLTO.length) : 'Livro fora da estante'),
    temPdf: porId.has(livroId),
  });
  const todas: Anotacao[] = [
    ...notas.map((n) => ({ ...base(n.livroId), tipo: 'nota' as const, id: n.id, pagina: n.pagina, texto: n.texto, trecho: n.trecho, criadoEm: n.criadoEm })),
    ...marcas.flatMap((m) => (m.nota ? [{ ...base(m.livroId), tipo: 'marca' as const, id: m.id, pagina: m.pagina, texto: m.nota, trecho: m.trecho, criadoEm: m.criadoEm }] : [])),
  ];
  return todas.sort((a, b) => a.livro.localeCompare(b.livro, 'pt-BR') || a.livroId.localeCompare(b.livroId) || a.pagina - b.pagina || a.criadoEm.localeCompare(b.criadoEm));
}

export function filtrarAnotacoes(lista: readonly Anotacao[], busca: string): Anotacao[] {
  const q = chave(busca);
  return q ? lista.filter((a) => chave(`${a.livro} ${a.texto} ${a.trecho ?? ''}`).includes(q)) : [...lista];
}

export function cadernoMarkdown(lista: readonly Anotacao[], agora: Date = new Date()): string {
  const linhas = ['# Minhas anotações de livros', '', `_${agora.toISOString().slice(0, 10)}_`];
  let atual = '';
  for (const a of lista) {
    if (a.livroId !== atual) {
      atual = a.livroId;
      linhas.push('', `## ${a.livro}`, '');
    }
    linhas.push(`- **${rotuloPagina(a.pagina)}** · ${a.criadoEm.slice(0, 10)} — ${a.texto.replace(/\n/g, '\n  ')}`);
    if (a.trecho) linhas.push(`  > ${a.trecho}`);
  }
  return linhas.join('\n') + '\n';
}
