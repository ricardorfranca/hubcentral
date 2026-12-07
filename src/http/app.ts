/**
 * @file app.ts
 * @module http
 *
 * Monta a aplicação HTTP (Fastify) do HUB Central: autenticação delegada ao
 * IAM, tratamento de erros de domínio e registro das rotas de contatos e CRM.
 */

import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import multipart from "@fastify/multipart";
import type { Pool } from "pg";
import { mapError } from "./error-mapping.js";
import { registerProjetosRoutes } from "./routes/projetos.js";
import { registerContactRoutes } from "./routes/contacts.js";
import { registerCrmRoutes } from "./routes/crm.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerUserRoutes } from "./routes/users.js";
import { registerCrmExtraRoutes, registerCrmMessagingRoutes } from "./routes/crm-extra.js";
import { registerCrmSalesRoutes } from "./routes/crm-sales.js";
import { registerNotificationRoutes } from "./routes/notifications.js";
import { registerSettingsRoutes } from "./routes/settings.js";
import { registerBackupRoutes } from "./routes/backup.js";
import { registerImportExportRoutes } from "./routes/import-export.js";
import { registerCommsRoutes } from "./routes/comms.js";
import { registerApiKeyRoutes, registerExternalApiRoutes } from "./routes/api-keys.js";
import { resolveSession } from "../core/iam/session-service.js";
import { resolveApiKey } from "../core/iam/api-key-service.js";
import { enforcePolicy, unclassifiedRoutes, type ResolvedPrincipal } from "./access-policy.js";

/** Extensão do request com o principal autenticado (usuário ou chave de API). */
declare module "fastify" {
  interface FastifyRequest {
    /** `user_id` autenticado (sessão de usuário), ou `null`. */
    userId: string | null;
    /** `id` da chave de API autenticada (integração externa), ou `null`. */
    apiKeyId: string | null;
  }
  interface FastifyInstance {
    /** Rotas registradas (`"MÉTODO url"`), para conferir a política de acesso. */
    routeKeys: string[];
  }
}

/** Extrai o segredo Bearer (ou X-API-Key) da requisição, ou `null`. */
function extractToken(request: FastifyRequest): string | null {
  const authorization = request.headers.authorization;
  const match = authorization ? /^Bearer\s+(.+)$/i.exec(authorization) : null;
  if (match) return match[1]!;
  const apiKeyHeader = request.headers["x-api-key"];
  if (typeof apiKeyHeader === "string" && apiKeyHeader.trim() !== "") return apiKeyHeader.trim();
  return null;
}

const ANONYMOUS: ResolvedPrincipal = { userId: null, apiKeyId: null, role: null, passwordSet: true };

/**
 * Resolve o principal autenticado a partir do token. Primeiro tenta uma sessão
 * de usuário (IAM, `core.sessions`, usuário ativo); se não for uma sessão
 * válida, tenta uma chave de API ativa (`core.api_keys`).
 *
 * @param pool - Pool de conexões.
 * @param request - Requisição Fastify.
 * @returns O principal (campos `null` quando anônimo).
 */
async function resolvePrincipal(pool: Pool, request: FastifyRequest): Promise<ResolvedPrincipal> {
  const token = extractToken(request);
  if (!token) return ANONYMOUS;
  const client = await pool.connect();
  try {
    const session = await resolveSession(client, token);
    if (session) {
      return { userId: session.userId, apiKeyId: null, role: session.role, passwordSet: session.passwordSet };
    }
    const apiKeyId = await resolveApiKey(client, token);
    return { ...ANONYMOUS, apiKeyId };
  } catch {
    return ANONYMOUS;
  } finally {
    client.release();
  }
}

/** Nível de log: silencioso nos testes; `warn` (erros e alertas) ou `LOG_LEVEL` no resto. */
function logLevel(): string {
  if (process.env.LOG_LEVEL) return process.env.LOG_LEVEL;
  return process.env.VITEST || process.env.NODE_ENV === "test" ? "silent" : "warn";
}

/**
 * Cria a instância Fastify configurada com autenticação, tratamento de erros e
 * rotas. A instância não é iniciada (use `.listen`) — facilita testes com
 * `.inject`.
 *
 * @param pool - Pool de conexões PostgreSQL.
 * @returns A instância Fastify pronta.
 */
export function buildApp(pool: Pool): FastifyInstance {
  // O Assistente de Importação reenvia as linhas já parseadas como JSON na etapa
  // de execução; elevamos o limite de corpo para acomodar lotes grandes.
  const app = Fastify({
    // Log estruturado (journald). Segredos de autenticação nunca vão para o log.
    logger: {
      level: logLevel(),
      redact: ["req.headers.authorization", 'req.headers["x-api-key"]', "req.headers.cookie"],
    },
    // O nginx local repassa o IP real do cliente (usado no limite de tentativas de login).
    trustProxy: ["127.0.0.1", "::1"],
    bodyLimit: Number(process.env.JSON_BODY_LIMIT_BYTES ?? 52_428_800), // 50 MiB
  });

  // Coleta as rotas registradas para conferir a política de acesso.
  app.decorate("routeKeys", [] as string[]);
  app.addHook("onRoute", (route) => {
    for (const method of [route.method].flat()) app.routeKeys.push(`${method} ${route.url}`);
  });
  app.addHook("onReady", async () => {
    const missing = unclassifiedRoutes(app.routeKeys);
    if (missing.length > 0) {
      app.log.error({ routes: missing }, "Rotas sem política de acesso (serão recusadas).");
    }
  });

  // Upload de anexos (multipart). O limite de tamanho efetivo é validado no
  // serviço a partir da Central de Configurações; aqui usamos um teto de guarda.
  void app.register(multipart, {
    limits: { fileSize: Number(process.env.UPLOADS_MAX_BYTES ?? 26_214_400) },
  });

  // Resolve o principal (usuário ou chave de API) e aplica a política de acesso
  // ANTES de ler o corpo: requisição sem permissão é recusada logo de saída.
  app.decorateRequest("userId", null);
  app.decorateRequest("apiKeyId", null);
  app.addHook("onRequest", async (request) => {
    const principal = await resolvePrincipal(pool, request);
    request.userId = principal.userId;
    request.apiKeyId = principal.apiKeyId;
    await enforcePolicy(pool, request, principal);
  });

  // Cabeçalhos de segurança em todas as respostas da API.
  app.addHook("onSend", async (request, reply) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "DENY");
    reply.header("Referrer-Policy", "no-referrer");
    if (request.url.startsWith("/api/") && !reply.hasHeader("Cache-Control")) {
      reply.header("Cache-Control", "no-store");
    }
  });

  // Converte erros de domínio em respostas HTTP padronizadas. Erros inesperados
  // (500) vão para o log com a pilha, sem expor detalhes ao cliente.
  app.setErrorHandler((error, request, reply) => {
    const { status, body } = mapError(error);
    if (status >= 500) {
      request.log.error({ err: error, route: request.routeOptions.url, method: request.method }, "Erro interno");
    }
    void reply.status(status).send(body);
  });

  app.get("/health", async () => ({ status: "ok" }));

  registerAuthRoutes(app, pool);
  registerUserRoutes(app, pool);
  registerContactRoutes(app, pool);
  registerCrmRoutes(app, pool);
  registerCrmExtraRoutes(app, pool);
  registerCrmMessagingRoutes(app, pool);
  registerCrmSalesRoutes(app, pool);
  registerNotificationRoutes(app, pool);
  registerSettingsRoutes(app, pool);
  registerBackupRoutes(app, pool);
  registerImportExportRoutes(app, pool);
  registerCommsRoutes(app, pool);
  registerProjetosRoutes(app, pool);
  registerApiKeyRoutes(app, pool);
  registerExternalApiRoutes(app, pool);

  return app;
}
