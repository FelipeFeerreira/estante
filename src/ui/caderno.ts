import { cadernoMarkdown, criarAnotacao, filtrarAnotacoes, listarAnotacoes, rotuloPagina, type Anotacao } from '../core/caderno';
import { limparNota } from '../core/marcas';
import { editarNota } from '../core/notas';
import type { Repositorio } from '../store/db';
import { abas, avisar, baixar, dataBonita, el, folha } from './util';

/** Aba "Notas de livros": anotar sobre qualquer livro e ver todas as anotações. */
export async function telaCaderno(raiz: HTMLElement, repo: Repositorio): Promise<() => void> {
  raiz.replaceChildren();
  const livros = await repo.livros();
  let notas = await repo.todasNotas();
  let marcas = await repo.todasMarcas();
  let lista: Anotacao[] = [];

  const livro = el('input', { type: 'text', id: 'cad-livro', list: 'cad-livros', placeholder: 'Nome do livro', 'aria-label': 'Livro', maxlength: '150', autocomplete: 'off' });
  const sugestoes = el('datalist', { id: 'cad-livros' });
  const pagina = el('input', { type: 'number', id: 'cad-pagina', min: '1', inputmode: 'numeric', placeholder: 'Página (opcional)', 'aria-label': 'Página' });
  const texto = el('textarea', { id: 'cad-texto', rows: '4', placeholder: 'Sua anotação…', 'aria-label': 'Anotação' });
  const erro = el('p', { class: 'erro', role: 'alert' });
  const salvar = el('button', { type: 'submit', class: 'botao' }, 'Guardar anotação');
  const form = el('form', { class: 'caderno-form' }, livro, sugestoes, pagina, texto, erro, salvar);
  const busca = el('input', { type: 'search', id: 'cad-busca', placeholder: 'Procurar nas anotações', 'aria-label': 'Procurar' });
  const exportar = el('button', { type: 'button', class: 'botao sec' }, 'Exportar tudo (.md)');
  const titulo = el('h2', {}, '');
  const corpo = el('div', { class: 'lista-notas' });

  async function recarregar(): Promise<void> {
    notas = await repo.todasNotas();
    marcas = await repo.todasMarcas();
    desenhar();
  }

  function editar(a: Anotacao): void {
    const campo = el('textarea', { rows: '6', 'aria-label': 'Texto da nota' });
    campo.value = a.texto;
    const ok = el('button', { type: 'button', class: 'botao' }, 'Salvar');
    const cancelar = el('button', { type: 'button', class: 'botao sec' }, 'Cancelar');
    const d = folha(el('h2', {}, `${a.livro} · ${rotuloPagina(a.pagina)}`), campo, el('div', { class: 'acoes' }, cancelar, ok));
    cancelar.addEventListener('click', () => d.close());
    ok.addEventListener('click', async () => {
      try {
        if (a.tipo === 'nota') {
          const n = notas.find((x) => x.id === a.id);
          if (n) await repo.salvarNota(editarNota(n, campo.value));
        } else {
          const m = marcas.find((x) => x.id === a.id);
          if (m) await repo.salvarMarca({ ...m, nota: limparNota(campo.value) });
        }
        d.close();
        await recarregar();
      } catch (e) {
        avisar((e as Error).message);
      }
    });
  }

  function desenhar(): void {
    lista = listarAnotacoes(livros, notas, marcas);
    sugestoes.replaceChildren(...[...new Set([...livros.map((l) => l.titulo), ...lista.map((a) => a.livro)])].map((t) => el('option', { value: t })));
    const visiveis = filtrarAnotacoes(lista, busca.value);
    titulo.textContent = `Minhas anotações (${lista.length})`;
    exportar.disabled = lista.length === 0;
    corpo.replaceChildren();
    if (visiveis.length === 0) corpo.append(el('p', { class: 'vazio' }, lista.length ? 'Nada encontrado.' : 'Nenhuma anotação ainda.'));
    let atual = '';
    for (const a of visiveis) {
      if (a.livroId !== atual) {
        atual = a.livroId;
        corpo.append(el('h3', {}, a.livro, ...(a.temPdf ? [el('a', { href: `#/livro/${a.livroId}`, class: 'link' }, 'abrir livro')] : [])));
      }
      const ed = el('button', { type: 'button', class: 'link' }, 'editar');
      const ap = el('button', { type: 'button', class: 'link perigo' }, 'apagar');
      const item = el('article', { class: 'nota' }, el('div', { class: 'meta' }, `${rotuloPagina(a.pagina)} · ${dataBonita(a.criadoEm)}${a.tipo === 'marca' ? ' · marcação' : ''}`));
      if (a.trecho) item.append(el('blockquote', { class: 'trecho' }, a.trecho));
      item.append(el('p', {}, a.texto), el('div', { class: 'acoes-nota' }, ed, ap));
      corpo.append(item);
      ed.addEventListener('click', () => editar(a));
      ap.addEventListener('click', async () => {
        if (!confirm('Apagar esta anotação? Isso não pode ser desfeito.')) return;
        // Em marcação, apaga só o texto: a cor continua na página.
        if (a.tipo === 'nota') await repo.removerNota(a.id);
        else {
          const m = marcas.find((x) => x.id === a.id);
          if (m) await repo.salvarMarca({ ...m, nota: null });
        }
        await recarregar();
      });
    }
  }

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    erro.textContent = '';
    salvar.disabled = true;
    try {
      await repo.salvarNota(criarAnotacao({ titulo: livro.value, pagina: pagina.value, texto: texto.value }, livros, notas));
      texto.value = '';
      pagina.value = '';
      await recarregar();
      avisar('Anotação guardada.');
    } catch (e) {
      erro.textContent = (e as Error).message;
    }
    salvar.disabled = false;
  });
  busca.addEventListener('input', desenhar);
  exportar.addEventListener('click', () => baixar('minhas-anotacoes.md', cadernoMarkdown(lista)));

  raiz.append(
    el(
      'main',
      { class: 'biblioteca caderno' },
      el('header', { class: 'topo' }, el('h1', {}, 'Estante')),
      abas('notas'),
      form,
      titulo,
      busca,
      corpo,
      exportar,
      el('p', { class: 'rodape-nota' }, 'As anotações ficam neste aparelho, separadas dos PDFs. Com a sincronização conectada, vão também para o seu repositório privado.'),
    ),
  );
  desenhar();
  return () => {};
}
