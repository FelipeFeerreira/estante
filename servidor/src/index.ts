/**
 * Servidor de sincronização da Estante.
 * Variáveis: ESTANTE_TOKEN (obrigatória, ≥ 24 caracteres), DATABASE_URL (Postgres) ou ARMAZEM=memoria,
 * PORTA (8787), HOST (0.0.0.0), ORIGENS (lista separada por vírgula de origens de navegador permitidas).
 */
import { ArmazemMemoria } from './armazem-memoria';
import { criarServidorHttp } from './http';
import type { Armazem } from './servico';

const token = process.env.ESTANTE_TOKEN ?? '';
if (token.length < 24) {
  console.error('ESTANTE_TOKEN ausente ou curto demais (mínimo 24 caracteres). Defina em servidor/.env.');
  process.exit(1);
}

let armazem: Armazem;
if (process.env.ARMAZEM === 'memoria') {
  armazem = new ArmazemMemoria();
  console.warn('Usando armazém em memória: os dados somem ao reiniciar.');
} else {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL ausente.');
    process.exit(1);
  }
  const { ArmazemPg } = await import('./armazem-pg');
  for (let tentativa = 1; ; tentativa++) {
    try {
      armazem = await ArmazemPg.abrir(url);
      break;
    } catch (e) {
      if (tentativa >= 20) throw e;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}

const origens = (process.env.ORIGENS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const porta = Number(process.env.PORTA ?? 8787);
const host = process.env.HOST ?? '0.0.0.0';
const servidor = criarServidorHttp({ armazem, token, origens });
servidor.listen(porta, host, () => console.log(`Estante: sincronização ouvindo em ${host}:${porta} (origens: ${origens.length ? origens.join(', ') : 'nenhuma'})`));
for (const sinal of ['SIGINT', 'SIGTERM'] as const) process.on(sinal, () => servidor.close(() => process.exit(0)));
