import type { Repositorio } from '../store/db';
import { ErroSync, Sincronizador, transporteHttp, type ResultadoSync, type Transporte } from './cliente';
import { lerConfig, type ConfigSync } from './config';

export type Fase = 'desligada' | 'ocioso' | 'sincronizando' | 'erro';
export interface EstadoSync {
  fase: Fase;
  mensagem: string;
  /** Quando a última sincronização terminou bem (ms), ou null. */
  ultima: number | null;
  pendentes: number;
}

/** Decide quando sincronizar: ao abrir, ao voltar à aba, ao voltar a rede, 4 s depois de uma mudança e a cada minuto. */
export class Controlador extends EventTarget {
  estado: EstadoSync = { fase: 'desligada', mensagem: 'Sincronização desligada.', ultima: null, pendentes: 0 };
  private config: ConfigSync | null = lerConfig();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private rodando = false;
  private parar: (() => void)[] = [];

  constructor(
    private readonly repo: Repositorio,
    private readonly criarTransporte: (c: ConfigSync) => Transporte = (c) => transporteHttp(c.url, c.token),
  ) {
    super();
  }

  get ligado(): boolean {
    return this.config !== null;
  }
  get configAtual(): ConfigSync | null {
    return this.config;
  }

  iniciar(): void {
    this.parar.push(this.repo.aoMudar(() => this.agendar()));
    const visivel = () => document.visibilityState === 'visible' && this.agendar(300);
    document.addEventListener('visibilitychange', visivel);
    window.addEventListener('online', () => this.agendar(300));
    const intervalo = setInterval(() => document.visibilityState === 'visible' && this.agendar(0), 60_000);
    this.parar.push(() => {
      document.removeEventListener('visibilitychange', visivel);
      clearInterval(intervalo);
    });
    void this.atualizarPendentes().then(() => {
      if (this.config) this.agendar(300);
      else this.mudar({ fase: 'desligada' });
    });
  }

  configurar(c: ConfigSync | null): void {
    this.config = c;
    if (!c) this.mudar({ fase: 'desligada', mensagem: 'Sincronização desligada.' });
    else this.mudar({ fase: 'ocioso', mensagem: 'Configurada. Sincronizando…' });
  }

  agendar(ms = 4000): void {
    if (!this.config) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.agora(), ms);
  }

  async agora(): Promise<ResultadoSync | null> {
    if (!this.config || this.rodando) return null;
    this.rodando = true;
    this.mudar({ fase: 'sincronizando', mensagem: 'Sincronizando…' });
    try {
      const r = await new Sincronizador(this.repo, this.criarTransporte(this.config)).sincronizar();
      this.estado = { ...this.estado, ultima: Date.now() };
      await this.atualizarPendentes();
      this.mudar({ fase: 'ocioso', mensagem: 'Sincronizado.' });
      if (r.alterados > 0) this.dispatchEvent(new Event('dados'));
      return r;
    } catch (e) {
      const tipo = e instanceof ErroSync ? e.tipo : 'servidor';
      const msg = e instanceof ErroSync ? e.message : 'Falha ao sincronizar.';
      await this.atualizarPendentes();
      this.mudar({ fase: 'erro', mensagem: tipo === 'rede' ? 'Sem conexão com o servidor. Seus dados continuam salvos aqui e serão enviados quando voltar.' : msg });
      if (tipo === 'rede' || tipo === 'servidor') this.agendar(30_000);
      return null;
    } finally {
      this.rodando = false;
      if ((await this.repo.pendentes()) > 0 && this.estado.fase === 'ocioso') this.agendar(4000);
    }
  }

  private async atualizarPendentes(): Promise<void> {
    this.estado = { ...this.estado, pendentes: await this.repo.pendentes() };
  }

  private mudar(p: Partial<EstadoSync>): void {
    this.estado = { ...this.estado, ...p };
    this.dispatchEvent(new Event('estado'));
  }

  encerrar(): void {
    clearTimeout(this.timer);
    for (const f of this.parar) f();
    this.parar = [];
  }
}
