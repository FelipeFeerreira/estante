import { describe, expect, it } from 'vitest';
import { criarMarca } from '../src/core/marcas';
import { criarNota } from '../src/core/notas';
import { camposDe, comparar, estaApagado, mesclar, Relogio, remotaCobreLocal, validarRegistro, valorDe, type Registro } from '../src/core/sync';

const reg = (tipo: Registro['tipo'], id: string, campos: Record<string, [unknown, number, string]>): Registro => ({
  tipo,
  id,
  campos: Object.fromEntries(Object.entries(campos).map(([k, [valor, t, d]]) => [k, { valor: valor as never, t, d }])),
});

describe('mesclar: última escrita por campo, com versão', () => {
  it('DUAS POSIÇÕES DIVERGENTES: vence a mais recente, igual nas duas ordens', () => {
    const celular = reg('posicao', 'l1', { pos: [{ pagina: 10, deslocamento: 0.2 }, 1000, 'celular'] });
    const pc = reg('posicao', 'l1', { pos: [{ pagina: 20, deslocamento: 0.7 }, 2000, 'pc'] });
    const ab = mesclar(celular, pc);
    const ba = mesclar(pc, celular);
    expect(ab).toEqual(ba);
    expect(ab.campos.pos?.valor).toEqual({ pagina: 20, deslocamento: 0.7 });
  });

  it('posição é um campo só: página de um aparelho nunca se mistura com deslocamento de outro', () => {
    const a = reg('posicao', 'l1', { pos: [{ pagina: 10, deslocamento: 0.9 }, 3000, 'a'] });
    const b = reg('posicao', 'l1', { pos: [{ pagina: 50, deslocamento: 0.1 }, 2000, 'b'] });
    expect(mesclar(a, b).campos.pos?.valor).toEqual({ pagina: 10, deslocamento: 0.9 });
  });

  it('empate no relógio: decide o id do aparelho, sempre o mesmo', () => {
    const a = reg('posicao', 'l1', { pos: [{ pagina: 1, deslocamento: 0 }, 5000, 'aparelho-a'] });
    const b = reg('posicao', 'l1', { pos: [{ pagina: 2, deslocamento: 0 }, 5000, 'aparelho-b'] });
    expect(mesclar(a, b)).toEqual(mesclar(b, a));
    expect(mesclar(a, b).campos.pos?.d).toBe('aparelho-b');
  });

  it('campos diferentes não se atropelam: cor de um aparelho e nota de outro ficam os dois', () => {
    const base: Record<string, [unknown, number, string]> = { livroId: ['l1', 1, 'x'], pagina: [5, 1, 'x'], cor: ['amarelo', 1, 'x'], area: [{ x: 1, y: 1, w: 5, h: 5 }, 1, 'x'], trecho: [null, 1, 'x'], nota: [null, 1, 'x'], criadoEm: ['2026-12-02T12:00:00.000Z', 1, 'x'] };
    const a = reg('marca', 'm1', { ...base, cor: ['rosa', 100, 'a'] });
    const b = reg('marca', 'm1', { ...base, nota: ['abismo', 200, 'b'] });
    const m = mesclar(a, b);
    expect(m.campos.cor?.valor).toBe('rosa');
    expect(m.campos.nota?.valor).toBe('abismo');
    expect(m).toEqual(mesclar(b, a));
  });

  it('é idempotente e associativa', () => {
    const a = reg('nota', 'n', { texto: ['a', 1, 'a'], pagina: [1, 9, 'a'] });
    const b = reg('nota', 'n', { texto: ['b', 2, 'b'], trecho: ['t', 3, 'b'] });
    const c = reg('nota', 'n', { pagina: [7, 10, 'c'], texto: ['c', 2, 'c'] });
    expect(mesclar(a, a)).toEqual(a);
    expect(mesclar(mesclar(a, b), c)).toEqual(mesclar(a, mesclar(b, c)));
    expect(mesclar(mesclar(a, b), c)).toEqual(mesclar(mesclar(c, a), b));
  });

  it('mesclar com null devolve o outro', () => {
    const a = reg('nota', 'n', { texto: ['a', 1, 'a'] });
    expect(mesclar(null, a)).toEqual(a);
    expect(mesclar(a, null)).toEqual(a);
  });

  it('remoção é um campo: apagar depois de editar apaga; editar depois de apagar não ressuscita', () => {
    const edit = reg('marca', 'm', { cor: ['azul', 100, 'a'] });
    const apaga = reg('marca', 'm', { apagado: [true, 200, 'b'] });
    expect(estaApagado(mesclar(edit, apaga))).toBe(true);
    const editaDepois = reg('marca', 'm', { cor: ['verde', 300, 'a'] });
    expect(estaApagado(mesclar(mesclar(edit, apaga), editaDepois))).toBe(true);
    const restaura = reg('marca', 'm', { apagado: [false, 400, 'a'] });
    expect(estaApagado(mesclar(mesclar(edit, apaga), restaura))).toBe(false);
  });
});

describe('comparar / remotaCobreLocal', () => {
  it('ordem total por t e depois por d', () => {
    expect(comparar({ t: 1, d: 'b' }, { t: 2, d: 'a' })).toBe(-1);
    expect(comparar({ t: 2, d: 'a' }, { t: 2, d: 'b' })).toBe(-1);
    expect(comparar({ t: 2, d: 'a' }, { t: 2, d: 'a' })).toBe(0);
  });
  it('a remota cobre o local só se nenhum campo local for mais novo ou estiver ausente nela', () => {
    const remota = reg('nota', 'n', { texto: ['x', 5, 'a'] });
    expect(remotaCobreLocal({ texto: { t: 5, d: 'a' } }, remota)).toBe(true);
    expect(remotaCobreLocal({ texto: { t: 6, d: 'a' } }, remota)).toBe(false);
    expect(remotaCobreLocal({ texto: { t: 5, d: 'a' }, pagina: { t: 1, d: 'a' } }, remota)).toBe(false);
  });
});

describe('Relogio', () => {
  it('nunca repete nem volta, mesmo com o relógio parado ou atrasado', () => {
    const r = new Relogio(() => 1000);
    const a = r.proximo();
    const b = r.proximo();
    expect(b).toBeGreaterThan(a);
    r.ver(5000);
    expect(r.proximo()).toBeGreaterThan(5000);
  });
});

describe('camposDe ⇄ valorDe', () => {
  const agora = new Date('2026-12-02T12:00:00Z');
  const toRegistro = (tipo: Registro['tipo'], id: string, campos: Record<string, unknown>): Registro =>
    ({ tipo, id, campos: Object.fromEntries(Object.entries(campos).map(([k, v]) => [k, { valor: v as never, t: agora.getTime(), d: 'x' }])) });

  it('nota volta igual', () => {
    const n = criarNota({ livroId: 'l1', pagina: 3, texto: 'oi', trecho: 'tr' }, 99, agora, 'n1');
    expect(valorDe(toRegistro('nota', 'n1', camposDe('nota', n)))).toEqual(n);
  });
  it('marca (com nota) volta igual', () => {
    const m = criarMarca({ livroId: 'l1', pagina: 5, cor: 'rosa', retangulo: { x: 1, y: 2, w: 30, h: 4 }, nota: 'abismo' }, 99, agora, 'm1');
    expect(valorDe(toRegistro('marca', 'm1', camposDe('marca', m)))).toEqual(m);
  });
  it('livro com capítulos e faixas volta igual', () => {
    const l = { id: 'l1', titulo: 'T', autor: 'A', paginas: 220, capitulos: [{ titulo: 'Canto I', pagina: 1, fim: 10 }, { titulo: 'Cap', pagina: 12 }], adicionadoEm: agora.toISOString() };
    expect(valorDe(toRegistro('livro', 'l1', camposDe('livro', l)))).toEqual(l);
  });
  it('dado inválido vindo de fora vira null, não entra no app', () => {
    expect(valorDe(toRegistro('marca', 'm', { livroId: 'l', pagina: 1, cor: 'roxo', area: { x: 1, y: 1, w: 1, h: 1 } }))).toBeNull();
    expect(valorDe(toRegistro('marca', 'm', { livroId: 'l', pagina: 1, cor: 'rosa', area: 'x' }))).toBeNull();
    expect(valorDe(toRegistro('nota', 'n', { livroId: 'l', pagina: 1, texto: '   ' }))).toBeNull();
    expect(valorDe(toRegistro('livro', 'l', { titulo: 'x', paginas: 0 }))).toBeNull();
    expect(valorDe(toRegistro('posicao', 'l', { pos: { pagina: 'a', deslocamento: 0 } }))).toBeNull();
  });
});

describe('validarRegistro', () => {
  const ok = { tipo: 'nota', id: 'n1', campos: { texto: { valor: 'x', t: 1, d: 'a' } } };
  it('aceita registro bem formado', () => {
    expect(validarRegistro(ok).ok).toBe(true);
  });
  it('recusa tipo, id, campo fora da lista e versão ruim', () => {
    expect(validarRegistro({ ...ok, tipo: 'outro' }).ok).toBe(false);
    expect(validarRegistro({ ...ok, id: '' }).ok).toBe(false);
    expect(validarRegistro({ ...ok, campos: { hack: { valor: 1, t: 1, d: 'a' } } }).ok).toBe(false);
    expect(validarRegistro({ ...ok, campos: { texto: { valor: 'x', t: -1, d: 'a' } } }).ok).toBe(false);
    expect(validarRegistro({ ...ok, campos: { texto: { valor: 'x', t: 1 } } }).ok).toBe(false);
    expect(validarRegistro({ ...ok, campos: { texto: { t: 1, d: 'a' } } }).ok).toBe(false);
    expect(validarRegistro(null).ok).toBe(false);
  });
});
