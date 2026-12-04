-- Projetos — concede `projetos:tarefa:excluir` aos superadministradores.
--
-- A migration 1737000043000 deixou os superadmins de fora supondo que eles já
-- tinham todos os namespaces. No backend isso vale (`authorize` tem bypass por
-- papel), mas o frontend decide o que mostrar pela lista de permissões da
-- sessão, que vem de core.user_permissions (`listUserPermissions`). Os
-- superadmins têm os namespaces gravados explicitamente (create-admin grava
-- ALL_NAMESPACES na criação), e o namespace novo não estava entre eles; por
-- isso o botão "Excluir tarefa" não aparecia para eles.
--
-- Idempotente (ON CONFLICT DO NOTHING). Não toca em lápides (status = 'deleted').
INSERT INTO core.user_permissions (user_id, namespace)
SELECT u.id, 'projetos:tarefa:excluir'
FROM core.users u
WHERE u.role = 'superadmin' AND u.status <> 'deleted'
ON CONFLICT (user_id, namespace) DO NOTHING;
