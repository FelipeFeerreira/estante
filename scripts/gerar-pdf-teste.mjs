// Gera um PDF sintético (texto de enchimento, sem conteúdo didático) para testar o leitor.
// Uso: node scripts/gerar-pdf-teste.mjs [saida.pdf] [paginas]
import { writeFileSync } from 'node:fs';

const saida = process.argv[2] ?? 'prova-saida/livro-de-teste.pdf';
const paginas = Number(process.argv[3] ?? 320);
const porCapitulo = Math.ceil(paginas / 8);

const objetos = []; // índice 0 = objeto 1
const novo = (corpo) => objetos.push(corpo);

const nCap = Math.ceil(paginas / porCapitulo);
// Numeração: 1 catálogo, 2 páginas, 3 outlines, 4 fonte, 5 info, depois capítulos, depois (página, conteúdo)
const idCap = (i) => 6 + i;
const idPagina = (p) => 6 + nCap + (p - 1) * 2;
const idConteudo = (p) => idPagina(p) + 1;

novo('<< /Type /Catalog /Pages 2 0 R /Outlines 3 0 R /PageMode /UseOutlines >>');
novo(`<< /Type /Pages /Count ${paginas} /Kids [${Array.from({ length: paginas }, (_, i) => `${idPagina(i + 1)} 0 R`).join(' ')}] >>`);
novo(`<< /Type /Outlines /Count ${nCap} /First ${idCap(0)} 0 R /Last ${idCap(nCap - 1)} 0 R >>`);
novo('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
novo('<< /Title (Livro de Teste) /Author (Autora Ficticia) >>');
for (let i = 0; i < nCap; i++) {
  const pag = i * porCapitulo + 1;
  const prev = i > 0 ? ` /Prev ${idCap(i - 1)} 0 R` : '';
  const next = i < nCap - 1 ? ` /Next ${idCap(i + 1)} 0 R` : '';
  novo(`<< /Title (Capitulo ${i + 1}) /Parent 3 0 R${prev}${next} /Dest [${idPagina(pag)} 0 R /Fit] >>`);
}
for (let p = 1; p <= paginas; p++) {
  novo(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents ${idConteudo(p)} 0 R >>`);
  const linhas = [`BT /F1 20 Tf 50 780 Td (Pagina ${p} de ${paginas}) Tj ET`];
  if ((p - 1) % porCapitulo === 0) linhas.push(`BT /F1 28 Tf 50 730 Td (Capitulo ${(p - 1) / porCapitulo + 1}) Tj ET`);
  for (let l = 0; l < 38; l++) {
    linhas.push(`BT /F1 12 Tf 50 ${690 - l * 17} Td (Linha ${l + 1} da pagina ${p}: texto de teste do leitor, sem conteudo didatico.) Tj ET`);
  }
  const fluxo = linhas.join('\n');
  novo(`<< /Length ${fluxo.length} >>\nstream\n${fluxo}\nendstream`);
}

let pdf = '%PDF-1.4\n';
const posicoes = [];
objetos.forEach((corpo, i) => {
  posicoes.push(pdf.length);
  pdf += `${i + 1} 0 obj\n${corpo}\nendobj\n`;
});
const xref = pdf.length;
pdf += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`;
for (const pos of posicoes) pdf += `${String(pos).padStart(10, '0')} 00000 n \n`;
pdf += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
mkdirSync(dirname(saida), { recursive: true });
writeFileSync(saida, Buffer.from(pdf, 'latin1'));
console.log(`${saida}: ${paginas} páginas, ${(pdf.length / 1024).toFixed(0)} KB`);
