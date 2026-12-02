import type { Repositorio } from '../store/db';
import { ErroSync, Sincronizador, transporteHttp } from './cliente';
import { lerConfig, type ConfigSync } from './config';
import { MotorGitHub, type Motor } from './github';

export type Fase = 'desligada' | 'ocioso' | 'sincronizando' | 'erro';
export interface EstadoSync {
  fase: Fase;
  mensagem: string;
  /** Quando a última sincronização terminou bem (ms), ou null. */
  ultima: number | null;
  pendentes: number;
  /** Avisos que não impedem a sincronização (ex.: PDF acima de 90 MB). */
  avisos: string[];
}

export function criarMotorPadrao(repo: Repositorio, c: ConfigSync): Motor {
  if (c.tipo === 'github') return new MotorGitHub(repo, c);
  const sinc = new Sincronizador(repo, transporteHttp(c.url, c.token));
  return { sincronizar: async () => ({ ...(await sinc.sincronizar()), avisos: [] }) };
}

/** Decide quando sincronizar: ao abrir, ao voltar à aba, ao voltar a rede, 4 s depois de uma mudança e a cada minuto. */
export class Controlador extends EventTarget {
  estado: EstadoSync = { fase: 'desligada', mensagem: 'Desconectado. A Estante funciona só neste aparelho.', ultima: null, pendentes: 0, avisos: [] };
  private config: ConfigSync | null = lerConfig();
  private motor: Motor | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private rodando = false;
  private parar: (() => void)[] = [];

  constructor(
    private readonly repo: Repositorio,
    private readonly criarMotor: (repo: Repositorio, c: ConfigSync) => Motor = criarMotorPadrao,
  ) {
    super();
    this.partirDoConfig();
  }

  private partirDoConfig(): void {
    if (this.config) this.estado = { ...this.estado, fase: 'ocioso', mensagem: 'Conectado.' };
  }

  get ligado(): boolean {
    return this.config !== null;
  }
  get configAtual(): ConfigSync | null {
    return this.config;
  }
  get temDownload(): boolean {
    return this.config?.tipo === 'github';
  }

  iniciar(): void {
    this.parar.push(this.repo.aoMudar(() => this.agendar()));
    const visivel = () => document.visibilityState === 'visible' && this.agendar(300);
    const volta = () => this.agendar(300);
    document.addEventListener('visibilitychange', visivel);
    window.addEventListener('online', volta);
    const intervalo = setInterval(() => document.visibilityState === 'visible' && this.agendar(0), 60_000);
    this.parar.push(() => {
      document.removeEventListener('visibilitychange', visivel);
      window.removeEventListener('online', volta);
      clearInterval(intervalo);
    });
    void this.atualizarPendentes().then(() => {
      if (this.config) this.agendar(300);
      else this.mudar({ fase: 'desligada' });
    });
  }

  /** Liga (ou troca) o destino da sincronização, ou desliga com `null`. Ao ligar, tudo o que existe aqui sobe. */
  async configurar(c: ConfigSync | null): Promise<void> {
    this.config = c;
    this.motor = null;
    if (!c) {
      this.mudar({ fase: 'desligada', mensagem: 'Desconectado. A Estante funciona só neste aparelho.', avisos: [] });
      return;
    }
    await this.repo.reiniciarSincronizacao();
    this.mudar({ fase: 'ocioso', mensagem: 'Conectado. Sincronizando…', avisos: [] });
  }

  agendar(ms = 4000): void {
    if (!this.config) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.agora(), ms);
  }

  /** Baixa o PDF de um livro do repositório (só no modo GitHub). */
  async baixarPdf(livroId: string, progresso?: (lidos: number, total: number) => void): Promise<ArrayBuffer> {
    if (!this.config) throw new ErroSync('repositorio', 'A sincronização está desconectada.');
    this.motor ??= this.criarMotor(this.repo, this.config);
    if (!this.motor.baixarPdf) throw new ErroSync('repositorio', 'Este tipo de sincronização não guarda PDFs.');
    return this.motor.baixarPdf(livroId, progresso);
  }

  async agora(): Promise<boolean> {
    if (!this.config || this.rodando) return false;
    this.rodando = true;
    this.mudar({ fase: 'sincronizando', mensagem: 'Sincronizando…' });
    let ok = false;
    try {
      this.motor ??= this.criarMotor(this.repo, this.config);
      const r = await this.motor.sincronizar();
      this.estado = { ...this.estado, ultima: Date.now(), avisos: r.avisos };
      await this.atualizarPendentes();
      this.mudar({ fase: 'ocioso', mensagem: 'Sincronizado.' });
      if (r.alterados > 0) this.dispatchEvent(new Event('dados'));
      ok = true;
    } catch (e) {
      const tipo = e instanceof ErroSync ? e.tipo : 'servidor';
      const msg = e instanceof ErroSync ? e.message : 'Falha inesperada ao sincronizar.';
      await this.atualizarPendentes();
      this.mudar({ fase: 'erro', mensagem: msg });
      if (tipo === 'rede' || tipo === 'servidor' || tipo === 'conflito') this.agendar(30_000);
      else if (tipo === 'limite') this.agendar(120_000);
    } finally {
      this.rodando = false;
      if (ok && (await this.repo.pendentes()) > 0) this.agendar(4000);
    }
    return ok;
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
