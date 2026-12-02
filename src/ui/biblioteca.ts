import { novoId } from '../core/notas';
import { percentualLido } from '../core/posicao';
import type { Livro } from '../core/tipos';
import { abrirDocumento, capaDoPdf, capitulosDoPdf, fecharDocumento, metadadosDoPdf } from '../pdf';
import type { Repositorio } from '../store/db';
import type { Controlador } from '../sync/controlador';
import { abrirSincronizacao } from './sincronizacao';
import { avisar, el } from './util';

/** Estante no formato de catálogo de streaming: capa grande, progresso por cima,
    toque abre o leitor. Sem capa, o cartão vira um bloco com as iniciais do título. */
export async function telaBiblioteca(raiz: HTMLElement, repo: Repositorio, sync?: Controlador): Promise<() => void> {
  raiz.replaceChildren();
  const [livros, posicoes, capas, comArquivo] = await Promise.all([repo.livros(), repo.posicoes(), repo.capas(), repo.livrosComArquivo()]);
  const posDe = new Map(posicoes.map((p) => [p.livroId, p]));

  const entrada = el('input', { type: 'file', accept: 'application/pdf,.pdf', class: 'oculto', id: 'arquivo' });
  const estado = el('p', { class: 'estado', role: 'status' });

  entrada.addEventListener('change', async () => {
    const arquivo = entrada.files?.[0];
    if (!arquivo) return;
    estado.textContent = `Lendo ${arquivo.name}…`;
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
      const capa = await capaDoPdf(doc);
      await fecharDocumento(doc);
      await repo.adicionarLivro(livro, buf);
      if (capa) await repo.salvarCapa(livro.id, capa);
      location.hash = `#/livro/${livro.id}`;
    } catch (e) {
      estado.textContent = '';
      avisar('Não consegui abrir esse PDF. Ele está protegido ou corrompido?');
      console.error(e);
    }
    entrada.value = '';
  });

  const grade = el('ul', { class: 'catalogo' });

  // Primeiro cartão: adicionar. Fica na grade, como um "continuar de onde parei".
  grade.append(
    el(
      'li',
      { class: 'cartao-catalogo' },
      el(
        'label',
        { class: 'cartao adicionar', for: 'arquivo' },
        el('span', { class: 'mais' }, '+'),
        el('span', { class: 'adicionar-txt' }, 'Adicionar PDF'),
      ),
    ),
  );

  for (const l of livros) {
    const pos = posDe.get(l.id);
    const pct = pos ? percentualLido(pos, l.paginas) : 0;
    const capa = capas.get(l.id);
    const semArquivo = !comArquivo.has(l.id);
    const detalhe = pos ? `p. ${pos.pagina} de ${l.paginas} · ${pct}%` : `${l.paginas} páginas`;
    const cartao = capa
      ? el('img', { class: 'capa', src: capa, alt: `Capa de ${l.titulo}`, loading: 'lazy' })
      : el(
          'div',
          { class: 'capa sem-capa' },
          el('span', {}, l.titulo.slice(0, 1).toUpperCase()),
        );

    grade.append(
      el(
        'li',
        { class: 'cartao-catalogo' },
        el(
          'a',
          { class: 'cartao', href: `#/livro/${l.id}` },
          el(
            'div',
            { class: 'moldura' },
            cartao,
            ...(semArquivo ? [el('span', { class: 'etiqueta-pdf' }, 'PDF ainda não baixado')] : []),
            ...(pct > 0 ? [el('div', { class: 'progresso-cartao' }, el('i', { style: `width:${pct}%` }))] : []),
          ),
          el('div', { class: 'legenda' }, el('strong', {}, l.titulo), el('span', {}, detalhe)),
        ),
      ),
    );
  }

  let botaoSync: HTMLButtonElement | null = null;
  const parar: (() => void)[] = [];
  if (sync) {
    const b = el('button', { type: 'button', class: 'sync-botao', id: 'sync-abrir', 'aria-label': 'Sincronização' }, '');
    const pintar = () => {
      const e = sync.estado;
      b.dataset.fase = e.fase;
      b.textContent = e.fase === 'desligada' ? '⇅ Conectar' : e.fase === 'sincronizando' ? '⇅ Sincronizando…' : e.fase === 'erro' ? '⇅ Offline' : e.pendentes > 0 ? `⇅ ${e.pendentes} a enviar` : '⇅ Em dia';
    };
    pintar();
    sync.addEventListener('estado', pintar);
    parar.push(() => sync.removeEventListener('estado', pintar));
    b.addEventListener('click', () => abrirSincronizacao(sync));
    botaoSync = b;
  }

  raiz.append(
    el(
      'main',
      { class: 'biblioteca' },
      el('header', { class: 'topo' }, el('h1', {}, 'Estante'), el('span', { class: 'contagem' }, `${livros.length} livro${livros.length === 1 ? '' : 's'}`), ...(botaoSync ? [botaoSync] : [])),
      ...(livros.length === 0
        ? [el('p', { class: 'vazio' }, 'Sua estante está vazia. Adicione um PDF seu: ele fica neste aparelho (e no seu repositório privado, se você conectar a sincronização).')]
        : []),
      grade,
      entrada,
      estado,
      el('p', { class: 'rodape-nota' }, 'Tudo fica neste aparelho. Se você conectar a sincronização (opcional), livros, posição, notas e marcações vão para um repositório privado do seu GitHub.'),
    ),
  );
  return () => parar.forEach((f) => f());
}
