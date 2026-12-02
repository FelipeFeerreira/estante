import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { limparCapitulos } from './core/capitulos';
import type { Capitulo } from './core/tipos';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export { pdfjs };
export type Documento = pdfjs.PDFDocumentProxy;

export function fecharDocumento(doc: Documento): Promise<void> {
  return doc.loadingTask.destroy();
}

export async function abrirDocumento(dados: ArrayBuffer): Promise<Documento> {
  // slice(): o PDF.js passa o buffer ao worker e o esvazia; o original continua no banco.
  return pdfjs.getDocument({ data: new Uint8Array(dados.slice(0)) }).promise;
}

type ItemOutline = { title: string; dest: unknown; items?: ItemOutline[] };

async function paginaDoDestino(doc: Documento, dest: unknown): Promise<number | null> {
  try {
    const alvo = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
    if (!Array.isArray(alvo) || alvo.length === 0) return null;
    const ref = alvo[0];
    if (typeof ref === 'number') return ref + 1;
    if (ref && typeof ref === 'object') return (await doc.getPageIndex(ref as never)) + 1;
  } catch {
    /* destino quebrado: ignora esse item */
  }
  return null;
}

/** Capítulos a partir do índice (outline) do PDF, até 2 níveis. Sem índice, lista vazia. */
export async function capitulosDoPdf(doc: Documento): Promise<Capitulo[]> {
  const raiz = (await doc.getOutline().catch(() => null)) as ItemOutline[] | null;
  if (!raiz) return [];
  const achados: Capitulo[] = [];
  const visitar = async (itens: ItemOutline[], nivel: number) => {
    for (const it of itens) {
      if (achados.length >= 500) return;
      const pagina = await paginaDoDestino(doc, it.dest);
      if (pagina) achados.push({ titulo: it.title, pagina });
      if (nivel < 2 && it.items?.length) await visitar(it.items, nivel + 1);
    }
  };
  await visitar(raiz, 1);
  return limparCapitulos(achados, doc.numPages);
}

export async function metadadosDoPdf(doc: Documento, nomeArquivo: string): Promise<{ titulo: string; autor: string }> {
  const meta = await doc.getMetadata().catch(() => null);
  const info = (meta?.info ?? {}) as Record<string, unknown>;
  const titulo = String(info.Title ?? '').trim() || nomeArquivo.replace(/\.pdf$/i, '').trim() || 'Sem título';
  const autor = String(info.Author ?? '').trim();
  return { titulo, autor };
}
