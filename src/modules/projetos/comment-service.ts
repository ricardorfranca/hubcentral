/**
 * @file comment-service.ts
 * @module modules/projetos
 *
 * Comentários no nível de tarefa e de projeto. Cada criação audita e publica um
 * evento (que o notifier converte em notificações para os envolvidos).
 */

import type { PoolClient } from "pg";
import { DomainError, ErrorCode } from "../../core/errors.js";
import { log as auditLog } from "../../core/audit/audit-logger.js";
import { publish, buildEnvelope } from "../../core/events/event-bus.js";
import { getTask } from "./task-service.js";

/** Comentário como persistido (tarefa ou projeto). */
export interface Comment {
  id: string;
  author_user_id: string;
  body: string;
  minutes?: number;
  created_at: Date;
}

/**
 * Adiciona um comentário a uma tarefa. Audita e publica
 * `projetos.comentario.criado`.
 *
 * @param client - Cliente PostgreSQL.
 * @param taskId - `id` da tarefa.
 * @param authorUserId - Autor do comentário.
 * @param body - Texto do comentário.
 * @returns O comentário criado.
 * @throws {DomainError} `PROJ_TASK_NOT_FOUND` se a tarefa não existe.
 */
export async function addTaskComment(
  client: PoolClient,
  taskId: string,
  authorUserId: string,
  body: string,
  minutes = 0,
): Promise<Comment> {
  const task = await getTask(client, taskId);
  if (!task) {
    throw new DomainError(ErrorCode.PROJ_TASK_NOT_FOUND, "Tarefa não encontrada.", { task_id: taskId });
  }
  const { rows } = await client.query<Comment>(
    `INSERT INTO mod_projetos.task_comments (task_id, author_user_id, body, minutes)
     VALUES ($1, $2, $3, $4)
     RETURNING id, author_user_id, body, minutes, created_at`,
    [taskId, authorUserId, body, Math.max(0, Math.trunc(minutes))],
  );
  const comment = rows[0] as Comment;
  await auditLog(client, {
    userId: authorUserId,
    module: "projetos",
    action: "PROJ_COMENTARIO_TAREFA_CRIADO",
    payloadAfter: { task_id: taskId, comment_id: comment.id },
  });
  await publish(
    client,
    buildEnvelope("projetos.comentario.criado", "mod_projetos", {
      task_id: taskId,
      project_id: task.project_id,
      comment_id: comment.id,
      actor_user_id: authorUserId,
    }),
  );
  return comment;
}

/**
 * Adiciona um comentário no nível do projeto. Audita e publica
 * `projetos.projeto.comentario.criado`.
 *
 * @param client - Cliente PostgreSQL.
 * @param projectId - `id` do projeto.
 * @param authorUserId - Autor do comentário.
 * @param body - Texto do comentário.
 * @returns O comentário criado.
 */
export async function addProjectComment(
  client: PoolClient,
  projectId: string,
  authorUserId: string,
  body: string,
): Promise<Comment> {
  const { rows } = await client.query<Comment>(
    `INSERT INTO mod_projetos.project_comments (project_id, author_user_id, body)
     VALUES ($1, $2, $3)
     RETURNING id, author_user_id, body, created_at`,
    [projectId, authorUserId, body],
  );
  const comment = rows[0] as Comment;
  await auditLog(client, {
    userId: authorUserId,
    module: "projetos",
    action: "PROJ_COMENTARIO_PROJETO_CRIADO",
    payloadAfter: { project_id: projectId, comment_id: comment.id },
  });
  await publish(
    client,
    buildEnvelope("projetos.projeto.comentado", "mod_projetos", {
      project_id: projectId,
      comment_id: comment.id,
      actor_user_id: authorUserId,
    }),
  );
  return comment;
}

/** Comentário de tarefa com a tarefa e o projeto a que pertence. */
export interface TaskCommentRef extends Comment {
  task_id: string;
  project_id: string;
}

/**
 * Busca um comentário de tarefa, com o projeto da tarefa (para checar acesso).
 *
 * @param client - Cliente PostgreSQL.
 * @param commentId - `id` do comentário.
 * @returns O comentário, ou `null` se não existe.
 */
export async function getTaskComment(client: PoolClient, commentId: string): Promise<TaskCommentRef | null> {
  const { rows } = await client.query<TaskCommentRef>(
    `SELECT c.id, c.task_id, t.project_id, c.author_user_id, c.body, c.minutes, c.created_at
     FROM mod_projetos.task_comments c
     JOIN mod_projetos.tasks t ON t.id = c.task_id
     WHERE c.id = $1`,
    [commentId],
  );
  return rows[0] ?? null;
}

/**
 * Edita o texto e/ou o tempo apontado de um comentário de tarefa. Qualquer
 * participante do projeto pode editar (a checagem de acesso fica na rota).
 * O tempo novo entra no total da tarefa e do projeto, que são somados dos
 * comentários. Audita com os valores antigo e novo.
 *
 * @param client - Cliente PostgreSQL.
 * @param commentId - `id` do comentário.
 * @param patch - `body` (texto, não vazio) e/ou `minutes` (inteiro >= 0).
 * @param actorUserId - Autor da edição.
 * @returns O comentário atualizado, ou `null` se não existe.
 * @throws {DomainError} `PROJ_COMMENT_INVALID` se o texto ficar vazio ou o tempo for inválido.
 */
export async function updateTaskComment(
  client: PoolClient,
  commentId: string,
  patch: { body?: string; minutes?: number },
  actorUserId: string | null,
): Promise<Comment | null> {
  const current = await getTaskComment(client, commentId);
  if (!current) return null;

  let body: string | undefined;
  if (patch.body !== undefined) {
    body = typeof patch.body === "string" ? patch.body.trim() : "";
    if (!body) {
      throw new DomainError(ErrorCode.PROJ_COMMENT_INVALID, "O texto do comentário não pode ficar vazio.", {});
    }
  }
  if (patch.minutes !== undefined && (!Number.isInteger(patch.minutes) || patch.minutes < 0)) {
    throw new DomainError(ErrorCode.PROJ_COMMENT_INVALID, "O tempo deve ser um número inteiro de minutos, maior ou igual a zero.", {});
  }

  const { rows } = await client.query<Comment>(
    `UPDATE mod_projetos.task_comments SET
       body = COALESCE($2, body),
       minutes = COALESCE($3, minutes)
     WHERE id = $1
     RETURNING id, author_user_id, body, minutes, created_at`,
    [commentId, body ?? null, patch.minutes ?? null],
  );
  const updated = rows[0] as Comment;
  await auditLog(client, {
    userId: actorUserId,
    module: "projetos",
    action: "PROJ_COMENTARIO_TAREFA_EDITADO",
    payloadBefore: { body: current.body, minutes: current.minutes ?? 0 },
    payloadAfter: {
      task_id: current.task_id, comment_id: commentId, body: updated.body, minutes: updated.minutes ?? 0,
    },
  });
  return updated;
}

/**
 * Lista os comentários de uma tarefa em ordem cronológica.
 *
 * @param client - Cliente PostgreSQL.
 * @param taskId - `id` da tarefa.
 * @returns Os comentários da tarefa (com nome do autor).
 */
export async function listTaskComments(
  client: PoolClient,
  taskId: string,
): Promise<(Comment & { author_name: string | null })[]> {
  const { rows } = await client.query<Comment & { author_name: string | null }>(
    `SELECT c.id, c.author_user_id, u.full_name AS author_name, c.body, c.minutes, c.created_at
     FROM mod_projetos.task_comments c
     JOIN core.users u ON u.id = c.author_user_id
     WHERE c.task_id = $1
     ORDER BY c.created_at`,
    [taskId],
  );
  return rows;
}
