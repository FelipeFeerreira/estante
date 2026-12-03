import './style.css';
import { abrirBanco, Repositorio } from './store/db';
import { idDoDispositivo } from './sync/config';
import { atualizarPadroes, garantirLivrosPublicos } from './publico';
import { Controlador } from './sync/controlador';
import { extrairCodigoDoHash, limparFragmento } from './sync/link';
import { conectarPorLink } from './ui/sincronizacao';
import { telaCaderno } from './ui/caderno';
import { telaBiblioteca } from './ui/biblioteca';
import { telaLeitor } from './ui/leitor';

// Código por link (#codigo=…): lido e apagado da barra de endereço ANTES de qualquer outra coisa.
const codigoDoLink = extrairCodigoDoHash(location.hash);
if (codigoDoLink !== null) limparFragmento();

const raiz = document.getElementById('app')!;
let limpar: () => void = () => {};
let geracao = 0;

async function rotear(repo: Repositorio, sync: Controlador): Promise<void> {
  const minha = ++geracao;
  limpar();
  limpar = () => {};
  const m = location.hash.match(/^#\/livro\/(.+)$/);
  if (m?.[1]) {
    const fim = await telaLeitor(raiz, repo, decodeURIComponent(m[1]), sync);
    if (minha !== geracao) fim();
    else limpar = fim;
  } else if (location.hash === '#/notas') {
    const fim = await telaCaderno(raiz, repo);
    if (minha !== geracao) fim();
    else limpar = fim;
  } else {
    const fim = await telaBiblioteca(raiz, repo, sync);
    if (minha !== geracao) fim();
    else limpar = fim;
  }
}

const dispositivo = idDoDispositivo();
const repo = new Repositorio(await abrirBanco('estante', dispositivo), { dispositivo });
const sync = new Controlador(repo);
window.addEventListener('hashchange', () => void rotear(repo, sync));
// Dados novos vindos do outro aparelho: redesenha a estante (no leitor, não interrompe quem lê).
sync.addEventListener('dados', () => {
  // Na aba de notas, não redesenha por cima do que está sendo digitado.
  const digitando = !!document.querySelector<HTMLTextAreaElement>('#cad-texto')?.value || !!document.querySelector('dialog[open]');
  if (!location.hash.startsWith('#/livro/') && !digitando) void rotear(repo, sync);
});
await garantirLivrosPublicos(repo);
await rotear(repo, sync);
sync.iniciar();
// meta do livro padrão pode ter sido modificada no repositório: confere em segundo plano (sem travar a abertura)
void atualizarPadroes(repo).then((mudou) => {
  if (mudou && !location.hash.startsWith('#/livro/')) void rotear(repo, sync);
});
if (codigoDoLink !== null) void conectarPorLink(sync, codigoDoLink);
if (navigator.storage?.persist) void navigator.storage.persist();
