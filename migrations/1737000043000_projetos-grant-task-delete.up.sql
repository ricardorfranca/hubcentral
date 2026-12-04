-- Projetos — concede `projetos:tarefa:excluir` aos usuários já existentes.
--
-- A exclusão de tarefa é liberada a qualquer participante do projeto (dono ou
-- membro), como editar e mover. Por isso o namespace entrou no baseline de
-- participante (PROJETOS_PARTICIPANT_NAMESPACES em src/core/iam/namespaces.ts),
-- que os novos usuários recebem no provisionamento (`inviteUser`). Esta
-- migration faz o mesmo, retroativamente, para os usuários que já existem.
--
-- A participação segue verificada por `assertProjectAccess` em runtime, então o
-- namespace não permite excluir tarefa de projeto alheio.
--
-- Idempotente (ON CONFLICT DO NOTHING). Não toca em superadmins (já têm tudo)
-- nem em lápides (status = 'deleted').
INSERT INTO core.user_permissions (user_id, namespace)
SELECT u.id, 'projetos:tarefa:excluir'
FROM core.users u
WHERE u.role <> 'superadmin' AND u.status <> 'deleted'
ON CONFLICT (user_id, namespace) DO NOTHING;
