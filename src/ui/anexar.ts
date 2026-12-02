import type { Livro } from '../core/tipos';
import { abrirDocumento, capaDoPdf, fecharDocumento } from '../pdf';
import type { Repositorio } from '../store/db';
import { ErroSync } from '../sync/cliente';
import type { Controlador } from '../sync/controlador';
import { baixarPdfPublico, chaveConfigPublico, ErroPublico, lerMetaGuardada, traducaoCurta } from '../publico';
import { avisar, el } from './util';

/** Confere o PDF (mesmo número de páginas), guarda neste aparelho e gera a capa. Lança Error com mensagem legível. */
export async function guardarPdf(repo: Repositorio, livro: Livro, buf: ArrayBuffer): Promise<void> {
  const doc = await abrirDocumento(buf);
  const paginas = doc.numPages;
  if (paginas !== livro.paginas) {
    await fecharDocumento(doc);
    throw new Error(`Este PDF tem ${paginas} páginas e o livro tem ${livro.paginas}. Escolha o mesmo arquivo que você usou no outro aparelho.`);
  }
  const capa = await capaDoPdf(doc);
  await fecharDocumento(doc);
  await repo.anexarArquivo(livro.id, buf);
  if (capa) await repo.salvarCapa(livro.id, capa);
}

const mb = (n: number) => (n / 1048576).toFixed(1);

/**
 * Livro que veio de outro aparelho e ainda não tem o PDF aqui.
 * Com a sincronização pelo GitHub ligada, baixa o PDF do repositório privado (uma vez) e abre na posição.
 * Se não der (ou sem GitHub), dá para escolher o mesmo PDF à mão.
 */
export async function telaAnexar(raiz: HTMLElement, repo: Repositorio, livro: Livro, sync?: Controlador): Promise<void> {
  raiz.replaceChildren();
  const publico = lerMetaGuardada(await repo.lerConfigValor(chaveConfigPublico(livro.id)));
  const entrada = el('input', { type: 'file', accept: 'application/pdf,.pdf', class: 'oculto', id: 'anexo' });
  const erro = el('p', { class: 'erro', role: 'alert' });
  const estado = el('p', { class: 'estado', role: 'status', id: 'baixar-estado' });
  const barra = el('progress', { max: '100', value: '0', hidden: '' });
  const tentar = el('button', { type: 'button', class: 'botao', id: 'baixar-tentar', hidden: '' }, 'Tentar de novo');

  const concluir = () => {
    avisar('PDF pronto. Abrindo na sua posição.');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  };

  entrada.addEventListener('change', async () => {
    const arquivo = entrada.files?.[0];
    if (!arquivo) return;
    erro.textContent = 'Conferindo o PDF…';
    try {
      await guardarPdf(repo, livro, await arquivo.arrayBuffer());
      concluir();
    } catch (e) {
      erro.textContent = e instanceof Error && !(e instanceof ErroSync) && /páginas/.test(e.message) ? e.message : 'Não consegui abrir esse PDF.';
      entrada.value = '';
    }
  });

  let baixando = false;
  const baixar = async () => {
    if (baixando || (!publico && !sync?.temDownload)) return;
    baixando = true;
    tentar.hidden = true;
    erro.textContent = '';
    estado.textContent = publico ? 'Procurando o livro…' : 'Procurando o PDF no seu repositório privado…';
    barra.hidden = false;
    try {
      const progresso = (lidos: number, total: number) => {
        barra.value = (lidos / total) * 100;
        estado.textContent = `Baixando ${mb(lidos)} de ${mb(total)} MB…`;
      };
      const buf = publico ? await baixarPdfPublico(publico, progresso) : await sync!.baixarPdf(livro.id, progresso);
      estado.textContent = 'Conferindo o PDF…';
      await guardarPdf(repo, livro, buf);
      concluir();
    } catch (e) {
      barra.hidden = true;
      estado.textContent = '';
      erro.textContent = e instanceof ErroPublico || e instanceof Error ? e.message : 'Não consegui baixar o PDF.';
      tentar.hidden = false;
    } finally {
      baixando = false;
    }
  };
  tentar.addEventListener('click', () => void baixar());

  const creditos = publico
    ? el(
        'p',
        { class: 'explica', id: 'creditos-publico' },
        `${publico.licenca}. `,
        publico.traducao ? `Tradução: ${publico.traducao}. ` : '',
        'Fonte: ',
        el('a', { class: 'fonte-link', href: publico.fonte, target: '_blank', rel: 'noopener noreferrer' }, publico.fonte),
        '.',
      )
    : null;
  const explicacao = publico
    ? `Livro de domínio público${publico.traducao ? `, na tradução de ${traducaoCurta(publico)}` : ''}. Ele é baixado uma vez (${mb(publico.bytes)} MB) e fica salvo neste aparelho: depois você lê sem internet, com marcações, notas e capítulos.`
    : sync?.temDownload
    ? 'Este livro veio de outro aparelho. O PDF está no seu repositório privado do GitHub e será baixado para cá uma vez.'
    : 'Este livro foi adicionado em outro aparelho. Suas notas, marcações, capítulos e posição já estão aqui, mas o PDF não. Conecte a sincronização pelo GitHub (botão ⇅ na estante) para baixá-lo, ou escolha o mesmo PDF.';

  raiz.append(
    el(
      'main',
      { class: 'biblioteca' },
      el('a', { href: '#/', class: 'link' }, '← Estante'),
      el('h1', {}, livro.titulo),
      el('p', { class: 'autor' }, `${livro.autor || 'Autor desconhecido'} · ${livro.paginas} páginas`),
      el('p', {}, explicacao),
      ...(creditos ? [creditos] : []),
      estado,
      barra,
      erro,
      tentar,
      el('label', { class: 'botao sec grande', for: 'anexo' }, 'Escolher o PDF deste livro'),
      entrada,
    ),
  );
  void baixar();
}
