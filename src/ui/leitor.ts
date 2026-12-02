import 'pdfjs-dist/web/pdf_viewer.css';
import { adicionarCapitulo, capituloDaPagina, removerCapitulo } from '../core/capitulos';
import { exportarMarkdown, nomeDeArquivo } from '../core/exportar';
import { criarNota, editarNota, ordenarNotas } from '../core/notas';
import {
  criarPosicao,
  percentualLido,
  posicaoParaRolagem,
  rolagemParaPosicao,
} from '../core/posicao';
import type { Capitulo, Livro, Nota } from '../core/tipos';
import { abrirDocumento, fecharDocumento, pdfjs, type Documento } from '../pdf';
import type { Repositorio } from '../store/db';
import { avisar, baixar, dataBonita, el } from './util';

const GAP = 8;
const LARGURA_MAX = 900;

interface Renderizada {
  cancelar(): void;
  div: HTMLElement;
}

function dialogo(...filhos: Node[]): HTMLDialogElement {
  const d = el('dialog', { class: 'folha' }, ...filhos);
  d.addEventListener('close', () => d.remove());
  d.addEventListener('click', (e) => {
    if (e.target === d) d.close();
  });
  document.body.append(d);
  d.showModal();
  return d;
}

export async function telaLeitor(raiz: HTMLElement, repo: Repositorio, id: string): Promise<() => void> {
  raiz.replaceChildren();
  const achado = await repo.livro(id);
  const dados = achado ? await repo.arquivo(id) : undefined;
  if (!achado || !dados) {
    raiz.append(el('main', { class: 'biblioteca' }, el('p', {}, 'Livro não encontrado.'), el('a', { href: '#/', class: 'botao' }, 'Voltar')));
    return () => {};
  }

  const livro: Livro = achado;
  const doc: Documento = await abrirDocumento(dados);
  const total = livro.paginas;
  const primeira = await doc.getPage(1);
  const vp1 = primeira.getViewport({ scale: 1 });
  const razoes: number[] = new Array(total).fill(vp1.height / vp1.width);
  const alturas: number[] = new Array(total).fill(0);
  let largura = 0;

  const rotulo = el('span', { class: 'rotulo' }, '');
  const topo = el('header', { class: 'barra topo' }, el('a', { href: '#/', class: 'voltar', 'aria-label': 'Voltar à estante' }, '←'), el('strong', { class: 'titulo' }, livro.titulo), rotulo);
  const botCap = el('button', { type: 'button' }, 'Capítulos');
  const botNota = el('button', { type: 'button', class: 'principal' }, 'Nota');
  const botNotas = el('button', { type: 'button' }, 'Notas');
  const botNoite = el('button', { type: 'button' }, 'Noite');
  const base = el('nav', { class: 'barra base' }, botCap, botNota, botNotas, botNoite);
  const paginasEl = el('div', { class: 'paginas' });
  const rolagem = el('div', { class: 'rolagem', id: 'rolagem' }, paginasEl);
  const leitor = el('div', { class: 'leitor barras' }, topo, rolagem, base);
  raiz.append(leitor);

  const divs: HTMLElement[] = [];
  for (let i = 0; i < total; i++) {
    const d = el('div', { class: 'pagina', 'data-p': String(i + 1) });
    divs.push(d);
    paginasEl.append(d);
  }

  /* ---------- layout ---------- */
  function layout(): void {
    largura = Math.max(200, Math.min(LARGURA_MAX, rolagem.clientWidth));
    paginasEl.style.width = `${largura}px`;
    for (let i = 0; i < total; i++) {
      alturas[i] = Math.round(largura * (razoes[i] ?? 1.4));
      const d = divs[i]!;
      d.style.width = `${largura}px`;
      d.style.height = `${alturas[i]}px`;
    }
  }
  const posAtual = () => rolagemParaPosicao(rolagem.scrollTop, alturas, GAP);
  const irPara = (pos: { pagina: number; deslocamento: number }) => {
    rolagem.scrollTop = posicaoParaRolagem(pos, alturas, GAP);
  };

  /* ---------- renderização sob demanda ---------- */
  let fechado = false;
  const renderizadas = new Map<number, Renderizada>();
  const visiveis = new Set<number>();

  async function renderizar(i: number): Promise<void> {
    if (renderizadas.has(i)) return;
    const div = divs[i]!;
    let cancelado = false;
    let tarefa: { cancel(): void } | null = null;
    renderizadas.set(i, {
      div,
      cancelar() {
        cancelado = true;
        tarefa?.cancel();
      },
    });
    try {
      const pagina = await doc.getPage(i + 1);
      if (cancelado) return;
      const base1 = pagina.getViewport({ scale: 1 });
      const razao = base1.height / base1.width;
      if (Math.abs(razao - (razoes[i] ?? razao)) > 0.01) {
        razoes[i] = razao;
        const antes = alturas[i] ?? 0;
        alturas[i] = Math.round(largura * razao);
        div.style.height = `${alturas[i]}px`;
        if (div.offsetTop < rolagem.scrollTop) rolagem.scrollTop += (alturas[i] ?? 0) - antes;
      }
      const vp = pagina.getViewport({ scale: largura / base1.width });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const canvas = el('canvas');
      canvas.width = Math.floor(vp.width * dpr);
      canvas.height = Math.floor(vp.height * dpr);
      canvas.style.width = `${Math.floor(vp.width)}px`;
      canvas.style.height = `${Math.floor(vp.height)}px`;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const render = pagina.render({
        canvas,
        canvasContext: ctx,
        viewport: vp,
        transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
      });
      tarefa = render;
      await render.promise;
      if (cancelado) return;

      const camadaTexto = el('div', { class: 'textLayer' });
      camadaTexto.style.setProperty('--scale-factor', String(vp.scale));
      camadaTexto.style.setProperty('--total-scale-factor', String(vp.scale));
      camadaTexto.style.setProperty('--user-unit', '1');
      div.replaceChildren(canvas, camadaTexto);
      const camada = new pdfjs.TextLayer({ textContentSource: pagina.streamTextContent(), container: camadaTexto, viewport: vp });
      await camada.render();
      pagina.cleanup();
    } catch (e) {
      if (fechado) return;
      if ((e as { name?: string }).name !== 'RenderingCancelledException' && !cancelado) console.error(e);
      if (!cancelado) renderizadas.delete(i);
    }
  }

  function descarregar(i: number): void {
    const r = renderizadas.get(i);
    if (!r) return;
    r.cancelar();
    r.div.replaceChildren();
    renderizadas.delete(i);
  }

  const observador = new IntersectionObserver(
    (entradas) => {
      for (const e of entradas) {
        const i = Number((e.target as HTMLElement).dataset.p) - 1;
        if (e.isIntersecting) {
          visiveis.add(i);
          void renderizar(i);
        } else {
          visiveis.delete(i);
          descarregar(i);
        }
      }
    },
    { root: rolagem, rootMargin: '150% 0px' },
  );

  /* ---------- posição ---------- */
  let pronto = false;
  let timerSalvar: ReturnType<typeof setTimeout> | undefined;
  const salvar = () => {
    clearTimeout(timerSalvar);
    if (!pronto) return;
    void repo.salvarPosicao(criarPosicao(id, posAtual(), total));
  };
  let quadro = 0;
  function atualizarRotulo(): void {
    const p = posAtual();
    rotulo.textContent = `p. ${p.pagina}/${total} · ${percentualLido(p, total)}%`;
  }
  rolagem.addEventListener(
    'scroll',
    () => {
      if (pronto) leitor.classList.remove('barras');
      cancelAnimationFrame(quadro);
      quadro = requestAnimationFrame(atualizarRotulo);
      clearTimeout(timerSalvar);
      timerSalvar = setTimeout(salvar, 300);
    },
    { passive: true },
  );
  const aoSair = () => {
    if (document.visibilityState === 'hidden') salvar();
  };
  document.addEventListener('visibilitychange', aoSair);
  window.addEventListener('pagehide', salvar);

  /* ---------- toque alterna as barras ---------- */
  rolagem.addEventListener('click', () => {
    if (window.getSelection()?.toString().trim()) return;
    leitor.classList.toggle('barras');
  });

  /* ---------- modo noite ---------- */
  const aplicarNoite = (ligado: boolean) => {
    leitor.classList.toggle('noite', ligado);
    botNoite.textContent = ligado ? 'Dia' : 'Noite';
  };
  aplicarNoite(localStorage.getItem('estante-noite') === '1');
  botNoite.addEventListener('click', () => {
    const ligado = !leitor.classList.contains('noite');
    localStorage.setItem('estante-noite', ligado ? '1' : '0');
    aplicarNoite(ligado);
  });

  /* ---------- trecho selecionado ---------- */
  let selecao: { texto: string; pagina: number } | null = null;
  let timerLimpar: ReturnType<typeof setTimeout> | undefined;
  const aoSelecionar = () => {
    const s = window.getSelection();
    const texto = s?.toString().trim() ?? '';
    if (!s || s.isCollapsed || !texto) {
      clearTimeout(timerLimpar);
      timerLimpar = setTimeout(() => {
        selecao = null;
        botNota.textContent = 'Nota';
      }, 3000);
      return;
    }
    const no = s.anchorNode;
    const origem = no instanceof Element ? no : no?.parentElement;
    const pagina = origem?.closest<HTMLElement>('.pagina');
    if (pagina && paginasEl.contains(pagina)) {
      clearTimeout(timerLimpar);
      selecao = { texto: texto.slice(0, 600), pagina: Number(pagina.dataset.p) };
      botNota.textContent = 'Anotar trecho';
    }
  };
  document.addEventListener('selectionchange', aoSelecionar);
  for (const b of [botCap, botNota, botNotas, botNoite]) b.addEventListener('mousedown', (e) => e.preventDefault());

  /* ---------- notas ---------- */
  let notas: Nota[] = await repo.notas(id);
  const capAtual = () => capituloDaPagina(livro.capitulos, posAtual().pagina);

  function irParaPagina(pagina: number): void {
    irPara({ pagina, deslocamento: 0 });
    atualizarRotulo();
  }

  function abrirNota(existente?: Nota): void {
    const pagina = existente?.pagina ?? selecao?.pagina ?? posAtual().pagina;
    let trecho = existente ? existente.trecho : (selecao?.texto ?? null);
    const cap = capituloDaPagina(livro.capitulos, pagina);
    const texto = el('textarea', { rows: '5', placeholder: 'Escreva sua nota…', 'aria-label': 'Texto da nota' });
    texto.value = existente?.texto ?? '';
    const cabeca = el('h2', {}, `${existente ? 'Editar nota' : 'Nova nota'} · p. ${pagina}${cap ? ' · ' + cap.titulo : ''}`);
    const citacao = el('blockquote', { class: 'trecho' });
    const tirar = el('button', { type: 'button', class: 'link' }, 'tirar trecho');
    const caixa = el('div', { class: 'caixa-trecho' }, citacao, tirar);
    const mostrarTrecho = () => {
      caixa.hidden = !trecho;
      citacao.textContent = trecho ?? '';
    };
    mostrarTrecho();
    tirar.addEventListener('click', () => {
      trecho = null;
      mostrarTrecho();
    });
    const salvarBt = el('button', { type: 'button', class: 'botao' }, 'Salvar');
    const cancelar = el('button', { type: 'button', class: 'botao sec' }, 'Cancelar');
    const d = dialogo(cabeca, caixa, texto, el('div', { class: 'acoes' }, cancelar, salvarBt));
    cancelar.addEventListener('click', () => d.close());
    salvarBt.addEventListener('click', async () => {
      try {
        const nota = existente ? { ...editarNota(existente, texto.value), trecho } : criarNota({ livroId: id, pagina, texto: texto.value, trecho }, total);
        await repo.salvarNota(nota);
        notas = [...notas.filter((n) => n.id !== nota.id), nota];
        selecao = null;
        botNota.textContent = 'Nota';
        window.getSelection()?.removeAllRanges();
        d.close();
        avisar('Nota guardada.');
      } catch (e) {
        avisar((e as Error).message);
      }
    });
    texto.focus();
  }
  botNota.addEventListener('click', () => abrirNota());

  function exportar(capitulo?: Capitulo): void {
    const md = exportarMarkdown(livro, notas, capitulo ? { capitulo } : {});
    baixar(nomeDeArquivo(livro.titulo, capitulo ? capitulo.titulo : ''), md);
  }

  function abrirNotas(): void {
    const corpo = el('div', { class: 'lista-notas' });
    const ordenadas = ordenarNotas(notas);
    if (ordenadas.length === 0) corpo.append(el('p', { class: 'vazio' }, 'Nenhuma nota ainda. Toque em “Nota” enquanto lê.'));
    let ultimoCap: string | null = null;
    for (const n of ordenadas) {
      const cap = capituloDaPagina(livro.capitulos, n.pagina);
      const nome = cap ? cap.titulo : 'Sem capítulo';
      if (nome !== ultimoCap) {
        corpo.append(el('h3', {}, nome));
        ultimoCap = nome;
      }
      const ir = el('button', { type: 'button', class: 'link' }, 'ir');
      const ed = el('button', { type: 'button', class: 'link' }, 'editar');
      const ap = el('button', { type: 'button', class: 'link perigo' }, 'apagar');
      const item = el('article', { class: 'nota' }, el('div', { class: 'meta' }, `p. ${n.pagina} · ${dataBonita(n.criadoEm)}`));
      if (n.trecho) item.append(el('blockquote', { class: 'trecho' }, n.trecho));
      item.append(el('p', {}, n.texto), el('div', { class: 'acoes-nota' }, ir, ed, ap));
      corpo.append(item);
      ir.addEventListener('click', () => {
        d.close();
        irParaPagina(n.pagina);
      });
      ed.addEventListener('click', () => {
        d.close();
        abrirNota(n);
      });
      ap.addEventListener('click', async () => {
        if (!confirm('Apagar esta nota? Isso não pode ser desfeito.')) return;
        await repo.removerNota(n.id);
        notas = notas.filter((x) => x.id !== n.id);
        d.close();
        abrirNotas();
      });
    }
    const expLivro = el('button', { type: 'button', class: 'botao' }, 'Exportar livro (.md)');
    const cap = capAtual();
    const expCap = el('button', { type: 'button', class: 'botao sec' }, cap ? `Exportar “${cap.titulo}”` : 'Exportar capítulo');
    expCap.disabled = !cap;
    const fechar = el('button', { type: 'button', class: 'link' }, 'fechar');
    const d = dialogo(el('h2', {}, `Notas (${notas.length})`), corpo, el('div', { class: 'acoes' }, expCap, expLivro), fechar);
    expLivro.addEventListener('click', () => exportar());
    expCap.addEventListener('click', () => cap && exportar(cap));
    fechar.addEventListener('click', () => d.close());
  }
  botNotas.addEventListener('click', abrirNotas);

  /* ---------- capítulos ---------- */
  function abrirCapitulos(): void {
    const lista = el('ul', { class: 'capitulos' });
    for (const c of livro.capitulos) {
      const ir = el('button', { type: 'button', class: 'cap' }, el('span', {}, c.titulo), el('small', {}, `p. ${c.pagina}`));
      const x = el('button', { type: 'button', class: 'link perigo', 'aria-label': `Tirar marcador ${c.titulo}` }, '×');
      lista.append(el('li', {}, ir, x));
      ir.addEventListener('click', () => {
        d.close();
        irParaPagina(c.pagina);
      });
      x.addEventListener('click', async () => {
        livro.capitulos = removerCapitulo(livro.capitulos, c);
        await repo.salvarLivro(livro!);
        d.close();
        abrirCapitulos();
      });
    }
    const nome = el('input', { type: 'text', placeholder: 'Nome do capítulo', 'aria-label': 'Nome do capítulo' });
    const pagina = posAtual().pagina;
    const marcar = el('button', { type: 'button', class: 'botao sec' }, `Marcar na p. ${pagina}`);
    marcar.addEventListener('click', async () => {
      if (!nome.value.trim()) return avisar('Dê um nome ao capítulo.');
      livro.capitulos = adicionarCapitulo(livro.capitulos, { titulo: nome.value, pagina }, total);
      await repo.salvarLivro(livro!);
      d.close();
      abrirCapitulos();
    });
    const vazio = livro.capitulos.length === 0 ? el('p', { class: 'vazio' }, 'Este PDF não tem índice. Marque os capítulos você mesmo:') : el('span');
    const d = dialogo(el('h2', {}, 'Capítulos'), vazio, lista, el('div', { class: 'marcar' }, nome, marcar));
  }
  botCap.addEventListener('click', abrirCapitulos);

  /* ---------- redimensionar (girar o celular) ---------- */
  let larguraAnterior = 0;
  let timerResize: ReturnType<typeof setTimeout> | undefined;
  const ro = new ResizeObserver(() => {
    if (!pronto || rolagem.clientWidth === larguraAnterior) return;
    clearTimeout(timerResize);
    timerResize = setTimeout(() => {
      larguraAnterior = rolagem.clientWidth;
      const pos = posAtual();
      const vis = [...visiveis];
      for (const i of [...renderizadas.keys()]) descarregar(i);
      layout();
      irPara(pos);
      for (const i of vis) void renderizar(i);
    }, 120);
  });

  /* ---------- início ---------- */
  layout();
  larguraAnterior = rolagem.clientWidth;
  const salva = await repo.posicao(id);
  irPara(salva ?? { pagina: 1, deslocamento: 0 });
  atualizarRotulo();
  divs.forEach((d) => observador.observe(d));
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  irPara(salva ?? { pagina: 1, deslocamento: 0 });
  pronto = true;
  leitor.dataset.pronto = '1';
  ro.observe(rolagem);
  setTimeout(() => leitor.classList.remove('barras'), 2500);

  return () => {
    salvar();
    fechado = true;
    observador.disconnect();
    ro.disconnect();
    document.removeEventListener('selectionchange', aoSelecionar);
    document.removeEventListener('visibilitychange', aoSair);
    window.removeEventListener('pagehide', salvar);
    for (const r of renderizadas.values()) r.cancelar();
    void fecharDocumento(doc);
  };
}
