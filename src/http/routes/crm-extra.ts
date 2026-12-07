/**
 * @file crm-extra.ts
 * @module http/routes
 *
 * Rotas HTTP dos recursos adicionais do CRM: listas configuráveis, SLA,
 * timeline, mensageria, campanhas e relatórios.
 */

import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { withTransaction } from "../../core/db/pool.js";
import { addListItem, listItems, deactivateListItem, type ListType } from "../../modules/crm/list-service.js";
import { setSlaConfig, getSlaConfig, type SlaUnit } from "../../modules/crm/sla-service.js";
import { getTimeline } from "../../modules/crm/timeline-service.js";
import { sendMessage, listMessages, listConversations, markRead, canAccessConversation } from "../../modules/crm/message-service.js";
import { DomainError, ErrorCode } from "../../core/errors.js";

/** Recusa o acesso a uma conversa da qual o usuário não participa (DM de terceiros). */
function assertConversationAccess(conversationId: unknown, userId: string | null): void {
  if (!userId || typeof conversationId !== "string" || !canAccessConversation(conversationId, userId)) {
    throw new DomainError(ErrorCode.RBAC_ACCESS_DENIED, "Acesso negado à conversa.", {});
  }
}
import {
  createActivity, completeActivity, listMyActivities, listByOpportunity, type ActivityType,
} from "../../modules/crm/activity-service.js";
import { createCampaign, updateCampaign, dispatchCampaign, resolveAudience, listCampaigns, type CampaignChannel } from "../../modules/crm/campaign-service.js";
import { closingsReport, lossReasonsReport, performanceReport, slaReport } from "../../modules/crm/report-service.js";

/**
 * Registra as rotas adicionais do CRM.
 *
 * @param app - Instância Fastify.
 * @param pool - Pool de conexões.
 */
export function registerCrmExtraRoutes(app: FastifyInstance, pool: Pool): void {
  // Listas configuráveis.
  app.get<{ Params: { type: ListType } }>("/api/crm/lists/:type", async (request, reply) => {
    const items = await withTransaction(pool, (c) => listItems(c, request.params.type));
    return reply.send(items);
  });
  app.post<{ Params: { type: ListType }; Body: { value: string } }>(
    "/api/crm/lists/:type",
    async (request, reply) => {
      const item = await withTransaction(pool, (c) => addListItem(c, request.params.type, request.body.value));
      return reply.status(201).send(item);
    },
  );
  app.delete<{ Params: { type: ListType; id: string } }>(
    "/api/crm/lists/:type/:id",
    async (request, reply) => {
      const removed = await withTransaction(pool, (c) => deactivateListItem(c, request.params.id));
      if (!removed) {
        return reply.status(404).send({ code: "CRM_LIST_ITEM_NOT_FOUND", message: "Item não encontrado.", details: {} });
      }
      return reply.status(204).send();
    },
  );

  // SLA por etapa.
  app.get<{ Params: { columnId: string } }>("/api/crm/sla/:columnId", async (request, reply) => {
    const cfg = await withTransaction(pool, (c) => getSlaConfig(c, request.params.columnId));
    if (!cfg) return reply.status(404).send({ code: "SLA_NOT_FOUND", message: "Sem SLA para a etapa.", details: {} });
    return reply.send(cfg);
  });
  app.put<{ Params: { columnId: string }; Body: { value: number; unit: SlaUnit } }>(
    "/api/crm/sla/:columnId",
    async (request, reply) => {
      await withTransaction(pool, (c) =>
        setSlaConfig(c, request.params.columnId, request.body.value, request.body.unit, request.userId),
      );
      return reply.status(204).send();
    },
  );

  // Timeline de um lead.
  app.get<{ Params: { id: string } }>("/api/crm/leads/:id/timeline", async (request, reply) => {
    const entries = await withTransaction(pool, (c) => getTimeline(c, request.params.id));
    return reply.send(entries);
  });
}

/**
 * Registra as rotas de mensageria, campanhas e relatórios do CRM.
 *
 * @param app - Instância Fastify.
 * @param pool - Pool de conexões.
 */
export function registerCrmMessagingRoutes(app: FastifyInstance, pool: Pool): void {
  // Mensageria: lista de conversas do usuário (equipe + DMs) com não lidas.
  app.get("/api/crm/conversations", async (request, reply) => {
    if (!request.userId) {
      return reply.status(401).send({ code: "AUTH_UNAUTHORIZED", message: "Requisição não autenticada.", details: {} });
    }
    const convs = await withTransaction(pool, (c) => listConversations(c, request.userId!));
    return reply.send(convs);
  });

  // Mensageria: marcar conversa como lida.
  app.post<{ Params: { conversationId: string } }>(
    "/api/crm/conversations/:conversationId/read",
    async (request, reply) => {
      if (!request.userId) {
        return reply.status(401).send({ code: "AUTH_UNAUTHORIZED", message: "Requisição não autenticada.", details: {} });
      }
      assertConversationAccess(request.params.conversationId, request.userId);
      await withTransaction(pool, (c) => markRead(c, request.userId!, request.params.conversationId));
      return reply.status(204).send();
    },
  );

  // Mensageria: listar e enviar.
  app.get<{ Params: { conversationId: string } }>(
    "/api/crm/messages/:conversationId",
    async (request, reply) => {
      assertConversationAccess(request.params.conversationId, request.userId);
      const msgs = await withTransaction(pool, (c) => listMessages(c, request.params.conversationId));
      return reply.send(msgs);
    },
  );
  app.post<{ Body: { conversation_id: string; text: string; lead_id?: string } }>(
    "/api/crm/messages",
    async (request, reply) => {
      assertConversationAccess(request.body?.conversation_id, request.userId);
      const msg = await withTransaction(pool, (c) =>
        sendMessage(c, {
          fromUserId: request.userId,
          conversationId: request.body.conversation_id,
          text: request.body.text,
          leadId: request.body.lead_id ?? null,
        }),
      );
      return reply.status(201).send(msg);
    },
  );

  // Campanhas: listar.
  app.get("/api/crm/campaigns", async (_request, reply) => {
    const campaigns = await withTransaction(pool, (c) => listCampaigns(c));
    return reply.send(campaigns);
  });

  // Campanhas: criar e disparar.
  app.post<{
    Body: {
      name: string; tags: string[]; channels: CampaignChannel[]; subject?: string;
      body_type?: "text" | "html"; body_text?: string; body_html?: string;
      auto_dispatch?: boolean; scheduled_at?: string | null; batch_size?: number; per_hour?: number | null;
    };
  }>("/api/crm/campaigns", async (request, reply) => {
    const b = request.body;
    const input: Parameters<typeof createCampaign>[1] = { name: b.name, tags: b.tags, channels: b.channels };
    if (b.subject !== undefined) input.subject = b.subject;
    if (b.body_text !== undefined) input.bodyText = b.body_text;
    if (b.body_html !== undefined) input.bodyHtml = b.body_html;
    if (b.body_type !== undefined) input.bodyType = b.body_type;
    if (b.auto_dispatch !== undefined) input.autoDispatch = b.auto_dispatch;
    if (b.scheduled_at !== undefined) input.scheduledAt = b.scheduled_at;
    if (b.batch_size !== undefined) input.batchSize = b.batch_size;
    if (b.per_hour !== undefined) input.perHour = b.per_hour;
    const campaign = await withTransaction(pool, (c) => createCampaign(c, input, request.userId));
    return reply.status(201).send(campaign);
  });

  // Campanhas: editar (nome, etiquetas, canais, status, assunto, corpos).
  app.patch<{
    Params: { id: string };
    Body: {
      name?: string; tags?: string[]; channels?: CampaignChannel[]; status?: "draft" | "active" | "paused";
      subject?: string; body_type?: "text" | "html"; body_text?: string; body_html?: string;
      auto_dispatch?: boolean; scheduled_at?: string | null; batch_size?: number; per_hour?: number | null;
    };
  }>("/api/crm/campaigns/:id", async (request, reply) => {
    const b = request.body;
    const patch: Parameters<typeof updateCampaign>[2] = {};
    if (b.name !== undefined) patch.name = b.name;
    if (b.tags !== undefined) patch.tags = b.tags;
    if (b.channels !== undefined) patch.channels = b.channels;
    if (b.status !== undefined) patch.status = b.status;
    if (b.subject !== undefined) patch.subject = b.subject;
    if (b.body_type !== undefined) patch.bodyType = b.body_type;
    if (b.body_text !== undefined) patch.bodyText = b.body_text;
    if (b.body_html !== undefined) patch.bodyHtml = b.body_html;
    if (b.auto_dispatch !== undefined) patch.autoDispatch = b.auto_dispatch;
    if (b.scheduled_at !== undefined) patch.scheduledAt = b.scheduled_at;
    if (b.batch_size !== undefined) patch.batchSize = b.batch_size;
    if (b.per_hour !== undefined) patch.perHour = b.per_hour;
    const campaign = await withTransaction(pool, (c) => updateCampaign(c, request.params.id, patch, request.userId));
    if (!campaign) return reply.status(404).send({ code: "CRM_CAMPAIGN_NOT_FOUND", message: "Campanha não encontrada.", details: {} });
    return reply.send(campaign);
  });

  app.post<{ Params: { id: string }; Body: { channel: CampaignChannel; category_ids: string[] } }>(
    "/api/crm/campaigns/:id/dispatch",
    async (request, reply) => {
      const result = await withTransaction(pool, async (c) => {
        const audience = await resolveAudience(c, request.body.category_ids);
        return dispatchCampaign(c, request.params.id, request.body.channel, audience, request.userId);
      });
      return reply.send(result);
    },
  );

  // Relatórios.
  app.get("/api/crm/reports/closings", async (_request, reply) => {
    const now = new Date();
    const from = new Date(now.getFullYear(), now.getMonth(), 1);
    const to = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const report = await withTransaction(pool, (c) => closingsReport(c, from, to));
    return reply.send(report);
  });
  app.get("/api/crm/reports/loss-reasons", async (_request, reply) => {
    return reply.send(await withTransaction(pool, (c) => lossReasonsReport(c)));
  });
  app.get("/api/crm/reports/performance", async (_request, reply) => {
    return reply.send(await withTransaction(pool, (c) => performanceReport(c)));
  });
  app.get("/api/crm/reports/sla", async (_request, reply) => {
    return reply.send(await withTransaction(pool, (c) => slaReport(c)));
  });

  // --- Atividades ---
  app.get("/api/crm/activities/mine", async (request, reply) => {
    if (!request.userId) {
      return reply.status(401).send({ code: "AUTH_UNAUTHORIZED", message: "Requisição não autenticada.", details: {} });
    }
    return reply.send(await withTransaction(pool, (c) => listMyActivities(c, request.userId!)));
  });

  app.get<{ Params: { id: string } }>("/api/crm/opportunities/:id/activities", async (request, reply) => {
    return reply.send(await withTransaction(pool, (c) => listByOpportunity(c, request.params.id)));
  });

  app.post<{
    Body: { type: ActivityType; subject: string; notes?: string; opportunity_id?: string; account_id?: string; person_contact_id?: string; due_at?: string };
  }>("/api/crm/activities", async (request, reply) => {
    const b = request.body;
    const act = await withTransaction(pool, (c) =>
      createActivity(c, {
        type: b.type, subject: b.subject, notes: b.notes,
        opportunityId: b.opportunity_id, accountId: b.account_id, personContactId: b.person_contact_id,
        dueAt: b.due_at,
      }, request.userId),
    );
    return reply.status(201).send(act);
  });

  app.post<{ Params: { id: string } }>("/api/crm/activities/:id/complete", async (request, reply) => {
    const act = await withTransaction(pool, (c) => completeActivity(c, request.params.id));
    if (!act) return reply.status(404).send({ code: "CRM_ACTIVITY_NOT_FOUND", message: "Atividade não encontrada.", details: {} });
    return reply.send(act);
  });
}
