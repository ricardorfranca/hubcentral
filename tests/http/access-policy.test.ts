import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { buildApp } from "../../src/http/app.js";
import { unclassifiedRoutes, ROUTE_POLICIES } from "../../src/http/access-policy.js";

/**
 * @file access-policy.test.ts
 *
 * Política de acesso central (default-deny). Não precisa de banco: sem token o
 * principal é resolvido sem consultar o Postgres.
 *
 * - Toda rota registrada precisa estar classificada (rota nova sem
 *   classificação faz este teste falhar e é recusada em produção).
 * - Rotas de CRM e Contatos exigem login (antes respondiam a anônimos).
 * - Identificadores malformados geram 400, não 500.
 */

let app: FastifyInstance;

beforeAll(async () => {
  // Pool falso: as requisições sem token não chegam a consultar o banco.
  app = buildApp({} as Pool);
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

describe("política de acesso", () => {
  it("toda rota registrada está classificada", () => {
    expect(unclassifiedRoutes(app.routeKeys)).toEqual([]);
  });

  it("não há classificação sobrando para rota que não existe mais", () => {
    const registered = new Set(app.routeKeys.map((r) => r.replace(/^HEAD /, "GET ")));
    const stale = Object.keys(ROUTE_POLICIES).filter((k) => !registered.has(k));
    expect(stale).toEqual([]);
  });

  it.each([
    ["GET", "/api/crm/leads"],
    ["GET", "/api/crm/opportunities"],
    ["GET", "/api/crm/forecast"],
    ["GET", "/api/contacts"],
    ["DELETE", "/api/contacts/00000000-0000-0000-0000-000000000000"],
    ["POST", "/api/crm/campaigns/00000000-0000-0000-0000-000000000000/dispatch"],
    ["GET", "/api/crm/messages/group"],
    ["POST", "/api/segments/evaluate"],
    ["GET", "/api/projetos"],
  ])("%s %s sem login responde 401", async (method, url) => {
    const res = await app.inject({ method: method as "GET", url, payload: method === "GET" || method === "DELETE" ? undefined : {} });
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe("AUTH_UNAUTHORIZED");
  });

  it("rotas públicas continuam abertas", async () => {
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("id malformado responde 400, não 500", async () => {
    const res = await app.inject({ method: "GET", url: "/api/contacts/nao-e-uuid" });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe("VALIDATION_INVALID_ID");
  });

  it("JSON malformado responde 400, não 500", async () => {
    const res = await app.inject({
      method: "POST", url: "/api/auth/login", headers: { "content-type": "application/json" }, payload: "{ruim",
    });
    expect(res.statusCode).toBe(400);
  });
});
