import { rotuloPagina } from '../core/caderno';
import 'pdfjs-dist/web/pdf_viewer.css';
import { adicionarCapitulo, capituloDaPagina, editarCapitulo, faixaDoCapitulo, removerCapitulo, validarCapitulo } from '../core/capitulos';
import { exportarMarkdown, nomeDeArquivo } from '../core/exportar';
import { agruparCaixasPorLinha, alterarMarca, CORES, criarMarca, marcaNoPonto, removerMarca as semMarca, retanguloDeArrasto, retanguloDeCaixa } from '../core/marcas';
import { criarNota, editarNota, ordenarNotas } from '../core/notas';
import {
  criarPosicao,
  percentualLido,
  posicaoParaRolagem,
  rolagemParaPosicao,
} from '../core/posicao';
import type { Capitulo, CorMarca, Livro, Marca, Nota, Retangulo } from '../core/tipos';
import { abrirDocumento, fecharDocumento, pdfjs, type Documento } from '../pdf';
import type { Repositorio } from '../store/db';
import type { Controlador } from '../sync/controlador';
import { telaAnexar } from './anexar';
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

export async function telaLeitor(raiz: HTMLElement, repo: Repositorio, id: string, sync?: Controlador): Promise<() => void> {
  raiz.replaceChildren();
  const achado = await repo.livro(id);
  const dados = achado ? await repo.arquivo(id) : undefined;
  if (achado && !dados) {
    await telaAnexar(raiz, repo, achado, sync);
    return () => {};
  }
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
  const capAtualEl = el('small', { class: 'capatual' }, '');
  const topo = el('header', { class: 'barra topo' }, el('a', { href: '#/', class: 'voltar', 'aria-label': 'Voltar à estante' }, '←'), el('div', { class: 'tit' }, el('strong', { class: 'titulo' }, livro.titulo), capAtualEl), rotulo);
  const chipCap = el('div', { class: 'chip-cap', 'aria-live': 'polite' }, '');
  const botCap = el('button', { type: 'button' }, 'Capítulos');
  const botNota = el('button', { type: 'button', class: 'principal' }, 'Nota');
  const botMarcar = el('button', { type: 'button' }, 'Marcar');
  const botNotas = el('button', { type: 'button' }, 'Notas');
  const botNoite = el('button', { type: 'button' }, 'Noite');
  const base = el('nav', { class: 'barra base' }, botCap, botNota, botMarcar, botNotas, botNoite);
  const botPronto = el('button', { type: 'button', class: 'botao pronto' }, 'Pronto');
  const botAnt = el('button', { type: 'button', class: 'nav-pag', 'aria-label': 'Página anterior' }, '‹');
  const botProx = el('button', { type: 'button', class: 'nav-pag', 'aria-label': 'Próxima página' }, '›');
  const cores = el('nav', { class: 'barra cores', 'aria-label': 'Cor da marcação' });
  const botoesCor = CORES.map((c) => {
    const b = el('button', { type: 'button', class: 'cor', 'aria-label': c.nome, 'aria-pressed': 'false', style: `--cor:${c.hex}` });
    b.dataset.cor = c.id;
    return b;
  });
  cores.append(
    el('p', { class: 'dica' }, 'Arraste sobre a página para marcar · toque numa marca para abrir'),
    el('div', { class: 'linha' }, ...botoesCor),
    el('div', { class: 'linha' }, botAnt, botPronto, botProx),
  );
  const paginasEl = el('div', { class: 'paginas' });
  const rolagem = el('div', { class: 'rolagem', id: 'rolagem' }, paginasEl);
  const leitor = el('div', { class: 'leitor barras' }, topo, chipCap, rolagem, base, cores);
  raiz.append(leitor);

  const divs: HTMLElement[] = [];
  for (let i = 0; i < total; i++) {
    const d = el('div', { class: 'pagina', 'data-p': String(i + 1) }, el('div', { class: 'marcas' }));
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
      div.querySelectorAll(':scope > canvas, :scope > .textLayer').forEach((n) => n.remove());
      div.prepend(canvas, camadaTexto);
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
    r.div.querySelectorAll(':scope > canvas, :scope > .textLayer').forEach((n) => n.remove());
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
    const cap = capituloDaPagina(livro.capitulos, p.pagina, total);
    capAtualEl.textContent = cap ? cap.titulo : '';
    chipCap.textContent = cap ? cap.titulo : '';
    chipCap.hidden = !cap;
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

  let modoMarcar = false;

  /* ---------- toque alterna as barras ---------- */
  rolagem.addEventListener('click', (e) => {
    if (modoMarcar || window.getSelection()?.toString().trim()) return;
    // Toque numa marca abre a folha dela (nunca apaga). Toque fora de marca só mostra/esconde as barras.
    const pagEl = (e.target as Element).closest<HTMLElement>('.pagina');
    if (pagEl) {
      const r = pagEl.getBoundingClientRect();
      const m = marcaNoPonto(marcas, Number(pagEl.dataset.p), { x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / r.height) * 100 });
      if (m) {
        abrirFolhaMarca({ existente: m });
        return;
      }
    }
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
  let selecao: { texto: string; pagina: number; range: Range } | null = null;
  let timerLimpar: ReturnType<typeof setTimeout> | undefined;
  const aoSelecionar = () => {
    const s = window.getSelection();
    const texto = s?.toString().trim() ?? '';
    if (!s || s.isCollapsed || !texto) {
      clearTimeout(timerLimpar);
      timerLimpar = setTimeout(() => {
        selecao = null;
        botNota.textContent = 'Nota';
        botMarcar.textContent = 'Marcar';
      }, 3000);
      return;
    }
    const no = s.anchorNode;
    const origem = no instanceof Element ? no : no?.parentElement;
    const pagina = origem?.closest<HTMLElement>('.pagina');
    if (pagina && paginasEl.contains(pagina)) {
      clearTimeout(timerLimpar);
      selecao = { texto: texto.slice(0, 600), pagina: Number(pagina.dataset.p), range: s.getRangeAt(0).cloneRange() };
      botNota.textContent = 'Anotar trecho';
      botMarcar.textContent = 'Marcar trecho';
    }
  };
  document.addEventListener('selectionchange', aoSelecionar);
  for (const b of [botCap, botNota, botMarcar, botNotas, botNoite]) b.addEventListener('mousedown', (e) => e.preventDefault());

  /* ---------- notas ---------- */
  let notas: Nota[] = await repo.notas(id);
  let marcas: Marca[] = await repo.marcas(id);
  const capAtual = () => capituloDaPagina(livro.capitulos, posAtual().pagina, total);

  function irParaPagina(pagina: number): void {
    irPara({ pagina, deslocamento: 0 });
    atualizarRotulo();
  }

  function abrirNota(existente?: Nota): void {
    const pagina = existente?.pagina ?? selecao?.pagina ?? posAtual().pagina;
    let trecho = existente ? existente.trecho : (selecao?.texto ?? null);
    const cap = capituloDaPagina(livro.capitulos, pagina, total);
    const texto = el('textarea', { rows: '5', placeholder: 'Escreva sua nota…', 'aria-label': 'Texto da nota' });
    texto.value = existente?.texto ?? '';
    const cabeca = el('h2', {}, `${existente ? 'Editar nota' : 'Nova nota'} · ${rotuloPagina(pagina)}${cap ? ' · ' + cap.titulo : ''}`);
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
        botMarcar.textContent = 'Marcar';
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
    const md = exportarMarkdown(livro, notas, { marcas, ...(capitulo ? { capitulo } : {}) });
    baixar(nomeDeArquivo(livro.titulo, capitulo ? capitulo.titulo : ''), md);
  }

  function abrirNotas(): void {
    const corpo = el('div', { class: 'lista-notas' });
    const ordenadas = ordenarNotas(notas);
    if (ordenadas.length === 0) corpo.append(el('p', { class: 'vazio' }, 'Nenhuma nota ainda. Toque em “Nota” enquanto lê.'));
    let ultimoCap: string | null = null;
    for (const n of ordenadas) {
      const cap = capituloDaPagina(livro.capitulos, n.pagina, total);
      const nome = cap ? cap.titulo : 'Sem capítulo';
      if (nome !== ultimoCap) {
        corpo.append(el('h3', {}, nome));
        ultimoCap = nome;
      }
      const ir = el('button', { type: 'button', class: 'link' }, 'ir');
      const ed = el('button', { type: 'button', class: 'link' }, 'editar');
      const ap = el('button', { type: 'button', class: 'link perigo' }, 'apagar');
      const item = el('article', { class: 'nota' }, el('div', { class: 'meta' }, `${rotuloPagina(n.pagina)} · ${dataBonita(n.criadoEm)}`));
      if (n.trecho) item.append(el('blockquote', { class: 'trecho' }, n.trecho));
      item.append(el('p', {}, n.texto), el('div', { class: 'acoes-nota' }, ...(n.pagina > 0 ? [ir] : []), ed, ap));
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
    const d = dialogo(el('h2', {}, `Notas (${notas.length}) · Marcações (${marcas.length})`), corpo, el('div', { class: 'acoes' }, expCap, expLivro), fechar);
    expLivro.addEventListener('click', () => exportar());
    expCap.addEventListener('click', () => cap && exportar(cap));
    fechar.addEventListener('click', () => d.close());
  }
  botNotas.addEventListener('click', abrirNotas);

  /* ---------- marcações coloridas ---------- */
  let corAtual: CorMarca = (CORES.find((c) => c.id === localStorage.getItem('estante-cor'))?.id ?? 'amarelo') as CorMarca;
  const hexDa = (c: CorMarca) => CORES.find((x) => x.id === c)?.hex ?? '#ffd93b';

  function pintarMarcas(pagina: number): void {
    const camada = divs[pagina - 1]?.querySelector<HTMLElement>(':scope > .marcas');
    if (!camada) return;
    camada.replaceChildren(
      ...marcas
        .filter((m) => m.pagina === pagina)
        .map((m) => {
          const e = el('div', { class: 'marca', 'data-id': m.id, 'data-cor': m.cor }, el('i', { class: 'fundo' }));
          if (m.nota) {
            e.dataset.nota = '1';
            e.append(el('b', { class: 'ponto', title: 'Tem nota' }));
          }
          e.style.cssText = `left:${m.x}%;top:${m.y}%;width:${m.w}%;height:${m.h}%;--cor:${hexDa(m.cor)}`;
          return e;
        }),
    );
  }
  for (const pg of new Set(marcas.map((m) => m.pagina))) pintarMarcas(pg);

  function escolherCor(c: CorMarca): void {
    corAtual = c;
    localStorage.setItem('estante-cor', c);
    for (const b of botoesCor) b.setAttribute('aria-pressed', String(b.dataset.cor === c));
  }
  escolherCor(corAtual);
  for (const b of botoesCor) b.addEventListener('click', () => escolherCor(b.dataset.cor as CorMarca));

  function definirModoMarcar(ligado: boolean): void {
    modoMarcar = ligado;
    leitor.classList.toggle('marcando', ligado);
    if (ligado) leitor.classList.remove('barras');
  }
  async function guardarMarca(pagina: number, retangulo: Retangulo, trecho: string | null, nota: string | null = null, cor: CorMarca = corAtual): Promise<void> {
    const m = criarMarca({ livroId: id, pagina, cor, retangulo, trecho, nota }, total);
    await repo.salvarMarca(m);
    marcas = [...marcas, m];
    pintarMarcas(pagina);
  }

  /**
   * Folha da marcação. Nova (fim do arrasto): cor e nota opcional; salvar sem texto vale.
   * Existente (toque na marca): mostra página, cor e nota; salvar altera; remover só pelo botão,
   * em dois toques (o primeiro só arma, o segundo remove).
   */
  function abrirFolhaMarca(alvo: { existente: Marca } | { pagina: number; retangulo: Retangulo; previa: HTMLElement }): void {
    const existente = 'existente' in alvo ? alvo.existente : null;
    const pagina = existente ? existente.pagina : (alvo as { pagina: number }).pagina;
    let cor: CorMarca = existente?.cor ?? corAtual;
    const botoes = CORES.map((c) => {
      const b = el('button', { type: 'button', class: 'cor', 'aria-label': c.nome, 'aria-pressed': String(c.id === cor), style: `--cor:${c.hex}` });
      b.dataset.cor = c.id;
      b.addEventListener('click', () => {
        cor = c.id;
        for (const o of botoes) o.setAttribute('aria-pressed', String(o.dataset.cor === cor));
        if ('previa' in alvo) alvo.previa.style.setProperty('--cor', c.hex);
      });
      return b;
    });
    const cap = capituloDaPagina(livro.capitulos, pagina, total);
    const texto = el('textarea', { rows: '4', placeholder: 'Nota (opcional)', 'aria-label': 'Nota da marcação' });
    texto.value = existente?.nota ?? '';
    const salvarBt = el('button', { type: 'button', class: 'botao' }, 'Salvar');
    const fecharBt = el('button', { type: 'button', class: 'botao sec' }, 'Cancelar');
    const acoes = el('div', { class: 'acoes' });
    let removerBt: HTMLButtonElement | null = null;
    if (existente) {
      removerBt = el('button', { type: 'button', class: 'botao perigo-bt' }, 'Remover marcação');
      acoes.append(removerBt);
    }
    acoes.append(fecharBt, salvarBt);
    const d = dialogo(
      el('h2', {}, `${existente ? 'Marcação' : 'Nova marcação'} · p. ${pagina}${cap ? ' · ' + cap.titulo : ''}`),
      el('div', { class: 'linha-cores', role: 'group', 'aria-label': 'Cor da marcação' }, ...botoes),
      ...(existente?.trecho ? [el('blockquote', { class: 'trecho' }, existente.trecho)] : []),
      texto,
      acoes,
    );
    if ('previa' in alvo) d.addEventListener('close', () => alvo.previa.remove());
    fecharBt.addEventListener('click', () => d.close());
    salvarBt.addEventListener('click', async () => {
      try {
        if (existente) {
          const nova = alterarMarca(existente, { cor, nota: texto.value });
          await repo.salvarMarca(nova);
          marcas = marcas.map((m) => (m.id === nova.id ? nova : m));
          pintarMarcas(pagina);
        } else if ('previa' in alvo) {
          escolherCor(cor);
          await guardarMarca(pagina, alvo.retangulo, null, texto.value, cor);
        }
        d.close();
        avisar(existente ? 'Marcação guardada.' : 'Marcação criada.');
      } catch (e) {
        avisar((e as Error).message);
      }
    });
    if (existente && removerBt) {
      let armado = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const botao = removerBt;
      botao.addEventListener('click', async () => {
        if (!armado) {
          armado = true;
          botao.textContent = 'Toque de novo para remover';
          botao.classList.add('armado');
          timer = setTimeout(() => {
            armado = false;
            botao.textContent = 'Remover marcação';
            botao.classList.remove('armado');
          }, 4000);
          return;
        }
        clearTimeout(timer);
        await repo.removerMarca(existente.id);
        marcas = semMarca(marcas, existente.id);
        pintarMarcas(pagina);
        d.close();
        avisar('Marcação removida.');
      });
    }
  }

  /** Marcar a seleção de texto (PDF com camada de texto): uma marca por linha. */
  async function marcarSelecao(): Promise<void> {
    const sel = selecao;
    if (!sel) return;
    const caixas = agruparCaixasPorLinha([...sel.range.getClientRects()].map((r) => ({ left: r.left, top: r.top, width: r.width, height: r.height })));
    let feitas = 0;
    for (const caixa of caixas) {
      const centro = { x: caixa.left + caixa.width / 2, y: caixa.top + caixa.height / 2 };
      const alvo = [...visiveis].map((i) => divs[i]!).find((d) => {
        const r = d.getBoundingClientRect();
        return centro.x >= r.left && centro.x <= r.right && centro.y >= r.top && centro.y <= r.bottom;
      });
      if (!alvo) continue;
      const retangulo = retanguloDeCaixa(caixa, alvo.getBoundingClientRect());
      if (!retangulo) continue;
      await guardarMarca(Number(alvo.dataset.p), retangulo, feitas === 0 ? sel.texto : null);
      feitas++;
    }
    window.getSelection()?.removeAllRanges();
    selecao = null;
    botNota.textContent = 'Nota';
    botMarcar.textContent = 'Marcar';
    avisar(feitas ? `Trecho marcado de ${CORES.find((c) => c.id === corAtual)?.nome.toLowerCase()}.` : 'Não consegui marcar essa seleção. Use o modo de arrastar.');
  }

  botMarcar.addEventListener('click', () => {
    if (selecao) void marcarSelecao();
    else definirModoMarcar(true);
  });
  botPronto.addEventListener('click', () => definirModoMarcar(false));
  botAnt.addEventListener('click', () => irParaPagina(Math.max(1, posAtual().pagina - (posAtual().deslocamento > 0.05 ? 0 : 1))));
  botProx.addEventListener('click', () => irParaPagina(Math.min(total, posAtual().pagina + 1)));

  // Arrastar um retângulo sobre a página (funciona em PDF escaneado, sem texto).
  let arrasto: { pagEl: HTMLElement; ini: { x: number; y: number }; previa: HTMLElement; ponteiro: number } | null = null;
  const ponto = (e: PointerEvent, pagEl: HTMLElement) => {
    const r = pagEl.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height };
  };
  paginasEl.addEventListener('pointerdown', (e) => {
    if (!modoMarcar || arrasto || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const pagEl = (e.target as Element).closest<HTMLElement>('.pagina');
    if (!pagEl) return;
    e.preventDefault();
    const p = ponto(e, pagEl);
    const previa = el('div', { class: 'marca previa' });
    previa.style.setProperty('--cor', hexDa(corAtual));
    pagEl.append(previa);
    pagEl.setPointerCapture(e.pointerId);
    arrasto = { pagEl, ini: { x: p.x, y: p.y }, previa, ponteiro: e.pointerId };
  });
  paginasEl.addEventListener('pointermove', (e) => {
    if (!arrasto || e.pointerId !== arrasto.ponteiro) return;
    const p = ponto(e, arrasto.pagEl);
    const x1 = Math.max(0, Math.min(arrasto.ini.x, p.x));
    const x2 = Math.min(p.w, Math.max(arrasto.ini.x, p.x));
    const y1 = Math.max(0, Math.min(arrasto.ini.y, p.y));
    const y2 = Math.min(p.h, Math.max(arrasto.ini.y, p.y));
    arrasto.previa.style.cssText = `left:${x1}px;top:${y1}px;width:${x2 - x1}px;height:${y2 - y1}px;--cor:${hexDa(corAtual)}`;
  });
  const terminar = async (e: PointerEvent, cancelado: boolean) => {
    if (!arrasto || e.pointerId !== arrasto.ponteiro) return;
    const { pagEl, ini, previa } = arrasto;
    arrasto = null;
    if (cancelado) {
      previa.remove();
      return;
    }
    const p = ponto(e, pagEl);
    const pagina = Number(pagEl.dataset.p);
    const retangulo = retanguloDeArrasto(ini, { x: p.x, y: p.y }, p.w, p.h);
    if (retangulo) {
      // Arrasto terminou: abre a folha (cor + nota opcional). O retângulo fica na tela até salvar ou cancelar.
      abrirFolhaMarca({ pagina, retangulo, previa });
      return;
    }
    previa.remove();
    // Toque sem arrastar: abre a folha da marca que estiver sob o dedo; fora de marca, não faz nada.
    const alvo = marcaNoPonto(marcas, pagina, { x: (p.x / p.w) * 100, y: (p.y / p.h) * 100 });
    if (alvo) abrirFolhaMarca({ existente: alvo });
  };
  paginasEl.addEventListener('pointerup', (e) => void terminar(e, false));
  paginasEl.addEventListener('pointercancel', (e) => void terminar(e, true));

  /* ---------- capítulos ---------- */
  function abrirCapitulos(editando: Capitulo | null = null): void {
    const lista = el('ul', { class: 'capitulos' });
    for (const c of livro.capitulos) {
      const f = faixaDoCapitulo(livro.capitulos, c, total);
      const ir = el('button', { type: 'button', class: 'cap' }, el('span', {}, c.titulo), el('small', {}, f.inicio === f.fim ? `p. ${f.inicio}` : `p. ${f.inicio}–${f.fim}`));
      const ed = el('button', { type: 'button', class: 'link', 'aria-label': `Editar ${c.titulo}` }, 'editar');
      const x = el('button', { type: 'button', class: 'link perigo', 'aria-label': `Remover ${c.titulo}` }, '×');
      lista.append(el('li', {}, ir, ed, x));
      ir.addEventListener('click', () => {
        d.close();
        irParaPagina(c.pagina);
      });
      ed.addEventListener('click', () => {
        d.close();
        abrirCapitulos(c);
      });
      x.addEventListener('click', async () => {
        if (!confirm(`Remover o capítulo “${c.titulo}”? Suas notas e marcações continuam guardadas.`)) return;
        livro.capitulos = removerCapitulo(livro.capitulos, c);
        await repo.salvarLivro(livro);
        d.close();
        abrirCapitulos();
      });
    }
    const atual = posAtual().pagina;
    const faixaEdit = editando ? faixaDoCapitulo(livro.capitulos, editando, total) : null;
    const nome = el('input', { type: 'text', placeholder: 'Nome do capítulo (ex.: Canto I)', 'aria-label': 'Nome do capítulo' });
    nome.value = editando?.titulo ?? '';
    const de = el('input', { type: 'number', inputmode: 'numeric', min: '1', max: String(total), 'aria-label': 'Página inicial' });
    const ate = el('input', { type: 'number', inputmode: 'numeric', min: '1', max: String(total), 'aria-label': 'Página final' });
    de.value = String(faixaEdit?.inicio ?? atual);
    ate.value = String(faixaEdit?.fim ?? atual);
    const erro = el('p', { class: 'erro', role: 'alert' });
    const salvarBt = el('button', { type: 'button', class: 'botao' }, editando ? 'Salvar alterações' : 'Adicionar capítulo');
    const cancelarEd = el('button', { type: 'button', class: 'botao sec' }, 'Cancelar edição');
    salvarBt.addEventListener('click', async () => {
      const r = validarCapitulo({ titulo: nome.value, pagina: de.value, fim: ate.value }, total);
      if (!r.ok) {
        erro.textContent = r.erro;
        return;
      }
      livro.capitulos = editando
        ? editarCapitulo(livro.capitulos, editando, r.capitulo, total)
        : adicionarCapitulo(livro.capitulos, r.capitulo, total);
      await repo.salvarLivro(livro);
      d.close();
      atualizarRotulo();
      abrirCapitulos();
    });
    cancelarEd.addEventListener('click', () => {
      d.close();
      abrirCapitulos();
    });
    const vazio = livro.capitulos.length === 0 ? el('p', { class: 'vazio' }, 'Nenhum capítulo ainda. Escolha o nome e de qual página até qual página ele vai:') : el('span');
    const form = el(
      'div',
      { class: 'marcar' },
      el('h3', {}, editando ? `Editar “${editando.titulo}”` : 'Novo capítulo'),
      nome,
      el('div', { class: 'faixa' }, el('label', {}, 'de p. ', de), el('label', {}, 'até p. ', ate), el('small', {}, `(livro: 1–${total})`)),
      erro,
      el('div', { class: 'acoes' }, ...(editando ? [cancelarEd] : []), salvarBt),
    );
    const d = dialogo(el('h2', {}, 'Capítulos'), vazio, form, ...(livro.capitulos.length ? [el('h3', {}, 'Seus capítulos'), lista] : []));
  }
  botCap.addEventListener('click', () => abrirCapitulos());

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
  const salva = await repo.posicao(id);
  // Páginas de alturas diferentes (livro escaneado): mede as páginas até a posição salva ANTES de posicionar,
  // para abrir exatamente no ponto salvo (e igual em qualquer aparelho), sem depender de correção depois.
  if (salva && salva.pagina > 1) {
    const ate = Math.min(total, salva.pagina);
    for (let ini = 1; ini <= ate; ini += 16) {
      await Promise.all(
        Array.from({ length: Math.min(16, ate - ini + 1) }, async (_, k) => {
          try {
            const v = (await doc.getPage(ini + k)).getViewport({ scale: 1 });
            razoes[ini + k - 1] = v.height / v.width;
          } catch {
            /* mantém a razão estimada */
          }
        }),
      );
    }
  }
  layout();
  larguraAnterior = rolagem.clientWidth;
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
