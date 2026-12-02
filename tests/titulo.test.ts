import { describe, expect, it } from 'vitest';
import { tituloDoNome } from '../src/pdf';

describe('tituloDoNome', () => {
  it('tira extensão, separadores e ISBN do nome do arquivo', () => {
    expect(tituloDoNome('a-divina-comedia_inferno-9788573261219-8573261218.pdf')).toBe('a divina comedia inferno');
    expect(tituloDoNome('Meu Livro.PDF')).toBe('Meu Livro');
  });
  it('nome vazio vira "Sem título"', () => {
    expect(tituloDoNome('.pdf')).toBe('Sem título');
  });
});
