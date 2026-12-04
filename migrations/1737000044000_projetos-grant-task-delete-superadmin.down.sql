-- Reverte a concessão de `projetos:tarefa:excluir` aos superadministradores.
-- Remove apenas esse namespace, para não afetar as demais permissões.
DELETE FROM core.user_permissions
WHERE namespace = 'projetos:tarefa:excluir'
  AND user_id IN (SELECT id FROM core.users WHERE role = 'superadmin');
