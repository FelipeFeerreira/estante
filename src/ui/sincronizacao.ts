import { ErroSync } from '../sync/cliente';
import { gravarConfig, limparConfig, validarUrl } from '../sync/config';
import type { Controlador } from '../sync/controlador';
import { MotorGitHub } from '../sync/github';
import { codigoPareceValido } from '../sync/link';
import { avisar, el, folha, haQuanto } from './util';

/**
 * Ajustes → Sincronização.
 * Caminho principal: "código de sincronização" (token do GitHub) que liga a Estante a um repositório PRIVADO seu.
 * Servidor próprio (Postgres) fica em "Avançado", desligado por padrão.
 */
/** Conecta com o código vindo do link (#codigo=…). Em falha, mostra o motivo e não altera nada do que já existe. */
export async function conectarPorLink(ctl: Controlador, codigo: string): Promise<void> {
  if (!codigoPareceValido(codigo)) {
    abrirSincronizacao(ctl, 'O código do link está incompleto ou não é um código do GitHub. Copie o link inteiro de novo.');
    return;
  }
  try {
    const cfg = await MotorGitHub.conectar(codigo);
    gravarConfig(cfg);
    await ctl.configurar(cfg);
    avisar('Conectado ao seu repositório privado. Sincronizando…');
    void ctl.agora();
  } catch (e) {
    abrirSincronizacao(ctl, e instanceof ErroSync ? e.message : 'Não consegui conectar com o código do link.');
  }
}

export function abrirSincronizacao(ctl: Controlador, erroInicial = ''): void {
  const codigo = el('input', { type: 'password', placeholder: 'Cole o código de sincronização', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': 'Código de sincronização', id: 'codigo-sync' });
  const erro = el('p', { class: 'erro', role: 'alert' }, erroInicial);
  const status = el('p', { class: 'estado-sync', role: 'status', id: 'sync-status' });
  const avisos = el('ul', { class: 'avisos-sync' });
  const corpo = el('div', { class: 'sync-corpo' });

  const d0 = new EventTarget(); // avisa o fechamento da folha, para esconder o código
  const pintar = () => {
    const e = ctl.estado;
    const c = ctl.configAtual;
    const quando = e.ultima ? ` Última vez: ${haQuanto(e.ultima)}.` : '';
    const pend = e.pendentes > 0 ? ` ${e.pendentes} mudança(s) esperando envio.` : '';
    const nome = c?.tipo === 'github' ? `Conectado ao repositório privado ${c.repo}. ` : c?.tipo === 'servidor' ? 'Conectado ao servidor próprio. ' : '';
    status.textContent = e.fase === 'desligada' ? e.mensagem : e.fase === 'erro' ? `Erro: ${e.mensagem}${pend}` : `${nome}${e.mensagem}${quando}${pend}`;
    status.dataset.fase = e.fase;
    avisos.replaceChildren(...e.avisos.map((a) => el('li', {}, a)));
  };
  const aoEstado = () => pintar();
  ctl.addEventListener('estado', aoEstado);

  const montar = () => {
    corpo.replaceChildren();
    const c = ctl.configAtual;
    if (c) {
      const agora = el('button', { type: 'button', class: 'botao sec', id: 'sync-agora' }, 'Sincronizar agora');
      const desconectar = el('button', { type: 'button', class: 'link perigo', id: 'sync-desconectar' }, 'Desconectar e apagar o código deste aparelho');
      agora.addEventListener('click', () => void ctl.agora());
      desconectar.addEventListener('click', async () => {
        if (!confirm('Desconectar? O código será apagado deste aparelho. Seus livros e anotações continuam aqui; no repositório também.')) return;
        limparConfig();
        await ctl.configurar(null);
        codigo.value = '';
        avisar('Desconectado. O código foi apagado deste aparelho.');
        montar();
        pintar();
      });
      // Mostrar/copiar o código: para levar a outro aparelho sem criar um token novo. Só revela ao toque.
      const mostrar = el('button', { type: 'button', class: 'botao sec', id: 'sync-mostrar' }, 'Mostrar código');
      const aviso = el('p', { class: 'explica aviso-pdf', id: 'sync-codigo-aviso', hidden: '' }, 'Este código é uma senha do seu repositório: quem o tiver lê e altera seus livros e notas. Não publique nem mande em grupo.');
      const visivel = el('input', { type: 'text', readonly: '', id: 'sync-codigo-visivel', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Código de sincronização (somente leitura)', hidden: '' });
      const copiar = el('button', { type: 'button', class: 'botao', id: 'sync-copiar', hidden: '' }, 'Copiar');
      const esconder = () => {
        visivel.value = '';
        visivel.hidden = aviso.hidden = copiar.hidden = true;
        mostrar.textContent = 'Mostrar código';
      };
      mostrar.addEventListener('click', () => {
        if (!visivel.hidden) return esconder();
        const atual = ctl.configAtual;
        if (atual?.tipo !== 'github') return;
        visivel.value = atual.token;
        visivel.hidden = aviso.hidden = copiar.hidden = false;
        mostrar.textContent = 'Ocultar código';
        visivel.select();
      });
      visivel.addEventListener('focus', () => visivel.select());
      copiar.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(visivel.value);
        } catch {
          visivel.select();
          document.execCommand('copy');
        }
        avisar('Código copiado.');
      });
      d0.addEventListener('close', esconder);
      corpo.append(el('div', { class: 'acoes' }, agora, ...(c.tipo === 'github' ? [mostrar] : [])), aviso, visivel, ...(c.tipo === 'github' ? [el('div', { class: 'acoes' }, copiar)] : []), desconectar);
      return;
    }
    const conectar = el('button', { type: 'button', class: 'botao', id: 'sync-conectar' }, 'Conectar');
    conectar.addEventListener('click', async () => {
      erro.textContent = '';
      const t = codigo.value.trim();
      if (t.length < 20 || /\s/.test(t)) {
        erro.textContent = 'Cole o código inteiro, sem espaços (ele começa com github_pat_).';
        return;
      }
      conectar.disabled = true;
      erro.textContent = 'Conferindo o código e o repositório…';
      try {
        const cfg = await MotorGitHub.conectar(t, { repo: repoCampo.value, ramo: ramoCampo.value.trim() || undefined, perfil: perfilCampo.value.trim() || undefined });
        gravarConfig(cfg);
        codigo.value = '';
        erro.textContent = '';
        await ctl.configurar(cfg);
        montar();
        pintar();
        void ctl.agora();
      } catch (e) {
        erro.textContent = e instanceof ErroSync ? e.message : 'Não consegui conectar.';
      } finally {
        conectar.disabled = false;
      }
    });

    const repoCampo = el('input', { type: 'text', placeholder: 'dono/estante-biblioteca (opcional)', autocomplete: 'off', 'aria-label': 'Repositório' });
    const ramoCampo = el('input', { type: 'text', placeholder: 'ramo (opcional)', autocomplete: 'off', 'aria-label': 'Ramo' });
    const perfilCampo = el('input', { type: 'text', placeholder: 'perfil: principal', autocomplete: 'off', 'aria-label': 'Perfil' });
    // servidor próprio (Postgres): desligado por padrão
    const url = el('input', { type: 'url', placeholder: 'https://seu-servidor.exemplo', autocomplete: 'off', 'aria-label': 'Endereço do servidor' });
    const tokenServidor = el('input', { type: 'password', placeholder: 'Token do servidor', autocomplete: 'off', 'aria-label': 'Token do servidor' });
    const usarServidor = el('button', { type: 'button', class: 'botao sec' }, 'Usar servidor próprio');
    usarServidor.addEventListener('click', async () => {
      erro.textContent = '';
      const v = validarUrl(url.value, location.protocol === 'https:');
      if (!v.ok) {
        erro.textContent = v.erro;
        return;
      }
      if (tokenServidor.value.trim().length < 8) {
        erro.textContent = 'Informe o token do servidor.';
        return;
      }
      const cfg = { tipo: 'servidor' as const, url: v.url, token: tokenServidor.value.trim() };
      gravarConfig(cfg);
      await ctl.configurar(cfg);
      montar();
      pintar();
      void ctl.agora();
    });

    corpo.append(
      el('details', { class: 'passos' }, el('summary', {}, 'Como criar o código'), el('ol', {},
        el('li', {}, 'No GitHub, crie um repositório PRIVADO chamado estante-biblioteca.'),
        el('li', {}, 'Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token.'),
        el('li', {}, 'Em "Repository access", escolha só o repositório estante-biblioteca.'),
        el('li', {}, 'Em "Repository permissions", ponha Contents: Read and write.'),
        el('li', {}, 'Gere, copie e cole aqui. O GitHub mostra o código uma única vez.'),
      )),
      codigo,
      el('div', { class: 'acoes' }, conectar),
      el('details', { class: 'avancado' },
        el('summary', {}, 'Avançado'),
        el('p', { class: 'explica' }, 'Outro repositório, ramo ou perfil (deixe em branco para o padrão).'),
        repoCampo, ramoCampo, perfilCampo,
        el('h3', {}, 'Servidor próprio (Postgres)'),
        el('p', { class: 'explica' }, 'Opção para quem roda o servidor da pasta servidor/. Não guarda PDFs.'),
        url, tokenServidor, usarServidor,
      ),
    );
  };
  montar();
  pintar();

  const fechar = el('button', { type: 'button', class: 'link' }, 'fechar');
  const d = folha(
    el('h2', {}, 'Ajustes · Sincronização'),
    el('p', { class: 'explica' }, 'Opcional. Sem código, a Estante funciona 100% neste aparelho, sem internet. Com o código, seus livros (PDF incluído), posição, capítulos, notas e marcações ficam num repositório privado do seu GitHub e aparecem em qualquer aparelho.'),
    el('p', { class: 'explica aviso-pdf' }, 'O código fica só neste aparelho (nunca no endereço, no site publicado ou em log). PDFs acima de 90 MB não são enviados. Só envie livros que você tem direito de guardar.'),
    corpo,
    erro,
    status,
    avisos,
    fechar,
  );
  d.addEventListener('close', () => {
    ctl.removeEventListener('estado', aoEstado);
    d0.dispatchEvent(new Event('close'));
  });
  fechar.addEventListener('click', () => d.close());
}
