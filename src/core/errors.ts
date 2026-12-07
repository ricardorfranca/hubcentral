/**
 * @file errors.ts
 * @module core
 *
 * Erros de domínio do núcleo do HUB Central. Todos seguem o formato
 * `{ code, message, details }` exigido pelo design (seção Error Handling),
 * com `message` descritiva conforme os requisitos.
 */

/**
 * Detalhes adicionais e estruturados de um erro de domínio (ex.: o campo
 * ausente, o `contact_id` existente numa duplicidade). As chaves variam por
 * `code`; consulte a tabela de Error Handling do design.
 */
export type DomainErrorDetails = Record<string, unknown>;

/**
 * Erro de domínio do núcleo. Carrega um `code` estável (para o cliente decidir
 * o tratamento), uma `message` legível e `details` estruturados opcionais.
 */
export class DomainError extends Error {
  /** Código estável do erro (ex.: `CONTACT_DUPLICATE_EMAIL`). */
  public readonly code: string;
  /** Detalhes estruturados específicos do código. */
  public readonly details: DomainErrorDetails;

  /**
   * @param code - Código estável do erro.
   * @param message - Mensagem descritiva legível.
   * @param details - Detalhes estruturados opcionais.
   */
  constructor(code: string, message: string, details: DomainErrorDetails = {}) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.details = details;
  }

  /**
   * Serializa o erro no formato de resposta `{ code, message, details }`.
   *
   * @returns Objeto simples pronto para retorno em API.
   */
  toJSON(): { code: string; message: string; details: DomainErrorDetails } {
    return { code: this.code, message: this.message, details: this.details };
  }
}

/**
 * Códigos de erro de domínio usados pelo núcleo. Espelham a tabela de Error
 * Handling do design e são referenciados pelos requisitos indicados.
 */
export const ErrorCode = {
  /** Campo obrigatório de contato ausente (Req 1.6). */
  CONTACT_MISSING_FIELD: "CONTACT_MISSING_FIELD",
  /** E-mail de contato em formato inválido (Req 1.5). */
  CONTACT_INVALID_EMAIL: "CONTACT_INVALID_EMAIL",
  /** CEP da empresa fora do formato de 8 dígitos (Req 1.4). */
  CONTACT_INVALID_ZIP_CODE: "CONTACT_INVALID_ZIP_CODE",
  /** UF da empresa fora do formato de 2 letras (Req 1.4). */
  CONTACT_INVALID_STATE: "CONTACT_INVALID_STATE",
  /** Gerente de contas informado não existe em core.users (Req 1.4). */
  CONTACT_MANAGER_NOT_FOUND: "CONTACT_MANAGER_NOT_FOUND",
  /** Pessoa duplicada por e-mail (Req 5.1, 5.2). */
  CONTACT_DUPLICATE_EMAIL: "CONTACT_DUPLICATE_EMAIL",
  /** Empresa duplicada por documento fiscal (Req 5.3, 5.4). */
  CONTACT_DUPLICATE_DOCUMENT: "CONTACT_DUPLICATE_DOCUMENT",
  /** Lado empresa do vínculo não é um Contato_Empresa (Req 2.4). */
  LINK_INVALID_COMPANY: "LINK_INVALID_COMPANY",
  /** Lado pessoa do vínculo não é um Contato_Pessoa (Req 2.4). */
  LINK_INVALID_PERSON: "LINK_INVALID_PERSON",
  /** Vínculo empresa↔pessoa duplicado (Req 2.5). */
  LINK_DUPLICATE: "LINK_DUPLICATE",
  /** Papel do vínculo fora do tamanho permitido 1..100 (Req 2.3). */
  LINK_INVALID_ROLE: "LINK_INVALID_ROLE",
  /** A empresa já possui um responsável principal (papel `principal` é único). */
  LINK_PRINCIPAL_EXISTS: "LINK_PRINCIPAL_EXISTS",
  /** Categoria customizada com nome já existente (Req 3.5). */
  CATEGORY_DUPLICATE_NAME: "CATEGORY_DUPLICATE_NAME",
  /** Nome de categoria vazio/em branco. */
  CATEGORY_INVALID_NAME: "CATEGORY_INVALID_NAME",
  /** Valor de campo personalizado incompatível com o data_type (Req 4.4). */
  CUSTOM_FIELD_TYPE_MISMATCH: "CUSTOM_FIELD_TYPE_MISMATCH",
  /** Campo personalizado com nome já existente (Req 4.1). */
  CUSTOM_FIELD_DUPLICATE_NAME: "CUSTOM_FIELD_DUPLICATE_NAME",
  /** Nome de campo personalizado vazio/em branco. */
  CUSTOM_FIELD_INVALID_NAME: "CUSTOM_FIELD_INVALID_NAME",
  /** Campo personalizado referenciado não existe. */
  CUSTOM_FIELD_NOT_FOUND: "CUSTOM_FIELD_NOT_FOUND",
  /** Referência a um contato inexistente (Req 7.4). */
  REFERENCE_CONTACT_NOT_FOUND: "REFERENCE_CONTACT_NOT_FOUND",
  /** Exclusão de contato bloqueada por referências ativas (Req 7.5). */
  CONTACT_HAS_REFERENCES: "CONTACT_HAS_REFERENCES",
  /** Contato referenciado na operação não existe. */
  CONTACT_NOT_FOUND: "CONTACT_NOT_FOUND",
  /** Mesclagem inválida (tipos diferentes, mesmo contato, ou já mesclado) (Req 5.5). */
  CONTACT_MERGE_INVALID: "CONTACT_MERGE_INVALID",
  /** Segmento sem nenhum critério (Req 6.5). */
  SEGMENT_EMPTY_CRITERIA: "SEGMENT_EMPTY_CRITERIA",
  /** Manifesto de módulo com campo obrigatório ausente (Req 8.2). */
  MANIFEST_MISSING_FIELD: "MANIFEST_MISSING_FIELD",
  /** module_id já registrado (Req 8.3). */
  MODULE_ALREADY_REGISTERED: "MODULE_ALREADY_REGISTERED",
  /** Schema do módulo fora do padrão mod_[nome] (Req 8.4). */
  MANIFEST_INVALID_SCHEMA: "MANIFEST_INVALID_SCHEMA",
  /** Tabela de núcleo declarada em requires_core_tables ausente (Req 8.6). */
  MANIFEST_MISSING_CORE_TABLE: "MANIFEST_MISSING_CORE_TABLE",
  /** Versão do manifesto não está em SemVer (Req 8.8). */
  MANIFEST_INVALID_VERSION: "MANIFEST_INVALID_VERSION",
  /** Namespace RBAC declarado em formato inválido (Req 10.2). */
  RBAC_INVALID_NAMESPACE: "RBAC_INVALID_NAMESPACE",
  /** Requisição sem autenticação válida do IAM (Req 9.4). */
  AUTH_UNAUTHORIZED: "AUTH_UNAUTHORIZED",
  /** Ação negada por falta do namespace RBAC exigido (Req 10.4, 11.5). */
  RBAC_ACCESS_DENIED: "RBAC_ACCESS_DENIED",
  /** O usuário ainda está com a senha temporária: só pode definir a senha. */
  AUTH_PASSWORD_CHANGE_REQUIRED: "AUTH_PASSWORD_CHANGE_REQUIRED",
  /** Muitas tentativas de login falhas; aguarde antes de tentar de novo. */
  AUTH_TOO_MANY_ATTEMPTS: "AUTH_TOO_MANY_ATTEMPTS",
  /** Senha atual incorreta ao trocar a senha. */
  IAM_WRONG_CURRENT_PASSWORD: "IAM_WRONG_CURRENT_PASSWORD",
  /** Identificador na URL em formato inválido (esperado UUID). */
  VALIDATION_INVALID_ID: "VALIDATION_INVALID_ID",
  /** Credenciais inválidas no login. */
  IAM_INVALID_CREDENTIALS: "IAM_INVALID_CREDENTIALS",
  /** E-mail já cadastrado ao provisionar usuário. */
  IAM_EMAIL_TAKEN: "IAM_EMAIL_TAKEN",
  /** Senha nova fora da política mínima. */
  IAM_WEAK_PASSWORD: "IAM_WEAK_PASSWORD",
  /** Reenvio de convite antes do cooldown de 60 minutos (§5.6). */
  IAM_RESEND_COOLDOWN: "IAM_RESEND_COOLDOWN",
  /** Usuário não encontrado. */
  IAM_USER_NOT_FOUND: "IAM_USER_NOT_FOUND",
  /** Nome (full_name) do usuário vazio/em branco (RF1). */
  IAM_INVALID_NAME: "IAM_INVALID_NAME",
  /** E-mail no domínio reservado `@deleted.local` (espaço de lápides) — RF1. */
  IAM_INVALID_EMAIL: "IAM_INVALID_EMAIL",
  /** Tentativa de o administrador excluir a própria conta (RF2). */
  IAM_CANNOT_DELETE_SELF: "IAM_CANNOT_DELETE_SELF",
  /** Usuário de destino da reatribuição não existe (RF2). */
  IAM_REASSIGN_TARGET_NOT_FOUND: "IAM_REASSIGN_TARGET_NOT_FOUND",
  /** Usuário de destino da reatribuição é o próprio usuário excluído (RF2). */
  IAM_REASSIGN_TARGET_SAME: "IAM_REASSIGN_TARGET_SAME",
  /** Usuário de destino da reatribuição não está ativo (RF2). */
  IAM_REASSIGN_TARGET_INACTIVE: "IAM_REASSIGN_TARGET_INACTIVE",
  /** Exclusão removeria o último superadministrador ativo (RF2). */
  IAM_LAST_SUPERADMIN: "IAM_LAST_SUPERADMIN",
  /** Sessão inválida, expirada ou revogada. */
  IAM_INVALID_SESSION: "IAM_INVALID_SESSION",
  /** Conta desabilitada. */
  IAM_USER_DISABLED: "IAM_USER_DISABLED",
  /** CNPJ inválido ao criar conta (Req CRM 2.0 1.2). */
  CRM_INVALID_CNPJ: "CRM_INVALID_CNPJ",
  /** Oportunidade sem conta associada. */
  CRM_OPP_NO_ACCOUNT: "CRM_OPP_NO_ACCOUNT",
  /** Oportunidade sem contato principal (pessoa responsável na empresa). */
  CRM_OPP_NO_CONTACT: "CRM_OPP_NO_CONTACT",
  /** Finalização de oportunidade sem valores (ganho) ou sem motivo (perdido). */
  CRM_OPP_FINALIZE_INVALID: "CRM_OPP_FINALIZE_INVALID",
  /** Estágio inexistente. */
  CRM_STAGE_NOT_FOUND: "CRM_STAGE_NOT_FOUND",
  /** Oportunidade não encontrada. */
  CRM_OPP_NOT_FOUND: "CRM_OPP_NOT_FOUND",
  /** Conta não encontrada. */
  CRM_ACCOUNT_NOT_FOUND: "CRM_ACCOUNT_NOT_FOUND",
  /** Contato (pessoa) não encontrado ao vincular a uma oportunidade/conta. */
  CRM_CONTACT_NOT_FOUND: "CRM_CONTACT_NOT_FOUND",
  /** Parâmetro de configuração inexistente na Central de Configurações. */
  SETTING_NOT_FOUND: "SETTING_NOT_FOUND",
  /** Notificação não encontrada. */
  NOTIFICATION_NOT_FOUND: "NOTIFICATION_NOT_FOUND",
  /** SMTP não configurado (host/remetente ausentes). */
  SMTP_NOT_CONFIGURED: "SMTP_NOT_CONFIGURED",
  /** Falha ao conectar/enviar via SMTP. */
  SMTP_ERROR: "SMTP_ERROR",
  /** Falha em operação de backup/restore. */
  BACKUP_ERROR: "BACKUP_ERROR",
  /** SMS não configurado (provedor/credenciais ausentes). */
  SMS_NOT_CONFIGURED: "SMS_NOT_CONFIGURED",
  /** Falha ao enviar SMS pelo gateway. */
  SMS_ERROR: "SMS_ERROR",
  /** WhatsApp/Evolution não configurado (URL/instância/API key ausentes). */
  WHATSAPP_NOT_CONFIGURED: "WHATSAPP_NOT_CONFIGURED",
  /** Falha ao enviar mensagem via Evolution API. */
  WHATSAPP_ERROR: "WHATSAPP_ERROR",
  /** Discagem por PABX não configurada (template de curl ausente/desabilitado). */
  TELEPHONY_NOT_CONFIGURED: "TELEPHONY_NOT_CONFIGURED",
  /** Falha ao solicitar a chamada ao PABX remoto. */
  TELEPHONY_ERROR: "TELEPHONY_ERROR",
  /** Acesso negado a um projeto do qual o usuário não participa (Projetos). */
  PROJ_ACCESS_DENIED: "PROJ_ACCESS_DENIED",
  /** Projeto não encontrado. */
  PROJ_NOT_FOUND: "PROJ_NOT_FOUND",
  /** Título (name) do projeto vazio/em branco. */
  PROJ_INVALID_NAME: "PROJ_INVALID_NAME",
  /** Tarefa não encontrada. */
  PROJ_TASK_NOT_FOUND: "PROJ_TASK_NOT_FOUND",
  /** Operação bloqueada porque o projeto está arquivado. */
  PROJ_ARCHIVED: "PROJ_ARCHIVED",
  /** Anexo inválido (tamanho/tipo fora dos limites). */
  PROJ_ATTACHMENT_INVALID: "PROJ_ATTACHMENT_INVALID",
  /** Anexo não encontrado. */
  PROJ_ATTACHMENT_NOT_FOUND: "PROJ_ATTACHMENT_NOT_FOUND",
  /** Prazo de tarefa ultrapassa o prazo do projeto. */
  PROJ_TASK_DUE_AFTER_PROJECT: "PROJ_TASK_DUE_AFTER_PROJECT",
  /** Movimento bloqueado: a dependência ainda não foi finalizada. */
  PROJ_DEPENDENCY_NOT_DONE: "PROJ_DEPENDENCY_NOT_DONE",
  /** Dependência inválida (ciclo ou tarefa de outro projeto). */
  PROJ_DEPENDENCY_INVALID: "PROJ_DEPENDENCY_INVALID",
  /** Projeto não está arquivado (nada a desarquivar). */
  PROJ_NOT_ARCHIVED: "PROJ_NOT_ARCHIVED",
  /** Título da tarefa vazio/em branco. */
  PROJ_TASK_INVALID_TITLE: "PROJ_TASK_INVALID_TITLE",
  /** Comentário/apontamento de tarefa não encontrado. */
  PROJ_COMMENT_NOT_FOUND: "PROJ_COMMENT_NOT_FOUND",
  /** Comentário/apontamento inválido (texto vazio ou tempo negativo/não inteiro). */
  PROJ_COMMENT_INVALID: "PROJ_COMMENT_INVALID",
  /** Nome de chave de API vazio/em branco. */
  API_KEY_INVALID_NAME: "API_KEY_INVALID_NAME",
  /** Chave de API não encontrada. */
  API_KEY_NOT_FOUND: "API_KEY_NOT_FOUND",
  /** Payload de ingestão externa inválido (campo obrigatório ausente/incorreto). */
  API_INGEST_INVALID: "API_INGEST_INVALID",
} as const;

/** União dos valores de {@link ErrorCode}. */
export type ErrorCodeValue = (typeof ErrorCode)[keyof typeof ErrorCode];
