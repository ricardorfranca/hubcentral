-- Reverte a concessão de `projetos:tarefa:excluir` aos usuários não-superadmin.
-- Remove apenas esse namespace, para não afetar o restante do baseline.
DELETE FROM core.user_permissions
WHERE namespace = 'projetos:tarefa:excluir'
  AND user_id IN (SELECT id FROM core.users WHERE role <> 'superadmin');
