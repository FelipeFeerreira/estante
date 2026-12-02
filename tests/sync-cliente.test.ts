import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { criarMarca, alterarMarca } from '../src/core/marcas';
import { criarNota } from '../src/core/notas';
import { criarPosicao } from '../src/core/posicao';
import type { Livro } from '../src/core/tipos';
import { ArmazemMemoria } from '../servidor/src/armazem-memoria';
import { tratarSync } from '../servidor/src/servico';
import { ErroSync, Sincronizador, transporteHttp, type Transporte } from '../src/sync/cliente';
import { abrirBanco, Repositorio } from '../src/store/db';

const livro: Livro = { id: 'l1', titulo: 'Divina Comédia', autor: 'Dante', paginas: 220, capitulos: [{ titulo: 'Canto I', pagina: 1, fim: 10 }], adicionadoEm: '2026-12-02T12:00:00.000Z' };
let n = 0;

/** Um aparelho: banco próprio, relógio controlável e transporte para o servidor (ida e volta em JSON, como na rede). */
async function aparelho(nome: string, servidor: ArmazemMemoria, relogio: { agora: number }) {
  const repo = new Repositorio(await abrirBanco(`sync-${n++}-${nome}`, nome), { dispositivo: nome, agora: () => relogio.agora });
  const transporte: Transporte = {
    async enviar(pedido) {
      const r = await tratarSync(servidor, JSON.parse(JSON.stringify(pedido)));
      if (r.status !== 200) throw new Error(JSON.stringify(r.corpo));
      return JSON.parse(JSON.stringify(r.corpo));
    },
  };
  return { repo, sync: new Sincronizador(repo, transporte), relogio };
}

describe('dois aparelhos sincronizando pelo servidor', () => {
  it('livro, posição, nota, marca e capítulos de um aparelho chegam ao outro (sem o PDF)', async () => {
    const servidor = new ArmazemMemoria();
    const pc = await aparelho('pc', servidor, { agora: 1000 });
    const cel = await aparelho('celular', servidor, { agora: 1000 });

    await pc.repo.adicionarLivro(livro, new Uint8Array([1, 2, 3]).buffer);
    await pc.repo.salvarPosicao(criarPosicao('l1', { pagina: 150, deslocamento: 0.4 }, 220, new Date(1000)));
    await pc.repo.salvarNota(criarNota({ livroId: 'l1', pagina: 5, texto: 'nota do pc', trecho: 'tr' }, 220, new Date(1000), 'n1'));
    await pc.repo.salvarMarca(criarMarca({ livroId: 'l1', pagina: 5, cor: 'rosa', retangulo: { x: 10, y: 20, w: 30, h: 4 }, nota: 'abismo' }, 220, new Date(1000), 'm1'));
    expect(await pc.repo.pendentes()).toBe(4);

    const r1 = await pc.sync.sincronizar();
    expect(r1.enviados).toBe(4);
    expect(await pc.repo.pendentes()).toBe(0);

    const r2 = await cel.sync.sincronizar();
    expect(r2.alterados).toBe(4);
    expect(await cel.repo.livro('l1')).toEqual(livro);
    expect(await cel.repo.posicao('l1')).toMatchObject({ pagina: 150, deslocamento: 0.4 });
    expect((await cel.repo.notas('l1'))[0]).toMatchObject({ id: 'n1', texto: 'nota do pc', trecho: 'tr' });
    expect((await cel.repo.marcas('l1'))[0]).toMatchObject({ id: 'm1', cor: 'rosa', nota: 'abismo', x: 10, w: 30 });
    // O arquivo PDF NÃO é sincronizado nesta fase.
    expect(await cel.repo.arquivo('l1')).toBeUndefined();
    expect([...(await cel.repo.livrosComArquivo())]).toEqual([]);
    expect(await cel.repo.pendentes()).toBe(0);
  });

  it('DUAS POSIÇÕES DIVERGENTES (offline nos dois): sincronizando em qualquer ordem, os dois ficam com a mais recente', async () => {
    for (const ordem of ['pc-primeiro', 'celular-primeiro'] as const) {
      const servidor = new ArmazemMemoria();
      const pc = await aparelho('pc', servidor, { agora: 1000 });
      const cel = await aparelho('celular', servidor, { agora: 1000 });
      await pc.repo.adicionarLivro(livro, new ArrayBuffer(1));
      await pc.sync.sincronizar();
      await cel.sync.sincronizar();

      // sem rede: cada um lê um pedaço diferente; o celular mexeu DEPOIS
      pc.relogio.agora = 5000;
      await pc.repo.salvarPosicao(criarPosicao('l1', { pagina: 10, deslocamento: 0.1 }, 220, new Date(5000)));
      cel.relogio.agora = 9000;
      await cel.repo.salvarPosicao(criarPosicao('l1', { pagina: 200, deslocamento: 0.8 }, 220, new Date(9000)));

      if (ordem === 'pc-primeiro') {
        await pc.sync.sincronizar();
        await cel.sync.sincronizar();
        await pc.sync.sincronizar();
      } else {
        await cel.sync.sincronizar();
        await pc.sync.sincronizar();
        await cel.sync.sincronizar();
      }
      expect(await pc.repo.posicao('l1')).toMatchObject({ pagina: 200, deslocamento: 0.8 });
      expect(await cel.repo.posicao('l1')).toMatchObject({ pagina: 200, deslocamento: 0.8 });
      expect(await pc.repo.pendentes()).toBe(0);
      expect(await cel.repo.pendentes()).toBe(0);
    }
  });

  it('empate exato no relógio: os dois aparelhos escolhem o mesmo vencedor', async () => {
    const servidor = new ArmazemMemoria();
    const a = await aparelho('aparelho-a', servidor, { agora: 1000 });
    const b = await aparelho('aparelho-b', servidor, { agora: 1000 });
    await a.repo.adicionarLivro(livro, new ArrayBuffer(1));
    await a.sync.sincronizar();
    await b.sync.sincronizar();
    a.relogio.agora = 7000;
    b.relogio.agora = 7000;
    await a.repo.salvarPosicao(criarPosicao('l1', { pagina: 11, deslocamento: 0 }, 220, new Date(7000)));
    await b.repo.salvarPosicao(criarPosicao('l1', { pagina: 22, deslocamento: 0 }, 220, new Date(7000)));
    await a.sync.sincronizar();
    await b.sync.sincronizar();
    await a.sync.sincronizar();
    const pa = await a.repo.posicao('l1');
    const pb = await b.repo.posicao('l1');
    expect(pa?.pagina).toBe(pb?.pagina);
    expect(pa?.pagina).toBe(22); // 'aparelho-b' > 'aparelho-a'
  });

  it('campos diferentes da mesma marca: cor num aparelho e nota no outro, as duas mudanças sobrevivem', async () => {
    const servidor = new ArmazemMemoria();
    const pc = await aparelho('pc', servidor, { agora: 1000 });
    const cel = await aparelho('celular', servidor, { agora: 1000 });
    await pc.repo.adicionarLivro(livro, new ArrayBuffer(1));
    const m = criarMarca({ livroId: 'l1', pagina: 5, cor: 'amarelo', retangulo: { x: 10, y: 20, w: 30, h: 4 } }, 220, new Date(1000), 'm1');
    await pc.repo.salvarMarca(m);
    await pc.sync.sincronizar();
    await cel.sync.sincronizar();

    pc.relogio.agora = 3000;
    await pc.repo.salvarMarca(alterarMarca(m, { cor: 'rosa' }));
    cel.relogio.agora = 4000;
    const noCel = (await cel.repo.marcas('l1'))[0]!;
    await cel.repo.salvarMarca(alterarMarca(noCel, { nota: 'abismo' }));

    await pc.sync.sincronizar();
    await cel.sync.sincronizar();
    await pc.sync.sincronizar();
    for (const ap of [pc, cel]) {
      expect((await ap.repo.marcas('l1'))[0]).toMatchObject({ cor: 'rosa', nota: 'abismo' });
    }
  });

  it('remover uma marca ou nota num aparelho remove no outro; edição antiga não ressuscita', async () => {
    const servidor = new ArmazemMemoria();
    const pc = await aparelho('pc', servidor, { agora: 1000 });
    const cel = await aparelho('celular', servidor, { agora: 1000 });
    await pc.repo.adicionarLivro(livro, new ArrayBuffer(1));
    const m = criarMarca({ livroId: 'l1', pagina: 5, cor: 'azul', retangulo: { x: 1, y: 1, w: 20, h: 5 }, nota: 'para remover' }, 220, new Date(1000), 'm1');
    const outra = criarMarca({ livroId: 'l1', pagina: 6, cor: 'verde', retangulo: { x: 1, y: 1, w: 20, h: 5 } }, 220, new Date(1000), 'm2');
    await pc.repo.salvarMarca(m);
    await pc.repo.salvarMarca(outra);
    await pc.repo.salvarNota(criarNota({ livroId: 'l1', pagina: 5, texto: 'vai embora' }, 220, new Date(1000), 'n1'));
    await pc.sync.sincronizar();
    await cel.sync.sincronizar();
    expect((await cel.repo.marcas('l1')).length).toBe(2);

    // o celular edita a marca (offline) e o PC a remove DEPOIS
    cel.relogio.agora = 2000;
    await cel.repo.salvarMarca(alterarMarca((await cel.repo.marcas('l1')).find((x) => x.id === 'm1')!, { cor: 'laranja' }));
    pc.relogio.agora = 3000;
    await pc.repo.removerMarca('m1');
    await pc.repo.removerNota('n1');

    await pc.sync.sincronizar();
    await cel.sync.sincronizar();
    await pc.sync.sincronizar();
    for (const ap of [pc, cel]) {
      expect((await ap.repo.marcas('l1')).map((x) => x.id)).toEqual(['m2']);
      expect(await ap.repo.notas('l1')).toEqual([]);
      expect(await ap.repo.pendentes()).toBe(0);
    }
  });

  it('um aparelho que fica offline por muito tempo não perde o que fez e não apaga o que os outros fizeram', async () => {
    const servidor = new ArmazemMemoria();
    const pc = await aparelho('pc', servidor, { agora: 1000 });
    const cel = await aparelho('celular', servidor, { agora: 1000 });
    await pc.repo.adicionarLivro(livro, new ArrayBuffer(1));
    await pc.sync.sincronizar();
    await cel.sync.sincronizar();
    cel.relogio.agora = 2000;
    await cel.repo.salvarNota(criarNota({ livroId: 'l1', pagina: 3, texto: 'feita offline' }, 220, new Date(2000), 'n-cel'));
    pc.relogio.agora = 3000;
    await pc.repo.salvarNota(criarNota({ livroId: 'l1', pagina: 4, texto: 'feita no pc' }, 220, new Date(3000), 'n-pc'));
    await pc.sync.sincronizar();
    await cel.sync.sincronizar();
    await pc.sync.sincronizar();
    for (const ap of [pc, cel]) expect((await ap.repo.notas('l1')).map((x) => x.id).sort()).toEqual(['n-cel', 'n-pc']);
  });

  it('o relógio avança ao receber dado mais novo: edição feita depois vence mesmo com relógio atrasado', async () => {
    const servidor = new ArmazemMemoria();
    const pc = await aparelho('pc', servidor, { agora: 100_000 });
    const cel = await aparelho('celular', servidor, { agora: 1000 }); // relógio muito atrasado
    await pc.repo.adicionarLivro(livro, new ArrayBuffer(1));
    await pc.repo.salvarPosicao(criarPosicao('l1', { pagina: 50, deslocamento: 0 }, 220, new Date(100_000)));
    await pc.sync.sincronizar();
    await cel.sync.sincronizar();
    await cel.repo.salvarPosicao(criarPosicao('l1', { pagina: 60, deslocamento: 0 }, 220, new Date(1000)));
    await cel.sync.sincronizar();
    await pc.sync.sincronizar();
    expect((await pc.repo.posicao('l1'))?.pagina).toBe(60);
  });

  it('sincronizar sem mudanças não cria pendência nem altera nada; repetir é seguro', async () => {
    const servidor = new ArmazemMemoria();
    const pc = await aparelho('pc', servidor, { agora: 1000 });
    await pc.repo.adicionarLivro(livro, new ArrayBuffer(1));
    await pc.sync.sincronizar();
    const r = await pc.sync.sincronizar();
    expect(r).toEqual({ enviados: 0, recebidos: expect.any(Number), alterados: 0 });
    expect(await pc.repo.pendentes()).toBe(0);
    expect(servidor.tamanho).toBe(1);
  });

  it('muitos registros: vai em lotes e tudo chega', async () => {
    const servidor = new ArmazemMemoria();
    const pc = await aparelho('pc', servidor, { agora: 1000 });
    const cel = await aparelho('celular', servidor, { agora: 1000 });
    await pc.repo.adicionarLivro(livro, new ArrayBuffer(1));
    for (let i = 0; i < 1200; i++) await pc.repo.salvarNota(criarNota({ livroId: 'l1', pagina: 1 + (i % 200), texto: `nota ${i}` }, 220, new Date(1000 + i), `n${i}`));
    await pc.sync.sincronizar();
    await cel.sync.sincronizar();
    expect((await cel.repo.notas('l1')).length).toBe(1200);
  }, 60_000);
});

describe('transporte HTTP', () => {
  it('401 vira erro de token; falha de rede vira erro de rede', async () => {
    const r401 = transporteHttp('https://x.exemplo/', 'tok', async () => new Response('{}', { status: 401 }));
    await expect(r401.enviar({ cursor: 0, registros: [] })).rejects.toMatchObject({ tipo: 'nao-autorizado' });
    const falha = transporteHttp('https://x.exemplo', 'tok', async () => {
      throw new TypeError('fail');
    });
    await expect(falha.enviar({ cursor: 0, registros: [] })).rejects.toBeInstanceOf(ErroSync);
    await expect(falha.enviar({ cursor: 0, registros: [] })).rejects.toMatchObject({ tipo: 'rede' });
  });
  it('manda o token no cabeçalho e o corpo em JSON', async () => {
    let visto: { url: string; init: RequestInit } | null = null;
    const t = transporteHttp('https://x.exemplo/api/', 'segredo-de-teste', async (url, init) => {
      visto = { url: String(url), init: init! };
      return new Response(JSON.stringify({ cursor: 3, registros: [], mais: false }), { status: 200 });
    });
    const r = await t.enviar({ cursor: 2, registros: [] });
    expect(r.cursor).toBe(3);
    expect(visto!.url).toBe('https://x.exemplo/api/sync');
    expect((visto!.init.headers as Record<string, string>).Authorization).toBe('Bearer segredo-de-teste');
  });
});
