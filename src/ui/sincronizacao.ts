import { gravarConfig, limparConfig, validarUrl } from '../sync/config';
import type { Controlador } from '../sync/controlador';
import { avisar, el, folha, haQuanto } from './util';

/** Folha de configuração da sincronização: endereço do servidor, token, estado e o que sincroniza. */
export function abrirSincronizacao(ctl: Controlador): void {
  const url = el('input', { type: 'url', inputmode: 'url', placeholder: 'https://seu-servidor.exemplo', autocomplete: 'off', 'aria-label': 'Endereço do servidor' });
  const token = el('input', { type: 'password', placeholder: 'Token do servidor', autocomplete: 'off', 'aria-label': 'Token do servidor' });
  url.value = ctl.configAtual?.url ?? '';
  token.value = ctl.configAtual?.token ?? '';
  const status = el('p', { class: 'estado-sync', role: 'status' });
  const erro = el('p', { class: 'erro', role: 'alert' });

  const pintar = () => {
    const e = ctl.estado;
    const quando = e.ultima ? ` Última vez: ${haQuanto(e.ultima)}.` : '';
    const pend = e.pendentes > 0 ? ` ${e.pendentes} mudança(s) esperando envio.` : '';
    status.textContent = `${e.mensagem}${e.fase === 'desligada' ? '' : quando}${e.fase === 'desligada' ? '' : pend}`;
    status.dataset.fase = e.fase;
  };
  pintar();
  const aoEstado = () => pintar();
  ctl.addEventListener('estado', aoEstado);

  const salvar = el('button', { type: 'button', class: 'botao' }, 'Salvar e sincronizar');
  const agora = el('button', { type: 'button', class: 'botao sec' }, 'Sincronizar agora');
  const desligar = el('button', { type: 'button', class: 'link perigo' }, 'Desligar neste aparelho');
  const fechar = el('button', { type: 'button', class: 'link' }, 'fechar');

  const d = folha(
    el('h2', {}, 'Sincronização'),
    el('p', { class: 'explica' }, 'Sincroniza lista de livros, posição de leitura, capítulos, notas e marcações entre seus aparelhos, pelo seu próprio servidor.'),
    el('p', { class: 'explica aviso-pdf' }, 'O arquivo PDF não é sincronizado: ele fica no aparelho onde você o adicionou. No outro aparelho, a estante mostra o livro e você anexa o mesmo PDF.'),
    url,
    token,
    erro,
    status,
    el('div', { class: 'acoes' }, agora, salvar),
    desligar,
    fechar,
  );
  d.addEventListener('close', () => ctl.removeEventListener('estado', aoEstado));
  fechar.addEventListener('click', () => d.close());

  salvar.addEventListener('click', async () => {
    erro.textContent = '';
    const v = validarUrl(url.value, location.protocol === 'https:');
    if (!v.ok) {
      erro.textContent = v.erro;
      return;
    }
    if (token.value.trim().length < 8) {
      erro.textContent = 'Informe o token do servidor.';
      return;
    }
    gravarConfig({ url: v.url, token: token.value.trim() });
    ctl.configurar({ url: v.url, token: token.value.trim() });
    await ctl.agora();
  });
  agora.addEventListener('click', () => void ctl.agora());
  desligar.addEventListener('click', () => {
    if (!confirm('Desligar a sincronização neste aparelho? Seus dados continuam guardados aqui; apenas deixam de ser enviados.')) return;
    limparConfig();
    ctl.configurar(null);
    url.value = '';
    token.value = '';
    avisar('Sincronização desligada neste aparelho.');
  });
}
