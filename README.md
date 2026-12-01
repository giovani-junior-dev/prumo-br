# Prummo

Sistema financeiro e contábil para pequena empresa brasileira: vendas (faturas, orçamentos, notas de crédito, produtos), compras (contas a pagar, pedidos, despesas e reembolsos), contatos, contas bancárias com conciliação e importação de extrato, plano de contas, lançamentos manuais, relatórios (DRE, balanço, balancete, vencidos, razão, fluxo de caixa) e projetos com apontamento de horas.

Interface em português do Brasil, valores em reais (`R$ 1.234,56`) e datas `dd/mm/aaaa`.

Site: <https://prummobr.com.br>

## Principais módulos

A lista detalhada de funcionalidades e decisões de produto está em [docs/funcionalidades.md](docs/funcionalidades.md).

| Módulo | O que tem |
|---|---|
| Fundação | Auditoria (antes e depois), datas de bloqueio, anexos, fila de e-mail, agenda de rotinas, listas com paginação, colunas e visões salvas, importador CSV, categorias de rastreio |
| Configurações | Logo e temas da fatura, moedas com cotação e variação cambial, regime caixa ou competência, fuso, saldos de abertura, exportação contábil, API por token e webhooks assinados, convite e redefinição de senha |
| Contatos | Grupos, listas inteligentes, mescla, dados bancários e chave Pix, links personalizados, importação |
| Vendas | Envio por e-mail com PDF, link público, Pix (BR Code) e boleto registrado (remessa e retorno de cobrança CNAB 240, baixa automática), faturas recorrentes geradas na data, lembretes de cobrança, extrato do cliente, sinal, cópia entre tipos sem cobrar repasse duas vezes, edição de aprovada, importação |
| Produtos e estoque | Categorias, movimentos e ajustes de estoque com lançamento no razão, importação |
| Compras | Regras de aprovação, pagamento em lote com remessa e retorno CNAB 240 (v11.0) e comprovante, conta a partir da NF-e (XML) com assinatura e cadeia ICP-Brasil conferidas e crédito de ICMS, PIS, COFINS e IPI, créditos e adiantamentos, despesas faturáveis, cartão corporativo, data planejada de pagamento |
| Banco e contabilidade | Contas bancárias sem limite de quantidade, regras bancárias, transferência, caixa de documentos (inclusive por e-mail), lançamentos recorrentes e importados, localizar e reclassificar, painel de auditoria e histórico |
| Ativo imobilizado | Tipos, métodos de depreciação, rodadas, baixa e venda com desfazer, importação |
| Projetos | Equipe, estimativas, faturar por tarefas, despesas ou valor fechado, planilha de horas, horas por pessoa, custo por hora, relatórios |
| Relatórios | Mais de 40 relatórios, regime caixa completo (com despesas de funcionários e créditos), comparação de períodos, orçamento × realizado, fluxo de caixa com previsão, indicadores, relatórios personalizados e envio agendado |
| Navegação e início | Menu `+` com pagamento e recebimento avulso e transferência, atalhos `Alt+Shift` (tecla `?` mostra a lista), painel com cartões escolhidos e ordenados por usuário |

## Stack

- Next.js 16 (App Router, `src/proxy.ts` no lugar do middleware, build com Turbopack) + TypeScript estrito
- Tailwind CSS + componentes no padrão shadcn/ui (Radix); gráficos com Recharts
- Prisma ORM — SQLite em desenvolvimento, schema compatível com PostgreSQL. A configuração do Prisma CLI (schema e comando do seed) fica em `prisma.config.ts`, no lugar do antigo bloco `"prisma"` do `package.json`; o arquivo lê o `.env` sem sobrescrever o que já está no ambiente
- Auth.js (credenciais) com papéis `ADMIN`, `FINANCEIRO` e `LEITURA`
- Zod para validação; Server Actions e route handlers
- Vitest para a lógica pura (`npm test`) e para a integração com banco SQLite de teste (`npm run test:int`); smoke com Chrome (`npm run smoke`)

## Instalar e rodar

**Nunca mexeu com servidor?** Siga o guia para iniciantes, com cada comando para copiar e colar: <https://prummobr.com.br/instalacao/>. Prefere que a Script7 instale para você? Peça um orçamento em <https://prummobr.com.br/contratar/>.

O sistema nasce vazio, sem empresa nem usuários pré-cadastrados: no primeiro acesso você cria a sua empresa e o administrador em `/instalar`. Veja o passo a passo completo (requisitos, atualização, backup e recuperação de acesso) em [docs/instalacao.md](docs/instalacao.md).

### Com Docker (PostgreSQL)

Requisitos: Docker e Docker Compose v2 (o Docker precisa de ~4 GB de memória para construir a imagem).

```bash
cp docker/exemplo.env .env  # preencha POSTGRES_PASSWORD, AUTH_SECRET e APP_URL
docker compose up -d
docker compose logs app      # anote o código de instalação (XXXX-XXXX-XXXX)
```

Abra `http://localhost:3000/instalar` (ou o endereço configurado em `APP_URL`) e conclua o primeiro acesso.

#### E-mail no Docker

Todo o `.env` vai para o contêiner (`env_file`): defina `SMTP_URL` para um SMTP direto, ou deixe sem e configure o envio pela tela **Configurações › E-mail** (SMTP, Resend, Brevo ou Mailflare) depois de instalar. O que estiver em `SMTP_URL` no `.env` vale mais que a tela.

#### HTTPS com Caddy

Com um domínio apontando para o servidor (ou `prumo.localhost` nesta máquina), suba com o perfil `https`:

```bash
# no .env: DOMINIO="financeiro.suaempresa.com.br"  e  PRUMO_PUBLICAR=127.0.0.1:3000  e  PROXY_CONFIAVEIS=1
docker compose --profile https up -d
```

O Caddy (serviço no `docker-compose.yml`, arquivo `docker/Caddyfile`) publica 80/443, encaminha para o app e emite o certificado sozinho: Let's Encrypt para domínio público, certificado interno para `*.localhost`. Sem domínio, em rede local: não use o perfil `https`; defina `PRUMO_PUBLICAR=3000` e abra `http://<ip-da-máquina>:3000` dos outros computadores da rede (confirme o endereço em Configurações › Servidor para os links de e-mail saírem certos).

#### Senha perdida no Docker

```bash
docker compose exec app npm run usuario:redefinir -- maria@empresa.com.br
```

O comando imprime um link de uso único (vence como os da tela) para trocar a senha.

#### Reforma tributária (opcional)

O cálculo de CBS, IBS e IS pela calculadora oficial da Receita é opcional: sem ele, o sistema funciona como sempre. Para ligar, suba o perfil `fiscal`, que constrói e sobe as duas calculadoras (regime regular na porta interna 8080 e Simples Nacional na 8082, sem portas publicadas — só o app as alcança):

```bash
docker compose --profile fiscal up -d
```

Depois, em **Configurações › Impostos › Reforma tributária**, ligue o cálculo e use as URLs `http://calc-regular:8080/api` e `http://calc-simples:8082/api` (ou defina `CALCULADORA_URL` / `CALCULADORA_SN_URL` no `.env`; o env vale mais que a tela). O botão **Testar** mostra a versão que a calculadora respondeu. Os créditos das duas calculadoras (MIT, Receita Federal/Serpro) estão no arquivo `NOTICE`.

Para atualizar a versão de uma calculadora, troque o `ARG VERSAO` no `docker/fiscal/regular.Dockerfile` ou `docker/fiscal/simples.Dockerfile` (padrão: tags `1.7.2` e `1.0.2`) e refaça o build:

```bash
docker compose --profile fiscal build --no-cache calc-regular calc-simples
docker compose --profile fiscal up -d
```

Com npm (sem Docker), instale as duas calculadoras à parte (JDK 25, `git clone --branch <tag>` e `./mvnw -DskipTests package`) e aponte `CALCULADORA_URL` / `CALCULADORA_SN_URL` no `.env` para a URL externa delas (ex.: `http://servidor-da-calculadora:8080/api`).

### Com npm (SQLite ou PostgreSQL)

Requisitos: Node.js 20 ou mais novo.

```bash
npm install
cp .env.example .env         # troque AUTH_SECRET (npx auth secret ou openssl rand -base64 32)
npm run build                # ajusta o provider pelo DATABASE_URL, cria o banco com o dado-base e compila
npm start                    # http://localhost:3000 (mostra o código de instalação no terminal)
```

Abra `http://localhost:3000/instalar` no navegador e conclua o primeiro acesso. Para desenvolvimento: `npm run dev`.

### Janela de desktop (opcional)

`npm run desktop` abre o sistema numa janela própria (Electron), iniciando o servidor local sozinho e dispensando o código no `/instalar` (`PRUMO_DESKTOP=1`). `npx electron . --screenshot foto.png` abre sem roubar o foco, entra com o usuário de demonstração, salva a foto do painel e fecha (usado em verificações automáticas).

## Variáveis de ambiente

O `.env.example` traz valores de desenvolvimento (SQLite) e o `docker/exemplo.env` traz os valores para Docker (PostgreSQL). Copie o modelo correspondente para `.env`; o provider do Prisma é definido automaticamente a partir do `DATABASE_URL`:

```
DATABASE_URL="file:./dev.db"
AUTH_SECRET="troque-por-um-segredo-de-32-bytes"
AUTH_TRUST_HOST=true
```

Antes de `npm start` ou `npm run desktop`, gere o segredo com `npx auth secret` (ou `openssl rand -base64 32`) e troque `AUTH_SECRET`. Em produção o servidor não sobe com o marcador do exemplo, com o segredo antigo do exemplo nem com segredo de menos de 32 caracteres.

| Variável | Obrigatória | Para que serve |
|---|---|---|
| `DATABASE_URL` | sim | Banco (SQLite em `file:./dev.db`; PostgreSQL também serve) |
| `AUTH_SECRET` | sim | Segredo do Auth.js, com 32 caracteres ou mais, gerado com `npx auth secret` ou `openssl rand -base64 32`. Em produção, ausente, curto ou igual ao do `.env.example` impede o servidor de subir |
| `AUTH_TRUST_HOST` | sim fora da Vercel | Aceita o host da requisição no Auth.js |
| `APP_URL` | sim em produção | Endereço público usado nos links de e-mail: convite, redefinição de senha e link público da fatura (ex.: `https://financeiro.suaempresa.com.br`). Sem ela, vale `AUTH_URL`; sem as duas, em produção a geração do link falha com "Configure APP_URL" e, fora de produção, vale `http://localhost:<PORT>` (3000). O endereço nunca vem do cabeçalho `Host` ou `X-Forwarded-Host` da requisição |
| `SMTP_URL` | não | Servidor de envio (ex.: `smtps://usuario:senha@smtp.exemplo.com:465`). Sem ela, os e-mails ficam na caixa de saída (Configurações → E-mail) |
| `IMAP_URL` | não | Caixa IMAP lida pela rotina da caixa de documentos (ex.: `imaps://usuario:senha@imap.exemplo.com:993/INBOX`; caracteres especiais da senha em `%XX`). Sem ela, a rotina não existe |
| `COBRANCA_RETORNO_DIR` | não | Pasta onde o banco (ou a VAN) deixa os arquivos de retorno de cobrança CNAB 240. A rotina `boletos:retorno` importa cada arquivo e o move para `importados` ou `com-erro`. Sem ela, o retorno entra pela tela Vendas → Cobrança por boleto → Importar retorno |
| `STORAGE_DIR` | não | Pasta dos anexos (padrão `storage/anexos`) |
| `AGENDA_DESLIGADA` | não | `1` desliga a agenda dentro do servidor (use `npm run agenda` no cron, por exemplo com várias instâncias) |
| `PROXY_CONFIAVEIS` | não | Quantos proxies confiáveis (nginx, Cloudflare, balanceador) ficam na frente do sistema. Com `n`, o IP do cliente para os limites de login (10 falhas em 15 min por IP) e de redefinição de senha (20 pedidos por hora por IP) é o `n`-ésimo valor do `X-Forwarded-For` a partir da direita. Sem ela, o cabeçalho é ignorado (o cliente pode escrevê-lo), não há limite por IP e o servidor avisa na inicialização em produção. Em qualquer caso: cada e-mail aceita 5 pedidos de redefinição por hora; e, no login, o navegador que já entrou naquele e-mail recebe um cookie de dispositivo (90 dias) e tem limite próprio (10 falhas em 15 min), enquanto aparelhos desconhecidos disputam a vaga da conta (a falha mais recente + 0, 0, 0, 1, 2, 4, 8, 16 ou 30 s; antes disso, "aguarde N s"). A conta nunca trava, e o sucesso não zera as falhas, que vencem em 15 minutos |
| `WEBHOOK_PERMITIR_PRIVADO` | não | `1` deixa webhook ir para http e rede interna (só em desenvolvimento) |

Só para os scripts de verificação: `PORT` ou `BASE_URL` (onde o smoke abre o sistema), `CHROME_PATH` ou `BROWSER_PATH` (navegador do smoke) e `SMOKE_NAVEGACAO`, `SMOKE_ESTRESSE`, `SMOKE_REPETICOES`, `SMOKE_PAPEIS`, `SMOKE_CARGA` (modos do smoke, descritos em `scripts/smoke-config.mjs`).

### Rotinas automáticas

O servidor roda a agenda 30 segundos depois de subir e depois a cada 15 minutos (`src/instrumentation.ts`). Cada rotina tem trava no banco (`JobRun`), então duas execuções não se atropelam. Com `AGENDA_DESLIGADA=1`, chame `npm run agenda` pelo cron ou pelo Agendador de Tarefas, e a rotina `usuarios:redefinicoes` precisa de cron a cada minuto (sem isso, o link de "esqueci a senha" demora até a próxima rodada). `npm run agenda -- <chave>` roda só as rotinas dadas. Exemplo de cron:

```
* * * * * cd /caminho/do/prumo && npm run agenda -- usuarios:redefinicoes
*/15 * * * * cd /caminho/do/prumo && npm run agenda
```

A situação de cada rotina fica em Configurações → Rotinas.

| Rotina | O que faz |
|---|---|
| `email:enviar` | Envia a caixa de saída (precisa de `SMTP_URL`) |
| `webhooks:enviar` | Entrega os eventos aos aplicativos conectados, com até 3 tentativas |
| `lancamentos:recorrentes` | Gera os lançamentos manuais recorrentes na data |
| `documentos:email` | Lê os anexos do e-mail para a caixa de documentos (só com `IMAP_URL`) |
| `relatorios:agendados` | Gera e envia os relatórios agendados |
| `faturas:recorrentes` | Gera faturas e contas a pagar recorrentes na data |
| `faturas:lembretes` | Envia os lembretes de cobrança |
| `usuarios:redefinicoes` | Cria o link e enfileira o e-mail dos pedidos de "esqueci a senha" (só para conta ativa) e esvazia a fila. Roda também a cada minuto dentro do servidor: o e-mail pode levar até ~1 minuto. Com `AGENDA_DESLIGADA=1`, precisa do cron por minuto (exemplo acima). Sem `APP_URL` em produção, apaga os pedidos sem conta ativa, guarda os outros até 1 hora e fica em ERRO com "Configure APP_URL" |
| `boletos:retorno` | Importa os retornos de cobrança da pasta `COBRANCA_RETORNO_DIR` (sem ela, responde "não configurado") |

Cada rotina renova a própria trava enquanto roda, e um tique do agendador não começa enquanto o anterior ainda está rodando. `npm run agenda` termina com código 0, ou 1 se alguma rotina deu erro ou se houve erro não tratado (registrado no log com a pilha), mesmo que sobre conexão aberta.

### E-mail

- **Envio.** Tudo sai pela caixa de saída (Configurações → E-mail). Com `SMTP_URL`, a rotina `email:enviar` manda as mensagens.
  - Falha temporária (resposta 4xx, conexão recusada ou timeout) tenta de novo nas próximas rodadas, até 5 vezes.
  - Falha permanente (5xx) só volta pelo botão "Reenviar".
  - Mensagem que ficou "Enviando" por mais de 10 minutos (o processo caiu no meio) vira falha "confira antes de reenviar" e não volta sozinha.
  - Cada mensagem sai com o mesmo Message-ID em toda tentativa, e a caixa de saída mostra as tentativas.
- **Testar envio.** Em Configurações → E-mail, o botão "Testar envio" (só administrador) manda na hora uma mensagem pela configuração atual para o e-mail de quem clicou. Mostra a resposta do servidor ou o erro, sem a senha, e grava na auditoria.
- **Caixa de documentos por e-mail** (`IMAP_URL`). A rotina `documentos:email` lê as mensagens não lidas, põe os anexos na caixa de documentos e marca a mensagem como lida.
  - Anexo de tipo não aceito, vazio ou acima de 10 MB é ignorado, com o motivo no resultado da rotina. O que passa de 10 MB nem é baixado.
  - Cada mensagem entra inteira ou não entra.
  - Falha de disco, banco ou download não marca a mensagem como lida: ela é tentada de novo, e depois de 3 falhas fica lida e aparece um aviso na tela da caixa de documentos.
  - Se a conexão cair no meio, a rodada para e as mensagens restantes ficam para a próxima.

### Boleto

Configurações → Pagamentos online → Boleto: carteira, convênio e instruções da conta de cobrança. Banco, agência e conta vêm da conta bancária.
- **Bancos aceitos:** Banco do Brasil (convênio de 7 dígitos), Itaú, Bradesco, Santander e Caixa (SIGCB). Outro banco é recusado ao ligar o boleto.
- **Emissão:** o boleto nasce na remessa ou em "Gerar boleto" na fatura.
- **Remessa e retorno:** a remessa sai em Vendas → Cobrança por boleto, no layout CNAB 240 de cada banco. O retorno dá baixa na fatura: pagamento na data do crédito, juros em receita financeira, desconto em despesa, tarifa em despesa bancária.
- **Linha digitável:** só aparece no PDF e na página pública depois de o banco confirmar o registro.

### Cobrança pelo Asaas

- **Configuração:** em **Configurações → Pagamentos online → Asaas**, ative o provedor, escolha o ambiente (Sandbox ou Produção), informe a chave da API do Asaas (armazenada cifrada) e selecione a conta bancária que recebe pelo Asaas e a conta de despesa da tarifa. Opcionalmente, habilite a geração automática para faturas aprovadas (rotina `cobranca:gerar`). Sem o Asaas ativo, o Pix estático e o boleto CNAB continuam funcionando normalmente.
- **Webhook:** no bloco **Webhook**, gere o token de autenticação (exibido uma única vez) e copie a URL do endpoint (`/api/webhooks/asaas`). No painel do Asaas, em **Integrações → Webhooks**, cadastre a URL, cole o token em **Token de autenticação**, habilite os eventos de cobrança e selecione a versão **v3**. Os eventos recebidos são processados pela rotina `cobranca:eventos`.
- **Conta Asaas e emissão:** na fatura aprovada (em reais e com saldo devido), **Gerar cobrança Asaas** cria a cobrança com Pix dinâmico e boleto; o PDF e a página pública passam a exibir o QR Code/copia e cola do Asaas, a linha digitável (`Boleto: <linha>`) e o link **Pagar pelo Asaas** no lugar do Pix estático.
- **Conciliação:** ao receber o pagamento pelo webhook, a fatura é baixada na conta bancária "Asaas" configurada e a tarifa é lançada como despesa na conta de tarifa. O repasse do Asaas para o banco é uma transferência entre as duas contas, conciliada no extrato bancário como de costume.

### Nota fiscal de serviço (NFS-e)

- **Configuração (Focus NFe ou Asaas):** em **Configurações › Nota fiscal**, escolha o provedor (`Focus NFe` ou `Asaas`), o ambiente, os códigos de serviço (`codigoTributacaoNacional` de 6 dígitos, item da LC 116 e código municipal) e a alíquota do ISS. Na **Focus NFe**, informe o token de acesso (guardado cifrado); no **Asaas**, a emissão usa a mesma chave configurada em **Configurações › Pagamentos online › Asaas** e os dados fiscais cadastrados no painel do Asaas (Notas fiscais). Use **Testar** para validar a conexão antes de emitir.
- **Homologação primeiro:** comece sempre no ambiente de **Homologação** (ou Sandbox) para validar dados da empresa, códigos de serviço e retorno do provedor sem valor fiscal; mude para **Produção** apenas quando os testes estiverem aprovados (em produção, as notas emitidas têm valor fiscal).
- **DANFSe no Docker (perfil `fiscal`):** quando o provedor não devolve o PDF da nota ou ao cancelar uma NFS-e, o sistema gera o DANFSe pelo serviço opcional `danfse` da Receita Federal (tag `1.0.0`, licença MIT em `NOTICE`). Suba com `docker compose --profile fiscal up -d` e defina `DANFSE_URL=http://danfse:8080` no `.env` (sem portas publicadas: só o `app` o alcança).
- **Emissão, acompanhamento e cancelamento:** em uma fatura aprovada ou paga, clique em **Emitir NFS-e**. A rotina automática `nota:consultar` acompanha notas em processamento, baixa XML e PDF como anexos da nota e os envia junto no e-mail da fatura. O **cancelamento** exige motivo (15 a 255 caracteres) e respeita o **prazo de cancelamento do município** — se o município recusar fora do prazo ou por regra local, a recusa aparece na nota.

## Demonstração e homologação

Por padrão, o sistema nasce vazio e pede o cadastro da empresa e do administrador em `/instalar`. Para carregar a empresa fictícia **Aurora** com dados de exemplo:

- Com npm (banco vazio): `npm run demo` (ou `npm run demo -- --forcar` para apagar o banco atual e recarregar). Pode rodar com o servidor parado ou no ar; depois de rodar, reinicie o servidor.
- Com Docker (banco vazio): `docker compose --profile demo run --rm demo` (e reinicie o serviço `app` se já estiver no ar).

Na demonstração, o login mostra o quadro **Acesso de demonstração** com estas credenciais:

| Papel | E-mail | Senha |
|---|---|---|
| Administrador | `admin@aurora.example` | `admin123` |
| Financeiro | `financeiro@aurora.example` | `financeiro123` |
| Somente leitura | `leitura@aurora.example` | `leitura123` |

Para rodar o smoke contra o build com os 3 papéis:

1. Carregue a demonstração (`npm run demo -- --forcar`) e gere o build (`npm run build`).
2. Rode `PORT=3000 npm run smoke` (exige Chrome/Chromium instalado).

### Recuperar ou criar usuário pela linha de comando

Se precisar criar um administrador ou redefinir a senha de um usuário existente:

```bash
npm run usuario:criar -- "Maria Silva" maria@empresa.com.br SenhaForte123 ADMIN
```

Depois do primeiro acesso, o administrador cadastra os demais usuários em **Configurações → Usuários e permissões**. Para detalhes de atualização e backup, consulte [docs/instalacao.md](docs/instalacao.md).

## Comandos

| Comando | O que faz |
|---|---|
| `npm run build` | Prepara o banco (schema pelo `DATABASE_URL` + dado-base) e compila |
| `npm test` | Testes da lógica pura (Vitest) |
| `npm run test:int` | Testes de integração contra `prisma/test.db`, recriado a cada execução |
| `PORT=3000 npm run smoke` | Sobe `next start` e abre todas as rotas de `scripts/smoke-rotas.json` com os 3 papéis (exige `npm run build`) |
| `npm run agenda` | Roda as rotinas automáticas vencidas uma vez e sai (código 1 se alguma deu erro) |
| `npm run db:prepare` | Ajusta o provider, gera o Prisma Client, sincroniza o schema e semeia o dado-base |
| `npm run demo` | Prepara o banco e carrega a demonstração (`-- --forcar` para sobrescrever) |
| `npm run instalacao:codigo` | Gera um novo código de instalação e exibe no terminal |
| `npm run db:reset` | Apaga o banco e recria com a demonstração |
| `npm run db:seed` | Carrega os dados de demonstração |
| `npm run usuario:criar` | Cria/atualiza usuário pela linha de comando |
| `npm run typecheck` | Verificação de tipos |

## PostgreSQL

1. Ajuste `DATABASE_URL` no `.env` (ex.: `postgresql://usuario:senha@localhost:5432/prumo`).
2. Rode `npm run db:prepare` (ou `npm run build`). O `scripts/schema-banco.mjs` e o `prisma.config.ts` escolhem automaticamente o provider `postgresql` a partir da URL.

Valores monetários são inteiros em centavos e os status são texto, então o schema funciona igual nos dois bancos.

### Regras contábeis implementadas

- Toda fatura, nota de crédito e conta a pagar aprovada, todo pagamento, conciliação, despesa aprovada/paga e lançamento manual gera lançamento em partidas dobradas no razão (`Journal`/`JournalLine`). O sistema recusa lançamento com débito ≠ crédito.
- Relatórios (DRE, balanço, balancete, vencidos, razão) leem só do razão, apenas lançamentos efetivados.
- Fatura: rascunho → aguardando aprovação → aguardando pagamento → paga, ou anulada. Fica vencida quando passa do vencimento com saldo devido.
- Pagamento parcial reduz o saldo; saldo zerado marca como paga. Estornar devolve o saldo e anula o lançamento.
- Numeração sequencial por tipo (FAT, NC, ORC, PC, CP, LM, DSP), sem reutilizar números, nem de rascunhos excluídos.
- Impostos por fora, inclusos ou sem imposto, com alíquotas compostas (ex.: ISS + PIS + COFINS) detalhadas no documento.

Lançamentos gerados:

| Evento | Débito | Crédito |
|---|---|---|
| Fatura aprovada | Clientes a receber | Receita (líquido) + Impostos a recolher |
| Conta a pagar aprovada | Despesa/custo + Impostos a recuperar | Fornecedores a pagar |
| Recebimento | Banco | Clientes a receber |
| Pagamento a fornecedor | Fornecedores a pagar | Banco |
| Despesa reembolsável aprovada | Despesa | Reembolsos a pagar |
| Conciliação “Criar” | Banco ou conta escolhida | conta escolhida ou Banco |
| Transferência | Banco de destino | Banco de origem |

### Importação de extrato

Na conta bancária, aba **Extratos importados**: arquivo OFX ou CSV. No CSV, a primeira linha é o cabeçalho com `Data`, `Histórico` (ou `Descrição`), `Documento` (opcional) e `Valor` (ou `Crédito` e `Débito`). Separador `;` ou `,`, valores no formato brasileiro. Linhas repetidas são ignoradas.

### Estrutura

```
prisma/schema.prisma      modelo de dados
prisma/seed.ts            dados de demonstração (datas relativas a hoje)
src/lib/contabil/         lógica pura: totais, impostos, status, partidas dobradas, vencidos, conciliação, relatórios
src/lib/servicos/         regras que gravam no banco (documentos, razão, banco, relatórios, projetos)
src/app/acoes/            server actions (validação com Zod e checagem de papel)
src/app/(app)/            telas
src/app/api/              exportação CSV/PDF
tests/                    testes Vitest
```

## Contribuir

Neste momento o Prummo não recebe pull requests nem issues de fora da equipe. Ideias, melhorias e relatos de problema vão pela página de sugestões, <https://prummobr.com.br/#sugestao>, e passam pela avaliação da Script7 antes de entrar no projeto.

Quando as contribuições abrirem, cada pull request exige o aceite do [Termo de Cessão de Contribuição (CLA)](CLA.md) e a aprovação do mantenedor. Detalhes em [CONTRIBUTING.md](CONTRIBUTING.md).

## Segurança

Para reportar vulnerabilidades em privado ou consultar a política de segurança, veja [SECURITY.md](SECURITY.md).

## Licença

Este projeto é distribuído sob a licença **GNU Affero General Public License v3.0 (AGPL-3.0-only)**. Veja o texto completo em [LICENSE](LICENSE).
