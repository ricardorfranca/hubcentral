import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { deleteTask, downloadAttachment, updateProject } from "./projetos.js";
import { useSessionStore } from "../auth/session-store.js";

/**
 * @file projetos.test.ts
 *
 * Testes do cliente de Projetos: o download de anexo precisa enviar o header
 * Authorization Bearer (a rota exige token; uma navegação por href sem token
 * falharia com 401); a edição de projeto (`updateProject`) precisa enviar o
 * PATCH com título e tempo estimado; e a exclusão de tarefa (`deleteTask`)
 * precisa enviar o DELETE com token e aceitar a resposta 204.
 */

describe("downloadAttachment", () => {
  beforeEach(() => {
    useSessionStore.getState().clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("envia o header Authorization Bearer ao baixar o anexo", async () => {
    useSessionStore.getState().setSession("tok-123", { id: "u1", email: "a@b.com", role: "operator", password_set: true }, []);

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(new Blob(["conteudo"]), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    // Object URL e âncora: stubar para não depender do jsdom.
    vi.stubGlobal("URL", { ...URL, createObjectURL: vi.fn(() => "blob:fake"), revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    await downloadAttachment({ id: "att-1", original_name: "arquivo.png", mime_type: "image/png" });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/projetos/attachments/att-1");
    expect((init.headers as Record<string, string>)["Authorization"]).toBe("Bearer tok-123");
  });
});

describe("updateProject", () => {
  beforeEach(() => {
    useSessionStore.getState().clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("faz PATCH do título e do tempo estimado com Authorization Bearer", async () => {
    useSessionStore.getState().setSession("tok-123", { id: "u1", email: "a@b.com", role: "operator", password_set: true }, []);

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: "p1", name: "Novo", estimated_minutes: 1200 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await updateProject("p1", { name: "Novo", estimated_minutes: 1200 });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/projetos/p1");
    expect(init.method).toBe("PATCH");
    expect((init.headers as Record<string, string>)["Authorization"]).toBe("Bearer tok-123");
    expect(JSON.parse(init.body as string)).toEqual({ name: "Novo", estimated_minutes: 1200 });
  });
});

describe("deleteTask", () => {
  beforeEach(() => {
    useSessionStore.getState().clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("faz DELETE da tarefa com Authorization Bearer e aceita 204", async () => {
    useSessionStore.getState().setSession("tok-123", { id: "u1", email: "a@b.com", role: "operator", password_set: true }, []);

    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(deleteTask("t1")).resolves.toBeUndefined();

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/projetos/tasks/t1");
    expect(init.method).toBe("DELETE");
    expect((init.headers as Record<string, string>)["Authorization"]).toBe("Bearer tok-123");
  });
});
