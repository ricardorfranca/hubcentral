import { describe, it, expect, afterAll, beforeAll } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { getTestPool, closeTestPool } from "../helpers/db.js";
import { buildApp } from "../../src/http/app.js";
import { setPassword, inviteUser } from "../../src/core/iam/identity-service.js";
import { grantNamespace } from "../../src/core/iam/rbac.js";
import { PROJETOS_NAMESPACES } from "../../src/core/iam/namespaces.js";

/**
 * @file projetos-api.test.ts
 *
 * Testes de rota do Módulo de Projetos: RBAC (nega sem namespace), regra de
 * participação (nega projeto alheio), fluxo de tarefas e anexos (upload/download/
 * validação).
 */

let app: FastifyInstance;
let uploadsDir: string;

async function withClient<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await getTestPool().connect();
  try {
    return await fn(c);
  } finally {
    c.release();
  }
}

/** Cria usuário com senha e (opcionalmente) todos os namespaces de projetos. */
async function makeUser(withProjNs: boolean): Promise<{ id: string; token: string }> {
  const email = `pj-${Math.random().toString(36).slice(2)}@x.com`;
  const { rows } = await getTestPool().query<{ id: string }>(
    `INSERT INTO core.users (email, full_name, password_set) VALUES ($1, 'U', true) RETURNING id`,
    [email],
  );
  const id = rows[0]!.id;
  await withClient((c) => setPassword(c, id, "senha123"));
  if (withProjNs) {
    await withClient(async (c) => {
      for (const ns of PROJETOS_NAMESPACES) await grantNamespace(c, id, ns);
    });
  }
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password: "senha123" } });
  return { id, token: res.json().token };
}

/**
 * Cria um usuário pelo caminho REAL de provisionamento (`inviteUser`), de modo
 * que ele receba o baseline de participante de projetos sem nenhum grant manual
 * — exercitando o cenário do membro comum (não-superadmin) que o usuário relatou.
 */
async function makeInvitedUser(): Promise<{ id: string; token: string }> {
  const email = `pj-inv-${Math.random().toString(36).slice(2)}@x.com`;
  const user = await withClient((c) => inviteUser(c, { email, full_name: "Membro", role: "operator" }));
  await withClient((c) => setPassword(c, user.id, "senha123"));
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password: "senha123" } });
  return { id: user.id, token: res.json().token };
}

function auth(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

beforeAll(async () => {
  // Uploads em diretório temporário isolado.
  uploadsDir = await fs.mkdtemp(path.join(os.tmpdir(), "hub-uploads-"));
  process.env.UPLOADS_DIR = uploadsDir;
  app = buildApp(getTestPool());
  await app.ready();
});

afterAll(async () => {
  await app.close();
  await fs.rm(uploadsDir, { recursive: true, force: true });
  await closeTestPool();
});

describe("Projetos — RBAC e acesso", () => {
  it("nega criação de projeto sem o namespace (403)", async () => {
    const plain = await makeUser(false);
    const res = await app.inject({ method: "POST", url: "/api/projetos", headers: auth(plain.token), payload: { name: "X" } });
    expect(res.statusCode).toBe(403);
  });

  it("dono cria e vê o projeto; não-participante recebe 403 no detalhe", async () => {
    const owner = await makeUser(true);
    const outro = await makeUser(true);

    const created = await app.inject({ method: "POST", url: "/api/projetos", headers: auth(owner.token), payload: { name: "Privado", detail: "rico" } });
    expect(created.statusCode).toBe(201);
    const projectId = created.json().id;

    // Dono acessa.
    const ownerGet = await app.inject({ method: "GET", url: `/api/projetos/${projectId}`, headers: auth(owner.token) });
    expect(ownerGet.statusCode).toBe(200);
    expect(ownerGet.json().detail).toBe("rico");

    // Não-participante (com namespace) é barrado pela regra de participação.
    const outroGet = await app.inject({ method: "GET", url: `/api/projetos/${projectId}`, headers: auth(outro.token) });
    expect(outroGet.statusCode).toBe(403);
    expect(outroGet.json().code).toBe("PROJ_ACCESS_DENIED");

    // Listagem do não-participante não inclui o projeto.
    const outroList = await app.inject({ method: "GET", url: "/api/projetos", headers: auth(outro.token) });
    expect((outroList.json() as { id: string }[]).some((p) => p.id === projectId)).toBe(false);
  });

  it("edita título, prazo e tempo estimado do projeto via PATCH", async () => {
    const owner = await makeUser(true);

    const created = await app.inject({ method: "POST", url: "/api/projetos", headers: auth(owner.token), payload: { name: "Antigo" } });
    expect(created.statusCode).toBe(201);
    const projectId = created.json().id;

    const patched = await app.inject({
      method: "PATCH",
      url: `/api/projetos/${projectId}`,
      headers: auth(owner.token),
      payload: { name: "Novo título", due_date: "2030-12-31", estimated_minutes: 1200 },
    });
    expect(patched.statusCode).toBe(200);
    const body = patched.json() as { name: string; due_date: string | null; estimated_minutes: number | null };
    expect(body.name).toBe("Novo título");
    expect(body.due_date).toBe("2030-12-31");
    expect(body.estimated_minutes).toBe(1200);
  });

  it("membro comum (não-superadmin) edita título e tempo estimado do projeto", async () => {
    // Dono cria o projeto e adiciona um membro provisionado via inviteUser
    // (que recebe o baseline de participante, sem grant manual).
    const owner = await makeUser(true);
    const membro = await makeInvitedUser();

    const created = await app.inject({ method: "POST", url: "/api/projetos", headers: auth(owner.token), payload: { name: "Antigo" } });
    expect(created.statusCode).toBe(201);
    const projectId = created.json().id;

    const addMember = await app.inject({ method: "POST", url: `/api/projetos/${projectId}/members`, headers: auth(owner.token), payload: { user_id: membro.id } });
    expect(addMember.statusCode).toBe(204);

    // O membro edita título e estimated_minutes — deve ser autorizado (200).
    const patched = await app.inject({
      method: "PATCH",
      url: `/api/projetos/${projectId}`,
      headers: auth(membro.token),
      payload: { name: "Novo título", estimated_minutes: 1200 },
    });
    expect(patched.statusCode).toBe(200);
    const body = patched.json() as { name: string; estimated_minutes: number | null };
    expect(body.name).toBe("Novo título");
    expect(body.estimated_minutes).toBe(1200);
  });

  it("não-participante (com o baseline) NÃO consegue editar projeto alheio (403)", async () => {
    // Ambos têm o baseline de participante; o segundo NÃO é membro do projeto.
    const owner = await makeUser(true);
    const estranho = await makeInvitedUser();

    const created = await app.inject({ method: "POST", url: "/api/projetos", headers: auth(owner.token), payload: { name: "Privado" } });
    const projectId = created.json().id;

    // Ter o namespace de edição não basta: assertProjectAccess barra o estranho.
    const patched = await app.inject({
      method: "PATCH",
      url: `/api/projetos/${projectId}`,
      headers: auth(estranho.token),
      payload: { name: "Invasão", estimated_minutes: 999 },
    });
    expect(patched.statusCode).toBe(403);
    expect(patched.json().code).toBe("PROJ_ACCESS_DENIED");
  });
});

describe("Projetos — tarefas, membros e anexos", () => {
  it("fluxo completo: membro, tarefa, mover, comentar e anexo (upload/download/validação)", async () => {
    const owner = await makeUser(true);
    const membro = await makeUser(true);

    const created = await app.inject({ method: "POST", url: "/api/projetos", headers: auth(owner.token), payload: { name: "P" } });
    const projectId = created.json().id;

    // Adiciona membro.
    const addMember = await app.inject({ method: "POST", url: `/api/projetos/${projectId}/members`, headers: auth(owner.token), payload: { user_id: membro.id } });
    expect(addMember.statusCode).toBe(204);

    // Membro cria tarefa.
    const task = await app.inject({ method: "POST", url: `/api/projetos/${projectId}/tasks`, headers: auth(membro.token), payload: { title: "Fazer" } });
    expect(task.statusCode).toBe(201);
    const taskId = task.json().id;

    // Move para em_execucao.
    const moved = await app.inject({ method: "PATCH", url: `/api/projetos/tasks/${taskId}/move`, headers: auth(membro.token), payload: { status: "em_execucao" } });
    expect(moved.statusCode).toBe(200);
    expect(moved.json().status).toBe("em_execucao");

    // Comenta.
    const comment = await app.inject({ method: "POST", url: `/api/projetos/tasks/${taskId}/comments`, headers: auth(membro.token), payload: { body: "andamento" } });
    expect(comment.statusCode).toBe(201);

    // Upload de anexo válido (txt).
    const conteudo = Buffer.from("conteudo");
    const upload = await uploadFile(taskId, membro.token, "nota.txt", "text/plain", conteudo);
    expect(upload.statusCode).toBe(201);
    const attBody = upload.json() as { id: string; stored_name: string; size_bytes: number | string };
    const attId = attBody.id;

    // size_bytes deve refletir exatamente os bytes enviados (> 0). A coluna é
    // BIGINT, serializada como string pelo driver pg; normalizamos para Number.
    const sizeBytes = Number(attBody.size_bytes);
    expect(sizeBytes).toBe(conteudo.byteLength);
    expect(sizeBytes).toBeGreaterThan(0);

    // O arquivo gravado em disco contém exatamente os bytes enviados.
    const onDisk = await fs.readFile(
      path.join(uploadsDir, "projetos", projectId, taskId, attBody.stored_name),
    );
    expect(onDisk.equals(conteudo)).toBe(true);

    // Download retorna o conteúdo original.
    const download = await app.inject({ method: "GET", url: `/api/projetos/attachments/${attId}`, headers: auth(membro.token) });
    expect(download.statusCode).toBe(200);
    expect(download.body).toBe("conteudo");

    // Anexo com extensão não permitida (exe) é rejeitado.
    const bad = await uploadFile(taskId, membro.token, "malware.exe", "application/octet-stream", Buffer.from("x"));
    expect(bad.statusCode).toBe(400);
    expect(bad.json().code).toBe("PROJ_ATTACHMENT_INVALID");

    // Exclui o anexo válido.
    const del = await app.inject({ method: "DELETE", url: `/api/projetos/attachments/${attId}`, headers: auth(membro.token) });
    expect(del.statusCode).toBe(204);
  });

  it("rejeita upload truncado/que excede o limite com 400 PROJ_ATTACHMENT_INVALID e sem persistir", async () => {
    const owner = await makeUser(true);
    const created = await app.inject({ method: "POST", url: "/api/projetos", headers: auth(owner.token), payload: { name: "Lim" } });
    const projectId = created.json().id;
    const task = await app.inject({ method: "POST", url: `/api/projetos/${projectId}/tasks`, headers: auth(owner.token), payload: { title: "T" } });
    const taskId = task.json().id;

    // Constrói um app com limite de upload minúsculo para forçar o truncamento
    // do @fastify/multipart; o pool é compartilhado, então a tarefa já existe.
    const prevMax = process.env.UPLOADS_MAX_BYTES;
    process.env.UPLOADS_MAX_BYTES = "16";
    const smallApp = buildApp(getTestPool());
    await smallApp.ready();
    try {
      // Payload acima do limite de 16 bytes: o stream é truncado no envio.
      const boundary = "----vitestboundary" + Math.random().toString(36).slice(2);
      const head = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="grande.txt"\r\nContent-Type: text/plain\r\n\r\n`;
      const tail = `\r\n--${boundary}--\r\n`;
      const big = Buffer.alloc(1024, 0x61);
      const payload = Buffer.concat([Buffer.from(head), big, Buffer.from(tail)]);
      const res = await smallApp.inject({
        method: "POST",
        url: `/api/projetos/tasks/${taskId}/attachments`,
        headers: { ...auth(owner.token), "content-type": `multipart/form-data; boundary=${boundary}` },
        payload,
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().code).toBe("PROJ_ATTACHMENT_INVALID");

      // Nenhum metadado foi persistido para a tarefa.
      const list = await app.inject({ method: "GET", url: `/api/projetos/tasks/${taskId}`, headers: auth(owner.token) });
      expect((list.json().attachments as unknown[]).length).toBe(0);
    } finally {
      await smallApp.close();
      if (prevMax === undefined) delete process.env.UPLOADS_MAX_BYTES;
      else process.env.UPLOADS_MAX_BYTES = prevMax;
    }
  });
});

describe("Projetos — exclusão de tarefa", () => {
  it("membro comum exclui tarefa com tempo, comentário e anexo; limpa dependência, arquivos e audita", async () => {
    // Membro provisionado via inviteUser: recebe `projetos:tarefa:excluir` no baseline.
    const owner = await makeUser(true);
    const membro = await makeInvitedUser();

    const created = await app.inject({ method: "POST", url: "/api/projetos", headers: auth(owner.token), payload: { name: "Excluir" } });
    const projectId = created.json().id;
    await app.inject({ method: "POST", url: `/api/projetos/${projectId}/members`, headers: auth(owner.token), payload: { user_id: membro.id } });

    const alvo = await app.inject({ method: "POST", url: `/api/projetos/${projectId}/tasks`, headers: auth(membro.token), payload: { title: "Alvo" } });
    const taskId = alvo.json().id as string;
    const dependente = await app.inject({
      method: "POST", url: `/api/projetos/${projectId}/tasks`, headers: auth(membro.token),
      payload: { title: "Dependente", depends_on_task_id: taskId },
    });
    const dependenteId = dependente.json().id as string;

    // Tempo apontado + anexo na tarefa a excluir.
    const comment = await app.inject({ method: "POST", url: `/api/projetos/tasks/${taskId}/comments`, headers: auth(membro.token), payload: { body: "trabalho", minutes: 90 } });
    expect(comment.statusCode).toBe(201);
    const upload = await uploadFile(taskId, membro.token, "nota.txt", "text/plain", Buffer.from("conteudo"));
    expect(upload.statusCode).toBe(201);
    const attId = upload.json().id as string;
    const taskDir = path.join(uploadsDir, "projetos", projectId, taskId);
    await expect(fs.stat(taskDir)).resolves.toBeTruthy();

    const del = await app.inject({ method: "DELETE", url: `/api/projetos/tasks/${taskId}`, headers: auth(membro.token) });
    expect(del.statusCode).toBe(204);

    // A tarefa e o anexo não existem mais; a pasta de anexos foi removida.
    const get = await app.inject({ method: "GET", url: `/api/projetos/tasks/${taskId}`, headers: auth(membro.token) });
    expect(get.statusCode).toBe(404);
    const download = await app.inject({ method: "GET", url: `/api/projetos/attachments/${attId}`, headers: auth(membro.token) });
    expect(download.statusCode).toBe(404);
    await expect(fs.stat(taskDir)).rejects.toThrow();

    // A tarefa dependente continua, sem dependência.
    const dep = await app.inject({ method: "GET", url: `/api/projetos/tasks/${dependenteId}`, headers: auth(membro.token) });
    expect(dep.statusCode).toBe(200);
    expect(dep.json().depends_on_task_id).toBeNull();

    // Auditoria registra o que foi perdido.
    const { rows } = await getTestPool().query<{ user_id: string; payload_before: { title: string; minutes: number; comments: number; attachments: number } }>(
      `SELECT user_id, payload_before FROM core.system_logs
       WHERE action = 'PROJ_TAREFA_EXCLUIDA' AND payload_before->>'task_id' = $1`,
      [taskId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.user_id).toBe(membro.id);
    expect(rows[0]!.payload_before).toMatchObject({ title: "Alvo", minutes: 90, comments: 1, attachments: 1 });

    // Excluir de novo: 404.
    const again = await app.inject({ method: "DELETE", url: `/api/projetos/tasks/${taskId}`, headers: auth(membro.token) });
    expect(again.statusCode).toBe(404);
  });

  it("nega exclusão a não-participante (403) e a quem não tem o namespace (403)", async () => {
    const owner = await makeUser(true);
    const estranho = await makeInvitedUser();
    const semPermissao = await makeUser(false);

    const created = await app.inject({ method: "POST", url: "/api/projetos", headers: auth(owner.token), payload: { name: "Alheio" } });
    const projectId = created.json().id;
    const task = await app.inject({ method: "POST", url: `/api/projetos/${projectId}/tasks`, headers: auth(owner.token), payload: { title: "T" } });
    const taskId = task.json().id;

    const porEstranho = await app.inject({ method: "DELETE", url: `/api/projetos/tasks/${taskId}`, headers: auth(estranho.token) });
    expect(porEstranho.statusCode).toBe(403);
    expect(porEstranho.json().code).toBe("PROJ_ACCESS_DENIED");

    const semNs = await app.inject({ method: "DELETE", url: `/api/projetos/tasks/${taskId}`, headers: auth(semPermissao.token) });
    expect(semNs.statusCode).toBe(403);

    // A tarefa continua lá.
    const get = await app.inject({ method: "GET", url: `/api/projetos/tasks/${taskId}`, headers: auth(owner.token) });
    expect(get.statusCode).toBe(200);
  });

  it("bloqueia exclusão em projeto arquivado (409 PROJ_ARCHIVED)", async () => {
    const owner = await makeUser(true);
    const created = await app.inject({ method: "POST", url: "/api/projetos", headers: auth(owner.token), payload: { name: "Arq" } });
    const projectId = created.json().id;
    const task = await app.inject({ method: "POST", url: `/api/projetos/${projectId}/tasks`, headers: auth(owner.token), payload: { title: "T" } });
    const taskId = task.json().id;
    const archived = await app.inject({ method: "POST", url: `/api/projetos/${projectId}/archive`, headers: auth(owner.token) });
    expect(archived.statusCode).toBe(200);

    const del = await app.inject({ method: "DELETE", url: `/api/projetos/tasks/${taskId}`, headers: auth(owner.token) });
    expect(del.statusCode).toBe(409);
    expect(del.json().code).toBe("PROJ_ARCHIVED");
  });
});

describe("Projetos — edição do título da tarefa e do apontamento", () => {
  it("membro comum renomeia a tarefa; título vazio é rejeitado (400)", async () => {
    const owner = await makeUser(true);
    const membro = await makeInvitedUser();
    const created = await app.inject({ method: "POST", url: "/api/projetos", headers: auth(owner.token), payload: { name: "Renomear" } });
    const projectId = created.json().id;
    await app.inject({ method: "POST", url: `/api/projetos/${projectId}/members`, headers: auth(owner.token), payload: { user_id: membro.id } });
    const task = await app.inject({ method: "POST", url: `/api/projetos/${projectId}/tasks`, headers: auth(owner.token), payload: { title: "Antigo" } });
    const taskId = task.json().id as string;

    const ok = await app.inject({ method: "PATCH", url: `/api/projetos/tasks/${taskId}`, headers: auth(membro.token), payload: { title: "  Novo título  " } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().title).toBe("Novo título");

    const vazio = await app.inject({ method: "PATCH", url: `/api/projetos/tasks/${taskId}`, headers: auth(membro.token), payload: { title: "   " } });
    expect(vazio.statusCode).toBe(400);
    expect(vazio.json().code).toBe("PROJ_TASK_INVALID_TITLE");

    const get = await app.inject({ method: "GET", url: `/api/projetos/tasks/${taskId}`, headers: auth(owner.token) });
    expect(get.json().title).toBe("Novo título");
  });

  it("qualquer participante corrige texto e tempo de um apontamento de outro; total e auditoria refletem", async () => {
    const owner = await makeUser(true);
    const membro = await makeInvitedUser();
    const created = await app.inject({ method: "POST", url: "/api/projetos", headers: auth(owner.token), payload: { name: "Apontar" } });
    const projectId = created.json().id;
    await app.inject({ method: "POST", url: `/api/projetos/${projectId}/members`, headers: auth(owner.token), payload: { user_id: membro.id } });
    const task = await app.inject({ method: "POST", url: `/api/projetos/${projectId}/tasks`, headers: auth(owner.token), payload: { title: "T" } });
    const taskId = task.json().id as string;

    // O dono aponta 30 min; o membro corrige para 1h30 e ajusta o texto.
    const comment = await app.inject({ method: "POST", url: `/api/projetos/tasks/${taskId}/comments`, headers: auth(owner.token), payload: { body: "trabalho", minutes: 30 } });
    const commentId = comment.json().id as string;

    const edit = await app.inject({
      method: "PATCH", url: `/api/projetos/task-comments/${commentId}`, headers: auth(membro.token),
      payload: { body: "trabalho corrigido", minutes: 90 },
    });
    expect(edit.statusCode).toBe(200);
    expect(edit.json()).toMatchObject({ body: "trabalho corrigido", minutes: 90 });

    const get = await app.inject({ method: "GET", url: `/api/projetos/tasks/${taskId}`, headers: auth(owner.token) });
    expect(get.json().minutes_total).toBe(90);
    expect(get.json().comments[0]).toMatchObject({ body: "trabalho corrigido", minutes: 90 });

    // Só o tempo: o texto continua.
    const soTempo = await app.inject({ method: "PATCH", url: `/api/projetos/task-comments/${commentId}`, headers: auth(membro.token), payload: { minutes: 0 } });
    expect(soTempo.statusCode).toBe(200);
    expect(soTempo.json()).toMatchObject({ body: "trabalho corrigido", minutes: 0 });

    const { rows } = await getTestPool().query<{ user_id: string; payload_before: { minutes: number }; payload_after: { minutes: number } }>(
      `SELECT user_id, payload_before, payload_after FROM core.system_logs
       WHERE action = 'PROJ_COMENTARIO_TAREFA_EDITADO' AND payload_after->>'comment_id' = $1
       ORDER BY created_at`,
      [commentId],
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]!.user_id).toBe(membro.id);
    expect(rows[0]!.payload_before.minutes).toBe(30);
    expect(rows[0]!.payload_after.minutes).toBe(90);
  });

  it("rejeita tempo inválido e texto vazio (400), nega não-participante (403) e comentário inexistente (404)", async () => {
    const owner = await makeUser(true);
    const estranho = await makeInvitedUser();
    const created = await app.inject({ method: "POST", url: "/api/projetos", headers: auth(owner.token), payload: { name: "Validar" } });
    const projectId = created.json().id;
    const task = await app.inject({ method: "POST", url: `/api/projetos/${projectId}/tasks`, headers: auth(owner.token), payload: { title: "T" } });
    const taskId = task.json().id as string;
    const comment = await app.inject({ method: "POST", url: `/api/projetos/tasks/${taskId}/comments`, headers: auth(owner.token), payload: { body: "x", minutes: 10 } });
    const commentId = comment.json().id as string;
    const url = `/api/projetos/task-comments/${commentId}`;

    for (const payload of [{ minutes: -5 }, { minutes: 1.5 }, { body: "  " }]) {
      const res = await app.inject({ method: "PATCH", url, headers: auth(owner.token), payload });
      expect(res.statusCode).toBe(400);
      expect(res.json().code).toBe("PROJ_COMMENT_INVALID");
    }

    const porEstranho = await app.inject({ method: "PATCH", url, headers: auth(estranho.token), payload: { minutes: 999 } });
    expect(porEstranho.statusCode).toBe(403);

    const inexistente = await app.inject({
      method: "PATCH", url: "/api/projetos/task-comments/00000000-0000-0000-0000-000000000000", headers: auth(owner.token), payload: { minutes: 1 },
    });
    expect(inexistente.statusCode).toBe(404);

    const get = await app.inject({ method: "GET", url: `/api/projetos/tasks/${taskId}`, headers: auth(owner.token) });
    expect(get.json().minutes_total).toBe(10);
  });
});

/** Monta um POST multipart de arquivo para a rota de anexos. */
async function uploadFile(
  taskId: string,
  token: string,
  filename: string,
  contentType: string,
  content: Buffer,
): Promise<Awaited<ReturnType<FastifyInstance["inject"]>>> {
  const boundary = "----vitestboundary" + Math.random().toString(36).slice(2);
  const head = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`;
  const tail = `\r\n--${boundary}--\r\n`;
  const payload = Buffer.concat([Buffer.from(head), content, Buffer.from(tail)]);
  return app.inject({
    method: "POST",
    url: `/api/projetos/tasks/${taskId}/attachments`,
    headers: { ...auth(token), "content-type": `multipart/form-data; boundary=${boundary}` },
    payload,
  });
}
