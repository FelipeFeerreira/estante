import type { Livro } from '../core/tipos';
import { abrirDocumento, capaDoPdf, fecharDocumento } from '../pdf';
import type { Repositorio } from '../store/db';
import { avisar, el } from './util';

/**
 * Tela de um livro que veio de outro aparelho e ainda não tem o PDF aqui.
 * A estante sincroniza título, posição, capítulos, notas e marcações; o arquivo PDF não.
 */
export function telaAnexar(raiz: HTMLElement, repo: Repositorio, livro: Livro): void {
  raiz.replaceChildren();
  const entrada = el('input', { type: 'file', accept: 'application/pdf,.pdf', class: 'oculto', id: 'anexo' });
  const erro = el('p', { class: 'erro', role: 'alert' });
  entrada.addEventListener('change', async () => {
    const arquivo = entrada.files?.[0];
    if (!arquivo) return;
    erro.textContent = 'Conferindo o PDF…';
    try {
      const buf = await arquivo.arrayBuffer();
      const doc = await abrirDocumento(buf);
      const paginas = doc.numPages;
      if (paginas !== livro.paginas) {
        await fecharDocumento(doc);
        erro.textContent = `Este PDF tem ${paginas} páginas e o livro tem ${livro.paginas}. Escolha o mesmo arquivo que você usou no outro aparelho.`;
        entrada.value = '';
        return;
      }
      const capa = await capaDoPdf(doc);
      await fecharDocumento(doc);
      await repo.anexarArquivo(livro.id, buf);
      if (capa) await repo.salvarCapa(livro.id, capa);
      avisar('PDF anexado. Abrindo na sua posição.');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } catch (e) {
      erro.textContent = 'Não consegui abrir esse PDF.';
      console.error(e);
    }
  });
  raiz.append(
    el(
      'main',
      { class: 'biblioteca' },
      el('a', { href: '#/', class: 'link' }, '← Estante'),
      el('h1', {}, livro.titulo),
      el('p', { class: 'autor' }, `${livro.autor || 'Autor desconhecido'} · ${livro.paginas} páginas`),
      el('p', {}, 'Este livro foi adicionado em outro aparelho. Suas notas, marcações, capítulos e posição já estão aqui, mas o arquivo PDF não é sincronizado: ele fica no aparelho onde foi adicionado.'),
      el('p', {}, 'Para ler neste aparelho, escolha o mesmo PDF.'),
      el('label', { class: 'botao grande', for: 'anexo' }, 'Escolher o PDF deste livro'),
      entrada,
      erro,
    ),
  );
}
