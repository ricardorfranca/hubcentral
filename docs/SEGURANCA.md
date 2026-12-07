# Segurança do HUB Central

Revisão de segurança de 2026-12-07 (versão 0.15.3). Este documento registra as regras que o código passou a seguir e o que ainda falta fazer na infraestrutura.

## Regras para quem cria rotas novas

1. **Toda rota precisa estar em `src/http/access-policy.ts`.** A tabela `ROUTE_POLICIES` classifica cada rota (`"MÉTODO /url/:param"`) como:
   - `public`: sem login. Use só para login, logotipo e health.
   - `apiKey`: integração externa por chave de API. A rota confere os namespaces da chave.
   - `session`: exige login. A própria rota faz as checagens finas (namespace, participação no projeto, papel).
   - `perm(...)`: exige login e **ao menos um** dos namespaces listados. O superadmin passa sempre.

   Uma rota fora da tabela é **recusada com 403** e aparece no log de partida. O teste `tests/http/access-policy.test.ts` falha se houver rota sem classificação, ou classificação de rota que não existe mais.
2. **Parâmetros de URL com UUID** (`:id`, `:taskId`, `:commentId`, `:userId` etc.) são validados na política: id malformado responde 400, sem chegar ao banco. Se uma rota nova usar `:id` que não é UUID (como as etapas do funil), inclua-a em `NON_UUID_ID_ROUTES`.
3. **Registro de outro usuário.** Antes de devolver ou alterar um registro, confira se o usuário pode vê-lo, além do namespace. Exemplos:
   - Projetos: `assertProjectAccess` (participação) e `assertTaskVisible` (tarefa restrita).
   - Conversas: `canAccessConversation` (DM só dos dois participantes).
4. **Segredos em configurações.** Chaves terminadas em `.password`, `.api_key`, `.secret` ou `.token` voltam mascaradas da API e não vão em claro para a auditoria. Siga esse padrão ao criar uma chave secreta.
5. **Migrations.** Os arquivos `*.down.sql` são **rollback manual** e não são executados pelo `migrate:up` (ver abaixo).

## O que foi corrigido na 0.15.3

| Problema | Correção |
|----------|----------|
| ~55 rotas de CRM e Contatos respondiam sem login: era possível ler leads e contatos, excluir contato e disparar campanha | Política central default-deny (`access-policy.ts`), com os namespaces de cada tela |
| Senha temporária fixa e pública (`invite123`) | Senha aleatória de 12 caracteres por convite/reenvio, mostrada uma vez ao administrador e enviada por e-mail |
| Login sem limite de tentativas | 5 falhas por e-mail ou 20 por IP em 15 min → 429 |
| Senha mínima de 6 caracteres | Mínimo de 8 (backend e tela de definir senha) |
| Usuário desabilitado mantinha a sessão por até 12 h | A sessão exige usuário ativo, e desabilitar encerra as sessões na hora |
| Com a senha temporária dava para usar todo o sistema | Só é possível definir a senha até trocar a temporária |
| Trocar a senha não exigia a senha atual nem derrubava outras sessões | Exige a senha atual (quem já tem senha definitiva) e encerra as outras sessões. Redefinição pelo admin e reenvio de convite também encerram |
| Tarefa restrita acessível por id (detalhe, comentários, anexos) | `assertTaskVisible` em todas as rotas por tarefa, comentário e anexo |
| Campos personalizados de tarefa e oportunidade usavam a permissão de Contatos | Permissão do módulo dono (Projetos ou CRM) e participação no projeto |
| DM de outros usuários legível pelo id da conversa | Só os dois participantes leem ou escrevem |
| Senhas e chaves de integração em claro em `GET /api/settings` e na auditoria | Máscara na API e na auditoria; salvar sem alterar mantém o valor |
| Logo em SVG podia executar script ao ser aberto direto | O SVG é servido com CSP `sandbox` |
| Logger desligado; erros 500 sem registro | Log estruturado (nível `warn`, `LOG_LEVEL` no `.env`), com redação do `Authorization` |
| Id malformado e JSON inválido davam 500 | 400 |
| Node escutando em `0.0.0.0:3000` (acesso direto, sem nginx) | Escuta em `127.0.0.1` (`HOST` no `.env` muda) |
| Sem cabeçalhos de segurança; versão do nginx exposta | `nosniff`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy` e `server_tokens off` |
| Backup ficava em `/tmp` com o banco inteiro; senha do banco visível em `ps` | Temporário apagado após o download; senha via `PGPASSWORD` |
| Arquivos `.down.sql` rodavam como migrations de subida (todos os 45 já rodaram, sempre antes do `.up`) | Ignorados pelo `migrate:up`, pelo instalador e pelos testes |
| Testes do backend fora do CI | CI roda `npm test` (Testcontainers) em toda branch |
| Dependências com vulnerabilidades conhecidas | `npm audit fix` (sem quebra) no backend e no frontend |

## Rollback de uma migration

O node-pg-migrate não usa os `*.down.sql`. Para desfazer uma migration manualmente:

```bash
cd /opt/hubcentral && set -a && . ./.env && set +a
psql "$DATABASE_URL" -f migrations/<timestamp>_<nome>.down.sql
psql "$DATABASE_URL" -c "DELETE FROM pgmigrations WHERE name = '<timestamp>_<nome>.up'"
```

Faça um `pg_dump` antes.

## Pendências de infraestrutura (fora do código)

Estas não se resolvem no repositório e ficam para uma etapa própria:

1. **HTTPS** (Let's Encrypt via certbot). Hoje o login e o token trafegam em texto puro. É a pendência mais importante. Depois dela, ligar `Strict-Transport-Security` no nginx.
2. **Firewall** liberando só 22, 80 e 443. Com o Node em `127.0.0.1` a porta 3000 já não fica exposta, mas o firewall protege contra serviços futuros.
3. **SSH**: desligar login por senha (`PasswordAuthentication no`) e login de root por senha; considerar fail2ban. O servidor recebe milhares de tentativas por dia.
4. **Segredos em repouso**: as senhas de SMTP/SMS/WhatsApp ficam em claro na tabela `core.settings`. Podem ser cifradas com uma chave no `.env`.
5. **Sessão em cookie `httpOnly`** em vez de `localStorage`, para que um XSS não consiga ler o token. Exige mudar o frontend e acrescentar proteção CSRF.
6. **Content-Security-Policy estrita** para o portal. Exige revisar os estilos inline do MUI.
7. **Limite de tentativas persistente** (hoje fica em memória e zera quando o serviço reinicia) e alerta de falhas de login.
