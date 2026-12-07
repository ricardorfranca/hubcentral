/**
 * @file auth.ts
 * @module http/routes
 *
 * Rotas de autenticação do IAM: login (cria sessão), definição de senha
 * (primeiro acesso/troca) e logout (revoga sessão).
 */

import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { withTransaction } from "../../core/db/pool.js";
import { authenticate, setPassword, verifyCurrentPassword } from "../../core/iam/identity-service.js";
import { createSession, revokeSession, revokeUserSessions } from "../../core/iam/session-service.js";
import { listUserPermissions } from "../../core/iam/rbac.js";
import { getUserById } from "../../core/iam/identity-service.js";
import { DomainError, ErrorCode } from "../../core/errors.js";
import { LoginRateLimiter } from "../login-rate-limit.js";

/** Extrai o token Bearer do header Authorization, se presente. */
function bearerToken(authorization: string | undefined): string | null {
  if (!authorization) return null;
  const match = /^Bearer\s+(.+)$/i.exec(authorization);
  return match ? match[1]! : null;
}

/**
 * Registra as rotas de autenticação na instância Fastify.
 *
 * @param app - Instância Fastify.
 * @param pool - Pool de conexões.
 */
export function registerAuthRoutes(app: FastifyInstance, pool: Pool): void {
  const limiter = new LoginRateLimiter();

  // Login: valida credenciais e cria uma sessão. Sinaliza se precisa trocar senha.
  // Tentativas falhas são limitadas por e-mail e por IP (proteção contra força bruta).
  app.post<{ Body: { email: string; password: string } }>("/api/auth/login", async (request, reply) => {
    const email = typeof request.body?.email === "string" ? request.body.email : "";
    const password = typeof request.body?.password === "string" ? request.body.password : "";
    const waitMs = limiter.retryAfterMs(email, request.ip);
    if (waitMs > 0) {
      reply.header("Retry-After", String(Math.ceil(waitMs / 1000)));
      throw new DomainError(
        ErrorCode.AUTH_TOO_MANY_ATTEMPTS,
        "Muitas tentativas de login. Aguarde alguns minutos e tente de novo.",
        { retry_after_seconds: Math.ceil(waitMs / 1000) },
      );
    }
    let result;
    try {
      result = await withTransaction(pool, async (client) => {
        const user = await authenticate(client, email, password);
        const session = await createSession(client, user.id);
        const permissions = await listUserPermissions(client, user.id);
        return { user, session, permissions };
      });
    } catch (err) {
      if (err instanceof DomainError && err.code === ErrorCode.IAM_INVALID_CREDENTIALS) {
        limiter.recordFailure(email, request.ip);
      }
      throw err;
    }
    limiter.recordSuccess(email);
    return reply.send({
      token: result.session.token,
      expires_at: result.session.expiresAt,
      user: {
        id: result.user.id,
        email: result.user.email,
        role: result.user.role,
        password_set: result.user.password_set,
      },
      permissions: result.permissions,
      must_change_password: !result.user.password_set,
    });
  });

  // Definição de senha (primeiro acesso ou troca). Requer autenticação. Quem já
  // tem senha definitiva precisa informar a senha atual (uma sessão roubada não
  // basta para trocar a senha). As outras sessões do usuário são encerradas.
  app.post<{ Body: { new_password: string; current_password?: string } }>("/api/auth/set-password", async (request, reply) => {
    const userId = request.userId;
    if (!userId) {
      return reply.status(401).send({ code: "AUTH_UNAUTHORIZED", message: "Requisição não autenticada.", details: {} });
    }
    const token = bearerToken(request.headers.authorization) ?? undefined;
    await withTransaction(pool, async (client) => {
      const user = await getUserById(client, userId);
      if (user?.password_set) {
        await verifyCurrentPassword(client, userId, request.body?.current_password ?? "");
      }
      await setPassword(client, userId, request.body?.new_password ?? "");
      await revokeUserSessions(client, userId, token);
    });
    return reply.status(204).send();
  });

  // Logout: revoga a sessão do token apresentado.
  app.post("/api/auth/logout", async (request, reply) => {
    const token = bearerToken(request.headers.authorization);
    if (token) {
      await withTransaction(pool, (client) => revokeSession(client, token));
    }
    return reply.status(204).send();
  });

  // Perfil do usuário autenticado + permissões RBAC (para o frontend).
  app.get("/api/auth/me", async (request, reply) => {
    const userId = request.userId;
    if (!userId) {
      return reply.status(401).send({ code: "AUTH_UNAUTHORIZED", message: "Requisição não autenticada.", details: {} });
    }
    const result = await withTransaction(pool, async (client) => {
      const user = await getUserById(client, userId);
      const permissions = await listUserPermissions(client, userId);
      return { user, permissions };
    });
    if (!result.user) {
      return reply.status(404).send({ code: "IAM_USER_NOT_FOUND", message: "Usuário não encontrado.", details: {} });
    }
    return reply.send({
      user: {
        id: result.user.id,
        email: result.user.email,
        role: result.user.role,
        password_set: result.user.password_set,
      },
      permissions: result.permissions,
    });
  });
}
