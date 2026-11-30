# Política de Segurança

## Como reportar uma vulnerabilidade

**Não abra uma issue pública** para falhas de segurança.

Reporte vulnerabilidades em privado usando o recurso **GitHub Security Advisories** do repositório (aba **Security → Advisories → Report a vulnerability**).

Inclua no relato:

- Descrição da vulnerabilidade e impacto potencial.
- Passos para reproduzir ou prova de conceito.
- Versão ou commit afetado, se souber.

## O que está no escopo

- Autenticação, controle de acesso e papéis (`ADMIN`, `FINANCEIRO`, `LEITURA`).
- Injeção (SQL via Prisma/queries raw, XSS, CSRF em Server Actions ou route handlers).
- Exposição indevida de dados financeiros, anexos (`STORAGE_DIR`), tokens de API ou webhooks.
- Validação de assinatura XML (NF-e), parsing de CNAB 240, OFX/CSV e upload de arquivos.
- Limites de taxa (rate limiting) no login e na redefinição de senha.

## Boas práticas obrigatórias em produção

- **Nunca use o `AUTH_SECRET` do `.env.example` em produção.** Gere um segredo exclusivo de pelo menos 32 bytes com `npx auth secret` ou `openssl rand -base64 32`. O servidor recusa subir em produção com o valor de exemplo ou com segredo curto.
- Configure `APP_URL` explicitamente com a URL pública HTTPS da aplicação.
- Se houver proxy reverso na frente da aplicação (nginx, Cloudflare, balanceador), configure `PROXY_CONFIAVEIS` corretamente para que os limites por IP funcionem.
- Mantenha `WEBHOOK_PERMITIR_PRIVADO` desligado (não definido) em produção.
