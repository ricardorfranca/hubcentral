/**
 * @file login-rate-limit.ts
 * @module http
 *
 * Limite de tentativas de login falhas, em memória (o sistema roda em um único
 * processo). Conta falhas por e-mail e por IP numa janela deslizante; ao passar
 * do limite, novas tentativas recebem 429 até a janela esvaziar. Login com
 * sucesso zera o contador do e-mail.
 *
 * Reiniciar o serviço zera os contadores: é uma proteção contra força bruta
 * automatizada, não um bloqueio permanente.
 */

/** Janela de contagem: 15 minutos. */
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
/** Falhas por e-mail dentro da janela antes de bloquear. */
export const MAX_FAILURES_PER_EMAIL = 5;
/** Falhas por IP dentro da janela antes de bloquear (vários usuários atrás do mesmo NAT). */
export const MAX_FAILURES_PER_IP = 20;

/** Contador de falhas recentes por chave. */
export class LoginRateLimiter {
  private readonly failures = new Map<string, number[]>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Falhas ainda dentro da janela para a chave (descarta as antigas). */
  private recent(key: string): number[] {
    const cutoff = this.now() - LOGIN_WINDOW_MS;
    const list = (this.failures.get(key) ?? []).filter((t) => t > cutoff);
    if (list.length === 0) this.failures.delete(key);
    else this.failures.set(key, list);
    return list;
  }

  /**
   * Indica se a tentativa deve ser bloqueada e, se sim, quantos ms faltam.
   *
   * @param email - E-mail informado (normalizado em minúsculas).
   * @param ip - IP do cliente.
   * @returns `0` se pode tentar; senão, ms até liberar.
   */
  retryAfterMs(email: string, ip: string): number {
    const checks: Array<[string, number]> = [[`e:${email.toLowerCase()}`, MAX_FAILURES_PER_EMAIL], [`i:${ip}`, MAX_FAILURES_PER_IP]];
    let wait = 0;
    for (const [key, max] of checks) {
      const list = this.recent(key);
      if (list.length >= max) {
        const oldestRelevant = list[list.length - max]!;
        wait = Math.max(wait, oldestRelevant + LOGIN_WINDOW_MS - this.now());
      }
    }
    return wait;
  }

  /** Registra uma tentativa falha. */
  recordFailure(email: string, ip: string): void {
    for (const key of [`e:${email.toLowerCase()}`, `i:${ip}`]) {
      const list = this.recent(key);
      list.push(this.now());
      this.failures.set(key, list);
    }
    // Evita crescimento sem limite sob ataque distribuído.
    if (this.failures.size > 50_000) this.failures.clear();
  }

  /** Login bem-sucedido: zera as falhas do e-mail. */
  recordSuccess(email: string): void {
    this.failures.delete(`e:${email.toLowerCase()}`);
  }
}
