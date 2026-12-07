/**
 * @file access-policy.ts
 * @module http
 *
 * Política de acesso CENTRAL da API, com bloqueio por padrão (default-deny).
 *
 * Toda rota registrada precisa estar classificada em {@link ROUTE_POLICIES}:
 *
 * - `public`: sem autenticação (login, logotipo, health).
 * - `apiKey`: exige uma chave de API válida; a rota confere os namespaces da chave.
 * - `session`: exige usuário logado; a própria rota faz as checagens finas
 *   (ex.: Projetos confere namespace e participação; Usuários exige admin).
 * - `permission`: exige usuário logado com AO MENOS UM dos namespaces listados
 *   (superadmin passa sempre). A checagem acontece aqui, antes do handler.
 *
 * Uma rota sem classificação é recusada (403) e registrada no log: esquecer de
 * classificar uma rota nova nunca a deixa aberta. O teste
 * `tests/http/access-policy.test.ts` acusa rotas sem classificação.
 *
 * Também aqui: o usuário com senha temporária só pode definir a senha, e os
 * identificadores de URL que devem ser UUID são validados (400 em vez de 500).
 */

import type { FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { DomainError, ErrorCode } from "../core/errors.js";

/** Classificação de acesso de uma rota. */
export type RoutePolicy =
  | { kind: "public" }
  | { kind: "apiKey" }
  | { kind: "session" }
  | { kind: "permission"; anyOf: readonly string[] };

const PUBLIC: RoutePolicy = { kind: "public" };
const API_KEY: RoutePolicy = { kind: "apiKey" };
const SESSION: RoutePolicy = { kind: "session" };
/** Exige ao menos um dos namespaces. */
function perm(...anyOf: string[]): RoutePolicy {
  return { kind: "permission", anyOf };
}

/** Qualquer visualização de Contatos, inclusive pelas telas de CRM que buscam contatos. */
const CONTACT_VIEW = ["core:contatos:visualizar", "crm:contas:visualizar", "crm:oportunidades:visualizar"];
/** Qualquer tela de CRM (listas, etapas e SLA são consultas de apoio de várias telas). */
const CRM_ANY_VIEW = [
  "crm:oportunidades:visualizar", "crm:contas:visualizar", "crm:atividades:visualizar", "crm:forecast:visualizar",
  "crm:campanhas:visualizar", "crm:relatorios:fechamentos", "crm:config:listas", "crm:config:sla",
  "crm:leads:visualizar", "crm:pipeline:visualizar",
];
/** Quem cadastra contato, empresa ou oportunidade (consulta de CNPJ/CEP). */
const CONTACT_FORM = [
  "core:contatos:criar", "core:contatos:editar", "crm:contas:criar", "crm:contas:editar", "crm:oportunidades:criar",
];

/**
 * Classificação de TODAS as rotas, chaveada por `"MÉTODO /url/da/rota"` (a URL
 * como registrada, com `:parametros`). HEAD usa a classificação do GET.
 */
export const ROUTE_POLICIES: Readonly<Record<string, RoutePolicy>> = {
  // --- Públicas ---
  "GET /health": PUBLIC,
  "POST /api/auth/login": PUBLIC,
  "POST /api/auth/logout": PUBLIC,
  "GET /api/branding": PUBLIC,
  "GET /uploads/branding/:file": PUBLIC,

  // --- Integração externa (chave de API; a rota confere os namespaces da chave) ---
  "POST /api/external/crm/leads": API_KEY,

  // --- Autenticação ---
  "POST /api/auth/set-password": SESSION,
  "GET /api/auth/me": SESSION,

  // --- Rotas que fazem a própria checagem de permissão (exigem login aqui) ---
  "GET /api/iam/api-keys/namespaces": SESSION,
  "GET /api/iam/api-keys": SESSION,
  "POST /api/iam/api-keys": SESSION,
  "PUT /api/iam/api-keys/:id/permissions": SESSION,
  "POST /api/iam/api-keys/:id/revoke": SESSION,
  "GET /api/backup": SESSION,
  "POST /api/backup/restore": SESSION,
  "GET /api/me/channel": SESSION,
  "PUT /api/me/channel": SESSION,
  "GET /api/iam/users/:id/channel": SESSION,
  "PUT /api/iam/users/:id/channel": SESSION,
  "POST /api/me/channel/test": SESSION,
  "POST /api/comms/whatsapp": SESSION,
  "POST /api/comms/sms": SESSION,
  "POST /api/comms/call": SESSION,
  "POST /api/import-export/contacts/preview": SESSION,
  "POST /api/import-export/contacts/import": SESSION,
  "POST /api/import-export/contacts/export": SESSION,
  "GET /api/import-export/contacts/export-metadata": SESSION,
  "GET /api/notifications": SESSION,
  "GET /api/notifications/unread-count": SESSION,
  "POST /api/notifications/:id/read": SESSION,
  "POST /api/notifications/read-all": SESSION,
  "GET /api/settings": SESSION,
  "POST /api/settings/smtp/test": SESSION,
  "POST /api/settings/sms/test": SESSION,
  "POST /api/settings/branding/logo": SESSION,
  "PATCH /api/settings/:key": SESSION,
  "GET /api/users/options": SESSION,
  "GET /api/iam/namespaces": SESSION,
  "GET /api/iam/users": SESSION,
  "POST /api/iam/users": SESSION,
  "POST /api/iam/users/:id/resend": SESSION,
  "PATCH /api/iam/users/:id": SESSION,
  "DELETE /api/iam/users/:id": SESSION,
  "POST /api/iam/users/:id/password": SESSION,
  "GET /api/iam/users/:id/permissions": SESSION,
  "PUT /api/iam/users/:id/permissions": SESSION,
  // Definições de campos personalizados: usadas por Contatos, CRM e Projetos;
  // criar/excluir exige superadmin na própria rota.
  "GET /api/custom-fields": SESSION,
  "POST /api/custom-fields": SESSION,
  "DELETE /api/custom-fields/:fieldId": SESSION,
  // Valores de campos por entidade: a rota confere a permissão da entidade.
  "GET /api/entities/:entity/:entityId/custom-fields": SESSION,
  "PUT /api/entities/:entity/:entityId/custom-fields/:fieldId": SESSION,
  "DELETE /api/entities/:entity/:entityId/custom-fields/:fieldId": SESSION,
  // Projetos: cada rota confere namespace, participação e visibilidade.
  "GET /api/projetos/dashboard": SESSION,
  "GET /api/projetos/users": SESSION,
  "GET /api/projetos": SESSION,
  "POST /api/projetos": SESSION,
  "GET /api/projetos/:id": SESSION,
  "PATCH /api/projetos/:id": SESSION,
  "POST /api/projetos/:id/archive": SESSION,
  "POST /api/projetos/:id/unarchive": SESSION,
  "GET /api/projetos/:id/report": SESSION,
  "POST /api/projetos/:id/resources": SESSION,
  "DELETE /api/projetos/:id/resources/:resourceId": SESSION,
  "GET /api/projetos/:id/members": SESSION,
  "POST /api/projetos/:id/members": SESSION,
  "DELETE /api/projetos/:id/members/:userId": SESSION,
  "POST /api/projetos/:id/comments": SESSION,
  "GET /api/projetos/:id/tasks": SESSION,
  "POST /api/projetos/:id/tasks": SESSION,
  "GET /api/projetos/tasks/:taskId": SESSION,
  "PATCH /api/projetos/tasks/:taskId": SESSION,
  "DELETE /api/projetos/tasks/:taskId": SESSION,
  "PATCH /api/projetos/tasks/:taskId/move": SESSION,
  "PUT /api/projetos/tasks/:taskId/assignee": SESSION,
  "POST /api/projetos/tasks/:taskId/comments": SESSION,
  "PATCH /api/projetos/task-comments/:commentId": SESSION,
  "POST /api/projetos/tasks/:taskId/attachments": SESSION,
  "GET /api/projetos/attachments/:id": SESSION,
  "DELETE /api/projetos/attachments/:id": SESSION,
  // Segmentos: a avaliação é usada pelas campanhas.
  "POST /api/segments": perm("core:segmentos:criar"),
  "POST /api/segments/evaluate": perm("core:segmentos:visualizar", "crm:campanhas:criar", "crm:campanhas:disparar"),

  // --- Contatos (Base Central) ---
  "GET /api/contacts": perm(...CONTACT_VIEW),
  "GET /api/contacts/cnpj/:cnpj": perm(...CONTACT_FORM),
  "GET /api/contacts/cep/:cep": perm(...CONTACT_FORM),
  "GET /api/contacts/company-roles": perm(...CONTACT_VIEW),
  "GET /api/contacts/categories": perm(...CONTACT_VIEW, "crm:campanhas:visualizar", "core:contatos:importar"),
  "POST /api/contacts/categories": perm("core:contatos:editar"),
  "POST /api/contacts/:id/labels": perm("core:contatos:editar"),
  "DELETE /api/contacts/:id/labels/:categoryId": perm("core:contatos:editar"),
  "POST /api/contacts": perm("core:contatos:criar", "crm:oportunidades:criar", "crm:contas:criar"),
  "GET /api/contacts/:id": perm(...CONTACT_VIEW),
  "PATCH /api/contacts/:id": perm("core:contatos:editar"),
  "DELETE /api/contacts/:id": perm("core:contatos:excluir"),
  "GET /api/contacts/:id/people": perm(...CONTACT_VIEW),
  "POST /api/contacts/:id/people": perm("core:contatos:editar"),
  "PATCH /api/contacts/:id/people/:personId": perm("core:contatos:editar"),
  "DELETE /api/contacts/:id/people/:personId": perm("core:contatos:editar"),
  "GET /api/contacts/:id/custom-fields": perm(...CONTACT_VIEW),
  "PUT /api/contacts/:id/custom-fields/:fieldId": perm("core:contatos:editar"),
  "DELETE /api/contacts/:id/custom-fields/:fieldId": perm("core:contatos:editar"),

  // --- CRM: configurações e apoio ---
  "GET /api/crm/lists/:type": perm(...CRM_ANY_VIEW),
  "POST /api/crm/lists/:type": perm("crm:config:listas"),
  "DELETE /api/crm/lists/:type/:id": perm("crm:config:listas"),
  "GET /api/crm/sla/:columnId": perm(...CRM_ANY_VIEW),
  "PUT /api/crm/sla/:columnId": perm("crm:config:sla"),
  "GET /api/crm/stages": perm(...CRM_ANY_VIEW),
  "PATCH /api/crm/stages/:id": perm("crm:config:listas"),

  // --- CRM: leads (1.0) ---
  "GET /api/crm/leads": perm("crm:leads:visualizar"),
  "POST /api/crm/leads": perm("crm:leads:criar"),
  "GET /api/crm/leads/:id": perm("crm:leads:visualizar"),
  "GET /api/crm/leads/:id/timeline": perm("crm:leads:visualizar"),
  "PATCH /api/crm/leads/:id/move": perm("crm:pipeline:mover"),
  "PATCH /api/crm/leads/:id/finalize": perm("crm:pipeline:finalizar"),

  // --- CRM: conversas (a rota confere a participação nas conversas diretas) ---
  "GET /api/crm/conversations": perm("crm:conversas:visualizar"),
  "POST /api/crm/conversations/:conversationId/read": perm("crm:conversas:visualizar"),
  "GET /api/crm/messages/:conversationId": perm("crm:conversas:visualizar"),
  "POST /api/crm/messages": perm("crm:conversas:enviar_mensagem"),

  // --- CRM: campanhas ---
  "GET /api/crm/campaigns": perm("crm:campanhas:visualizar"),
  "POST /api/crm/campaigns": perm("crm:campanhas:criar"),
  "PATCH /api/crm/campaigns/:id": perm("crm:campanhas:editar"),
  "POST /api/crm/campaigns/:id/dispatch": perm("crm:campanhas:disparar"),

  // --- CRM: relatórios ---
  "GET /api/crm/reports/closings": perm("crm:relatorios:fechamentos"),
  "GET /api/crm/reports/loss-reasons": perm("crm:relatorios:motivos_perda"),
  "GET /api/crm/reports/performance": perm("crm:relatorios:performance"),
  "GET /api/crm/reports/sla": perm("crm:relatorios:sla"),

  // --- CRM: atividades ---
  "GET /api/crm/activities/mine": perm("crm:atividades:visualizar"),
  "GET /api/crm/opportunities/:id/activities": perm("crm:atividades:visualizar", "crm:oportunidades:visualizar"),
  "POST /api/crm/activities": perm("crm:atividades:gerenciar"),
  "POST /api/crm/activities/:id/complete": perm("crm:atividades:gerenciar"),

  // --- CRM: empresas e oportunidades (Receita Previsível) ---
  "GET /api/crm/accounts": perm("crm:contas:visualizar", "crm:oportunidades:visualizar"),
  "GET /api/crm/accounts/:id": perm("crm:contas:visualizar", "crm:oportunidades:visualizar"),
  "POST /api/crm/accounts": perm("crm:contas:criar"),
  "POST /api/crm/accounts/:id/contacts": perm("crm:contas:editar"),
  "GET /api/crm/opportunities": perm("crm:oportunidades:visualizar"),
  "GET /api/crm/opportunities/:id": perm("crm:oportunidades:visualizar"),
  "POST /api/crm/opportunities": perm("crm:oportunidades:criar"),
  "PATCH /api/crm/opportunities/:id/stage": perm("crm:oportunidades:mover"),
  "PATCH /api/crm/opportunities/:id/finalize": perm("crm:oportunidades:finalizar"),
  "GET /api/crm/forecast": perm("crm:forecast:visualizar"),
};

/** Rotas liberadas para quem ainda está com a senha temporária. */
const PASSWORD_CHANGE_ALLOWED = new Set(["POST /api/auth/set-password", "GET /api/auth/me", "POST /api/auth/logout"]);

/**
 * Parâmetros de URL que são sempre UUID. Os demais (`:type`, `:entity`,
 * `:columnId`, `:conversationId`, `:cnpj`, `:cep`, `:file`, `:key`) são texto.
 */
const UUID_PARAMS = new Set([
  "id", "taskId", "commentId", "userId", "resourceId", "personId", "fieldId", "categoryId", "entityId",
]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Rotas cujo `:id` NÃO é UUID (etapas do funil usam chave em texto, ex.: "novo"). */
const NON_UUID_ID_ROUTES = new Set(["PATCH /api/crm/stages/:id"]);

/** Chave de política de uma rota (`HEAD` usa a do `GET`). */
export function policyKey(method: string, url: string): string {
  return `${method === "HEAD" ? "GET" : method} ${url}`;
}

/**
 * Lista as rotas registradas sem classificação (para o teste e o log de partida).
 *
 * @param routes - Pares `"MÉTODO url"` registrados.
 * @returns As que não estão em {@link ROUTE_POLICIES}.
 */
export function unclassifiedRoutes(routes: readonly string[]): string[] {
  return routes.filter((r) => {
    const [method, url] = r.split(" ", 2) as [string, string];
    return method !== "OPTIONS" && ROUTE_POLICIES[policyKey(method, url)] === undefined;
  });
}

/** Dados do principal já resolvido pelo hook de autenticação. */
export interface ResolvedPrincipal {
  userId: string | null;
  apiKeyId: string | null;
  role: string | null;
  passwordSet: boolean;
}

/**
 * Aplica a política à requisição. Lança `DomainError` (convertido em 400/401/403
 * pelo tratador de erros) quando o acesso não é permitido.
 *
 * @param pool - Pool de conexões (para checar namespaces).
 * @param request - Requisição Fastify.
 * @param principal - Principal resolvido.
 */
export async function enforcePolicy(pool: Pool, request: FastifyRequest, principal: ResolvedPrincipal): Promise<void> {
  const url = request.routeOptions.url;
  if (!url) return; // rota inexistente: o Fastify responde 404

  const key = policyKey(request.method, url);

  // Identificadores UUID malformados: 400 em vez de erro de banco (500).
  const params = (request.params ?? {}) as Record<string, unknown>;
  for (const [name, value] of Object.entries(params)) {
    if (name === "id" && NON_UUID_ID_ROUTES.has(key)) continue;
    if (UUID_PARAMS.has(name) && (typeof value !== "string" || !UUID_RE.test(value))) {
      throw new DomainError(ErrorCode.VALIDATION_INVALID_ID, "Identificador inválido.", { param: name });
    }
  }

  const policy = ROUTE_POLICIES[key];
  if (!policy) {
    request.log.error({ route: key }, "Rota sem política de acesso: recusada por padrão.");
    throw new DomainError(ErrorCode.RBAC_ACCESS_DENIED, "Acesso negado.", {});
  }
  if (policy.kind === "public") return;
  if (policy.kind === "apiKey") {
    if (!principal.apiKeyId) {
      throw new DomainError(ErrorCode.AUTH_UNAUTHORIZED, "Requisição não autenticada.", {});
    }
    return;
  }

  if (!principal.userId) {
    throw new DomainError(ErrorCode.AUTH_UNAUTHORIZED, "Requisição não autenticada.", {});
  }
  if (!principal.passwordSet && !PASSWORD_CHANGE_ALLOWED.has(key)) {
    throw new DomainError(
      ErrorCode.AUTH_PASSWORD_CHANGE_REQUIRED,
      "Defina sua senha antes de continuar.",
      {},
    );
  }
  if (policy.kind === "session" || principal.role === "superadmin") return;

  const { rows } = await pool.query<{ ok: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM core.user_permissions WHERE user_id = $1 AND namespace = ANY($2::text[])
     ) AS ok`,
    [principal.userId, policy.anyOf],
  );
  if (!rows[0]?.ok) {
    throw new DomainError(ErrorCode.RBAC_ACCESS_DENIED, "Acesso negado.", { required_namespace: policy.anyOf.join(" | ") });
  }
}
