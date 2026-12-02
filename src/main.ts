import './style.css';
import { abrirBanco, Repositorio } from './store/db';
import { telaBiblioteca } from './ui/biblioteca';
import { telaLeitor } from './ui/leitor';

const raiz = document.getElementById('app')!;
let limpar: () => void = () => {};
let geracao = 0;

async function rotear(repo: Repositorio): Promise<void> {
  const minha = ++geracao;
  limpar();
  limpar = () => {};
  const m = location.hash.match(/^#\/livro\/(.+)$/);
  if (m?.[1]) {
    const fim = await telaLeitor(raiz, repo, decodeURIComponent(m[1]));
    if (minha !== geracao) fim();
    else limpar = fim;
  } else {
    await telaBiblioteca(raiz, repo);
  }
}

const repo = new Repositorio(await abrirBanco());
window.addEventListener('hashchange', () => void rotear(repo));
await rotear(repo);
if (navigator.storage?.persist) void navigator.storage.persist();
