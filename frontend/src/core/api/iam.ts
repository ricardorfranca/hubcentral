/**
 * @file iam.ts
 * @module core/api
 *
 * Funções tipadas dos endpoints de administração de usuários (IAM).
 */

import { request } from "./client.js";
import type { UserRole } from "./types.js";

/** Usuário na administração. */
export interface AdminUser {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  status: "active" | "disabled" | "deleted";
  password_set: boolean;
  /** Ramal do usuário no PABX (discagem via curl). */
  extension: string | null;
}

/** Lista o catálogo de namespaces RBAC disponíveis. */
export function listNamespaces(): Promise<string[]> {
  return request<{ namespaces: string[] }>("/api/iam/namespaces").then((r) => r.namespaces);
}

/** Lista os usuários. */
export function listUsers(): Promise<AdminUser[]> {
  return request<AdminUser[]>("/api/iam/users");
}

/** Usuário reduzido, para preencher seletores de responsável. */
export interface UserOption {
  id: string;
  full_name: string;
  email: string;
}

/**
 * Lista os usuários ativos reduzidos a id/nome/e-mail. Não exige a permissão de
 * administração de usuários — serve para seletores como o gerente de contas de
 * uma empresa.
 */
export function listUserOptions(): Promise<UserOption[]> {
  return request<UserOption[]>("/api/users/options");
}

/**
 * Convida um novo usuário. A resposta traz a senha temporária gerada (só nesta
 * resposta), para o administrador repassar se o e-mail não chegar.
 */
export function inviteUser(email: string, fullName: string, role: UserRole): Promise<AdminUser & { temp_password: string }> {
  return request<AdminUser & { temp_password: string }>("/api/iam/users", { method: "POST", body: { email, full_name: fullName, role } });
}

/** Reenvia o convite de um usuário, com nova senha temporária. */
export function resendInvite(id: string): Promise<{ temp_password: string }> {
  return request<{ temp_password: string }>(`/api/iam/users/${id}/resend`, { method: "POST" });
}

/** Altera papel, status, ramal, nome e/ou e-mail de um usuário. */
export function updateUser(
  id: string,
  patch: { role?: UserRole; status?: "active" | "disabled"; extension?: string | null; full_name?: string; email?: string },
): Promise<AdminUser> {
  return request<AdminUser>(`/api/iam/users/${id}`, { method: "PATCH", body: patch });
}

/**
 * Exclui (lápide) um usuário, reatribuindo o trabalho ativo ao destino. A ação
 * é irreversível: o usuário some das listas e deixa de existir operacionalmente,
 * mas o histórico e os logs de ação são preservados.
 */
export function deleteUser(id: string, reassignToUserId: string): Promise<void> {
  return request<void>(`/api/iam/users/${id}`, {
    method: "DELETE",
    body: { reassign_to_user_id: reassignToUserId },
  });
}

/** Lê as permissões de um usuário. */
export function getUserPermissions(id: string): Promise<string[]> {
  return request<{ permissions: string[] }>(`/api/iam/users/${id}/permissions`).then((r) => r.permissions);
}

/** Substitui o conjunto de permissões de um usuário. */
export function setUserPermissions(id: string, permissions: string[]): Promise<void> {
  return request<void>(`/api/iam/users/${id}/permissions`, { method: "PUT", body: { permissions } });
}

/** Define/atribui a senha de um usuário (admin). */
export function setUserPassword(id: string, password: string): Promise<void> {
  return request<void>(`/api/iam/users/${id}/password`, { method: "POST", body: { password } });
}
