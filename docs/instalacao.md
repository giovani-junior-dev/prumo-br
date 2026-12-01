# Guia de instalação do Prummo

Este guia cobre a instalação do Prummo em produção ou uso local, com **Docker (PostgreSQL)** ou **npm (SQLite ou PostgreSQL)**, o primeiro acesso e a operação do dia a dia.

## Requisitos

- **Com Docker:** Docker e Docker Compose v2 (o Docker precisa de ~4 GB de memória para construir a imagem).
- **Com npm:** Node.js 20 ou mais novo e npm. Para PostgreSQL sem Docker, um servidor PostgreSQL 14+ acessível pela rede.

## Instalar com Docker (PostgreSQL)

1. Copie o arquivo de exemplo de variáveis de ambiente para Docker:

   ```bash
   cp docker/exemplo.env .env
   ```

2. Edite o `.env` e preencha:
   - `POSTGRES_PASSWORD`: senha forte para o banco PostgreSQL.
   - `AUTH_SECRET`: segredo aleatório com 32 caracteres ou mais (`npx auth secret` ou `openssl rand -base64 32`).
   - `APP_URL`: endereço onde o sistema será acessado (ex.: `http://localhost:3000` localmente ou `https://financeiro.suaempresa.com.br` em produção).

3. Suba os serviços em segundo plano:

   ```bash
   docker compose up -d
   ```

4. Veja o código de instalação nos logs da aplicação:

   ```bash
   docker compose logs app
   ```

   Procure o bloco `====== Prummo: primeiro acesso ======` e anote o código no formato `XXXX-XXXX-XXXX`.

5. Abra `http://localhost:3000/instalar` (ou o endereço configurado em `APP_URL`) no navegador e conclua o primeiro acesso.

## Instalar com npm (SQLite ou PostgreSQL)

1. Instale as dependências e crie o `.env`:

   ```bash
   npm install
   cp .env.example .env
   ```

2. Edite o `.env`:
   - `DATABASE_URL`: mantenha `"file:./dev.db"` para SQLite local, ou informe uma URL PostgreSQL (`postgresql://usuario:senha@localhost:5432/prumo`). O provider do Prisma é ajustado automaticamente pela URL.
   - `AUTH_SECRET`: gere com `npx auth secret` ou `openssl rand -base64 32`.
   - `APP_URL`: configure com o endereço público em produção (em ambiente local, o padrão é `http://localhost:3000`).

3. Compile o sistema e prepare o banco (cria as tabelas e os dados-base, sem empresa nem usuário):

   ```bash
   npm run build
   ```

4. Inicie o servidor:

   ```bash
   npm start
   ```

   O código de instalação aparecerá no terminal dentro do bloco `====== Prummo: primeiro acesso ======`.

5. Abra `http://localhost:3000/instalar` no navegador e conclua o primeiro acesso.

> **Janela de desktop (opcional):** `npm run desktop` abre o Prummo numa janela Electron local e dispensa o código de instalação no `/instalar` (`PRUMO_DESKTOP=1`).

## Primeiro acesso

Enquanto não houver nenhum usuário cadastrado, qualquer acesso a `/` ou `/login` redireciona para `/instalar`.

Na tela **Primeiro acesso**, preencha em uma única página:
1. **Código de instalação** (exibido nos logs do servidor; se precisar gerar um novo, rode `npm run instalacao:codigo` — ou `docker compose exec app npm run instalacao:codigo` no Docker).
2. **Sua empresa** (nome fantasia, razão social, CNPJ, endereço, fuso horário e início do ano fiscal).
3. **Administrador** (nome, e-mail e senha).

Ao clicar em **Concluir instalação**, a empresa e o primeiro administrador são criados, você já entra autenticado e é levado a `/configuracoes?primeiro-acesso=1` com os **Próximos passos** (contas bancárias, usuários e permissões, e-mail, modelo de fatura e saldos de abertura). Depois disso, `/instalar` passa a redirecionar para `/login`.

## Criar usuários

Depois de concluir o primeiro acesso, o administrador cadastra os demais usuários diretamente pela interface em **Configurações → Usuários e permissões**, escolhendo o papel adequado (`ADMIN`, `FINANCEIRO` ou `LEITURA`).

## Demonstração

Por padrão, o Prummo nasce vazio, sem empresa fictícia nem usuários pré-criados. Se quiser carregar a empresa fictícia **Aurora** para testar ou demonstrar o sistema:

- **Com npm** (banco vazio):

  ```bash
  npm run demo
  ```

- **Com Docker** (banco vazio):

  ```bash
  docker compose --profile demo run --rm demo
  ```

Se o banco já tiver dados, o comando recusa para evitar perda acidental. Para apagar tudo e recarregar a demonstração:

```bash
npm run demo -- --forcar
```

O `npm run demo` pode rodar com o servidor parado ou no ar; depois de carregar a demonstração, reinicie o servidor para que ele reflita o novo estado.

Na demonstração, o login exibe o quadro **Acesso de demonstração** com as seguintes credenciais:

| Papel | E-mail | Senha |
|---|---|---|
| Administrador | `admin@aurora.example` | `admin123` |
| Financeiro | `financeiro@aurora.example` | `financeiro123` |
| Somente leitura | `leitura@aurora.example` | `leitura123` |

## Atualizar versão

1. Faça um backup do banco e dos anexos (veja a seção seguinte).
2. Baixe a nova versão:

   ```bash
   git pull
   ```

3. Reconstrua e reinicie:
   - **Com Docker:**

     ```bash
     docker compose up -d --build
     ```

   - **Com npm:**

     ```bash
     npm ci
     npm run build
     npm start
     ```

## Backup

Pare ou evite escrita pesada durante a cópia e salve tanto o banco quanto a pasta de anexos (`STORAGE_DIR`, padrão `storage/anexos` no npm e volume `prumo-anexos` no Docker).

- **PostgreSQL (Docker):**

  ```bash
  docker compose exec db pg_dump -U prumo prumo > backup-prumo.sql
  ```

- **PostgreSQL (local/externo):**

  ```bash
  pg_dump "$DATABASE_URL" > backup-prumo.sql
  ```

- **SQLite (npm):** pare o servidor (`npm start`) e copie o arquivo do banco (por padrão `prisma/dev.db`, além dos arquivos `-wal`/`-shm` se existirem) e a pasta `storage/anexos`.

## Perdi o acesso de admin

Se nenhum administrador conseguir entrar no sistema, crie um novo administrador ou redefina a senha de um usuário existente pela linha de comando:

- **Com npm:**

  ```bash
  npm run usuario:criar -- "Maria Silva" maria@empresa.com.br SenhaForte123 ADMIN
  ```

- **Com Docker:**

  ```bash
  docker compose exec app npm run usuario:criar -- "Maria Silva" maria@empresa.com.br SenhaForte123 ADMIN
  ```
