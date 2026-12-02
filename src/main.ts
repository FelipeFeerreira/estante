import './style.css';
import { abrirBanco, Repositorio } from './store/db';
import { idDoDispositivo } from './sync/config';
import { Controlador } from './sync/controlador';
import { telaBiblioteca } from './ui/biblioteca';
import { telaLeitor } from './ui/leitor';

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
  if (!location.hash.startsWith('#/livro/')) void rotear(repo, sync);
});
await rotear(repo, sync);
sync.iniciar();
if (navigator.storage?.persist) void navigator.storage.persist();
