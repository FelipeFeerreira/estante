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

/* Recursos que o PDF.js busca em tempo de execução (copiados para public/pdfjs por
   scripts/copiar-pdfjs.mjs). Sem eles, PDF escaneado abre em branco: o JBIG2 falha
   com "JBig2 failed to initialize" e a página aparece vazia. */
function recurso(pasta: string): string {
  // URL absoluta: o worker resolve caminho relativo a partir de /assets/, não da página.
  return new URL(`pdfjs/${pasta}/`, globalThis.document.baseURI).href;
}

export async function abrirDocumento(dados: ArrayBuffer): Promise<Documento> {
  // slice(): o PDF.js passa o buffer ao worker e o esvazia; o original continua no banco.
  return pdfjs.getDocument({
    data: new Uint8Array(dados.slice(0)),
    wasmUrl: recurso('wasm'),
    cMapUrl: recurso('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: recurso('standard_fonts'),
    iccUrl: recurso('iccs'),
  }).promise;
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

/** Título a partir do nome do arquivo: sem .pdf, sem _ e -, sem números longos (ISBN). */
export function tituloDoNome(nome: string): string {
  const limpo = nome
    .replace(/\.pdf$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\d{9,}\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return limpo || 'Sem título';
}

export async function metadadosDoPdf(doc: Documento, nomeArquivo: string): Promise<{ titulo: string; autor: string }> {
  const meta = await doc.getMetadata().catch(() => null);
  const info = (meta?.info ?? {}) as Record<string, unknown>;
  const titulo = String(info.Title ?? '').trim() || tituloDoNome(nomeArquivo);
  const autor = String(info.Author ?? '').trim();
  return { titulo, autor };
}

/** Capa da estante: página 1 renderizada em 400 px de largura, JPEG.
    Fundo branco explícito porque muitos PDFs desenham texto sem fundo. */
export async function capaDoPdf(doc: Documento): Promise<string> {
  try {
    const pagina = await doc.getPage(1);
    const base = pagina.getViewport({ scale: 1 });
    const escala = 400 / base.width;
    const vp = pagina.getViewport({ scale: escala });
    const tela = globalThis.document.createElement('canvas');
    tela.width = Math.max(1, Math.round(vp.width));
    tela.height = Math.max(1, Math.round(vp.height));
    const ctx = tela.getContext('2d');
    if (!ctx) return '';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, tela.width, tela.height);
    await pagina.render({ canvas: tela, canvasContext: ctx, viewport: vp }).promise;
    return tela.toDataURL('image/jpeg', 0.82);
  } catch {
    return '';
  }
}
