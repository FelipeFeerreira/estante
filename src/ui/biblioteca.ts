import { novoId } from '../core/notas';
import { percentualLido } from '../core/posicao';
import type { Livro } from '../core/tipos';
import { abrirDocumento, capitulosDoPdf, fecharDocumento, metadadosDoPdf } from '../pdf';
import type { Repositorio } from '../store/db';
import { avisar, el } from './util';

export async function telaBiblioteca(raiz: HTMLElement, repo: Repositorio): Promise<void> {
  raiz.replaceChildren();
  const [livros, posicoes] = await Promise.all([repo.livros(), repo.posicoes()]);
  const posDe = new Map(posicoes.map((p) => [p.livroId, p]));

  const entrada = el('input', { type: 'file', accept: 'application/pdf,.pdf', class: 'oculto', id: 'arquivo' });
  const estado = el('p', { class: 'estado', role: 'status' });
  const botao = el('label', { class: 'botao grande', for: 'arquivo' }, 'Adicionar PDF');

  entrada.addEventListener('change', async () => {
    const arquivo = entrada.files?.[0];
    if (!arquivo) return;
    estado.textContent = 'Lendo o PDF…';
    try {
      const buf = await arquivo.arrayBuffer();
      const doc = await abrirDocumento(buf);
      const meta = await metadadosDoPdf(doc, arquivo.name);
      const capitulos = await capitulosDoPdf(doc);
      const livro: Livro = {
        id: novoId('l'),
        titulo: meta.titulo,
        autor: meta.autor,
        paginas: doc.numPages,
        capitulos,
        adicionadoEm: new Date().toISOString(),
      };
      await fecharDocumento(doc);
      await repo.adicionarLivro(livro, buf);
      location.hash = `#/livro/${livro.id}`;
    } catch (e) {
      estado.textContent = '';
      avisar('Não consegui abrir esse PDF. Ele está protegido ou corrompido?');
      console.error(e);
    }
    entrada.value = '';
  });

  const lista = el('ul', { class: 'livros' });
  for (const l of livros) {
    const pos = posDe.get(l.id);
    const pct = pos ? percentualLido(pos, l.paginas) : 0;
    const linha = pos ? `p. ${pos.pagina} de ${l.paginas} · ${pct}%` : `${l.paginas} páginas · não começou`;
    lista.append(
      el(
        'li',
        {},
        el(
          'a',
          { class: 'livro', href: `#/livro/${l.id}` },
          el('strong', {}, l.titulo),
          el('span', { class: 'autor' }, l.autor || 'Autor desconhecido'),
          el('span', { class: 'prog' }, linha),
          el('span', { class: 'barra-prog' }, el('i', { style: `width:${pct}%` })),
        ),
      ),
    );
  }

  raiz.append(
    el(
      'main',
      { class: 'biblioteca' },
      el('h1', {}, 'Estante'),
      livros.length === 0
        ? el('p', { class: 'vazio' }, 'Nada aqui ainda. Adicione um PDF seu: ele fica só neste aparelho.')
        : lista,
      botao,
      entrada,
      estado,
    ),
  );
}
