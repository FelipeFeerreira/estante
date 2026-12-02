/* Copia os recursos do PDF.js que o navegador precisa baixar em tempo de execução:
   wasm (JBIG2, JPX, qcms), tabelas de CMap, fontes padrão e perfis ICC.
   Sem isso, PDF escaneado abre em branco: é o caso do JBIG2, que falha com
   "JBig2 failed to initialize" quando o .wasm não está no servidor. */
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const origem = join(raiz, 'node_modules', 'pdfjs-dist');
const destino = join(raiz, 'public', 'pdfjs');
const pastas = ['wasm', 'cmaps', 'standard_fonts', 'iccs'];

mkdirSync(destino, { recursive: true });
for (const pasta of pastas) {
  const de = join(origem, pasta);
  if (!existsSync(de)) {
    console.warn('aviso: pasta ausente no pdfjs-dist: ' + pasta);
    continue;
  }
  cpSync(de, join(destino, pasta), { recursive: true });
}
console.log('PDF.js: recursos copiados para public/pdfjs (' + pastas.join(', ') + ')');
