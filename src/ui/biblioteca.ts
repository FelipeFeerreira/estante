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
  const [todos, posicoes, capas, comArquivo, catalogo] = await Promise.all([repo.livros(), repo.posicoes(), repo.capas(), repo.livrosComArquivo(), repo.configComPrefixo('catalogo:')]);
  // Mesmo arquivo = mesmo livro: se outro livro aponta para a pasta deste (`pdf`), este não aparece de novo.
  const apontados = new Set(todos.flatMap((l) => (l.pdf ? [l.pdf] : [])));
  const doRepo = (l: Livro) => catalogo.get(l.pdf ?? l.id);
  // Livros padrão do repositório primeiro; depois os mais recentes.
  const livros = todos
    .filter((l) => !apontados.has(l.id))
    .sort((a, b) => Number(doRepo(b) === 'padrao') - Number(doRepo(a) === 'padrao') || b.adicionadoEm.localeCompare(a.adicionadoEm));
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

  // Estante vazia e sem sincronização: um cartão único aponta para o botão ⇅ (o PDF mora no repositório privado).
  const buscado = !!sync && sync.ligado && sync.estado.fase === 'ocioso' && sync.estado.ultima !== null;
  if (livros.length === 0 && sync && !buscado) {
    const e = sync.estado.fase;
    const texto = !sync.ligado ? 'Conecte a sincronização para baixar' : e === 'erro' ? 'Sem conexão com o repositório. Toque em ⇅ para ver o motivo' : 'Procurando no seu repositório…';
    const cartaoPadrao = el(
      'button',
      { type: 'button', class: 'cartao-padrao', id: 'cartao-padrao' },
      el('span', { class: 'capa sem-capa' }, el('span', {}, 'D')),
      el('span', { class: 'legenda' }, el('strong', {}, 'A Divina Comédia'), el('span', {}, texto)),
    );
    cartaoPadrao.addEventListener('click', () => abrirSincronizacao(sync));
    grade.append(el('li', { class: 'cartao-catalogo' }, cartaoPadrao));
  }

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
          el('div', { class: 'legenda' }, el('strong', {}, l.titulo), el('span', {}, detalhe), ...(doRepo(l) ? [el('span', { class: 'selo-repo' }, 'do seu repositório')] : [])),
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
      ...(livros.length === 0 && (!sync || buscado)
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
