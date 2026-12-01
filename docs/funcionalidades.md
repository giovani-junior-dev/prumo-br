# Funcionalidades do Prummo

Lista de funcionalidades e decisões de produto do Prummo.

**Atualizado em 16/11/2026, depois das specs 01 a 13.** A situação de cada código vem das tarefas concluídas e das entregas aprovadas em cada spec. Na coluna Prummo, "Spec NN: tarefa" diz onde o item foi feito. O comportamento escolhido fica na observação; as escolhas de produto, com a fonte, ficam em "Decisões e premissas", no fim.

**Situação:**
- **Tem:** existe e funciona.
- **Parcial:** existe, mas falta parte do comportamento da referência ou há defeito.
- **Falta:** não existe.
- **N/A:** não faz sentido no Brasil ou num sistema interno.

Cada item tem um código (ex.: `V07`) para virar tarefa de correção.

## Resumo

| Módulo | Tem | Parcial | Falta | N/A |
|---|---|---|---|---|
| Navegação | 9 | 0 | 0 | 1 |
| Início | 10 | 0 | 0 | 0 |
| Vendas | 35 | 0 | 0 | 1 |
| Compras | 17 | 0 | 0 | 1 |
| Relatórios | 23 | 0 | 0 | 0 |
| Contabilidade | 30 | 0 | 0 | 1 |
| Contatos | 10 | 0 | 0 | 1 |
| Projetos | 13 | 0 | 0 | 0 |
| Configurações | 18 | 0 | 0 | 3 |
| Só no código (X) | 30 | 0 | 0 | 0 |
| **Total (203)** | **195** | **0** | **0** | **8** |

Antes das specs eram 68 Tem, 34 Parcial e 92 Falta. As specs 01 a 12 deram tarefa concluída a todos os Falta e Parcial, menos o CP18, que ficou Parcial por um defeito (repasse cobrado duas vezes). A spec 13 corrigiu o CP18 e fechou os limites que ainda constavam na observação de itens Tem:
- boleto com remessa e retorno de cobrança (V28, S16);
- retorno da remessa de pagamentos e layout CNAB 240 v11.0 (X06);
- assinatura, cadeia ICP-Brasil, protocolo e crédito de impostos da NF-e (X11);
- contas bancárias sem limite (C02);
- regime caixa completo (S09);
- e-mail e caixa de documentos por e-mail testados contra servidores SMTP e IMAP de verdade (V09, V21, S07, C13, X19).

Agora são 195 Tem, 0 Parcial, 0 Falta e 8 N/A. Os 8 N/A não mudaram e têm o motivo na tabela. O R22 deixou de ser N/A na spec 03, quando a conversão de moeda deu sentido ao relatório de ganhos e perdas cambiais.

"Tem" quer dizer que a função existe e passou pelos testes, pelo smoke e pela revisão da spec. O que depende de configuração (servidor de e-mail, caixa IMAP, pasta do retorno de cobrança) e as escolhas de produto estão em "Decisões e premissas".

## Navegação global

| Código | Ferramenta da referência | Prummo | Situação | Observação |
|---|---|---|---|---|
| N01 | Menu superior com 7 módulos e submenus | Menu com os mesmos 7 módulos | Tem | |
| N02 | Criar novo (+): fatura, conta a pagar, contato, orçamento, pedido, lançamento manual | Botão + com os mesmos itens, mais despesa e projeto | Tem | |
| N03 | Criar novo: pagamento avulso, recebimento avulso, transferência | Spec 12: Criar novo | Tem | Tela própria `/contabilidade/bancos/avulso` com a conta escolhida (spec 12, D1). Avulso e transferência travados para LEITURA também no proxy (spec 13, Z12) |
| N04 | Criar novo: enviar documento | Spec 08: Caixa de entrada | Tem | |
| N05 | Atalhos de teclado (Alt+I fatura, Alt+B conta etc.) | Spec 12: Teclado | Tem | Alt+Shift + letra do nome em português (Alt sozinho é do Chrome no Windows); `/` busca, `?` lista. Quem só lê não tem atalho de criar |
| N06 | Busca global | `/busca` em contatos, documentos, produtos e projetos | Tem | |
| N07 | Notificações | Spec 01: Notificação de aprovação | Tem | |
| N08 | Ajuda | `/ajuda` com 8 cartões fixos | Tem | |
| N09 | Menu do usuário: perfil e conta | Spec 03: Meu perfil | Tem | |
| N10 | Várias empresas e troca de empresa | Uma empresa só | N/A | Sistema interno de uma empresa |

## Início

| Código | Ferramenta da referência | Prummo | Situação | Observação |
|---|---|---|---|---|
| I01 | Cartão por conta bancária (extrato × sistema, "Conciliar N itens") | Igual | Tem | Nome sem prefixo fixo (spec 01) |
| I02 | Faturas a receber com gráfico de vencimento | Igual | Tem | |
| I03 | Contas a pagar com gráfico | Igual | Tem | |
| I04 | Recebimentos recentes | Igual | Tem | |
| I05 | Entradas e saídas | 6 meses | Tem | |
| I06 | Lucro ou prejuízo | No ano | Tem | |
| I07 | Despesas para revisar | Existe | Tem | Filtro dos 365 dias aplicado (spec 01) |
| I08 | Contas em observação | Existe | Tem | |
| I09 | Tarefas | Spec 01: Tarefas do painel | Tem | |
| I10 | Editar painel (escolher e ordenar cartões) | Spec 12: Cartões | Tem | Os 4 cartões novos (fluxo 30 dias, indicadores, orçamento, faturáveis) começam escondidos |

## Vendas

| Código | Ferramenta da referência | Prummo | Situação | Observação |
|---|---|---|---|---|
| V01 | Visão geral de vendas (totais por status, dinheiro a entrar, quem mais deve, orçamentos) | Igual, mais horas a faturar | Tem | |
| V02 | Visão geral: despesas faturáveis | Spec 07: Despesas faturáveis; spec 13: repasse e filtro de cliente | Tem | Repasse não é cobrado duas vezes ao copiar a fatura (ver CP18). O filtro de cliente lista todo contato com despesa faturável em aberto, marcado ou não como cliente (spec 13, Z9) |
| V03 | Lista de faturas com abas Todas, Rascunho, Aguardando aprovação, Aguardando pagamento, Pagas, Recorrentes | Igual | Tem | |
| V04 | Filtros: busca, período, "só não enviadas", "incluir excluídas e anuladas" | Spec 05: Filtros | Tem | |
| V05 | Paginação e ordenação por coluna | Spec 02: Listas; spec 05: Paginação, ordenação e colunas | Tem | |
| V06 | Exportar faturas | Spec 01: Exportação respeita filtros | Tem | |
| V07 | Importar faturas (CSV) | Spec 05: Importar faturas | Tem | |
| V08 | Enviar extratos de cliente (statements) | Spec 05: Extratos de cliente | Tem | |
| V09 | Lembretes automáticos de cobrança | Spec 05: Lembretes automáticos | Tem | Saem pela fila de e-mail (envio por `SMTP_URL`), testada contra servidor SMTP de verdade na spec 13 |
| V10 | Fatura recorrente gerada sozinha | Spec 05: Recorrência que gera | Tem | |
| V11 | Editor: contato, emissão, vencimento, número, referência, moeda, imposto incluso ou não | Igual | Tem | Converte pela cotação do documento desde a spec 03 (S05) |
| V12 | Editor: linhas com item, descrição, qtd., preço, desc., conta, alíquota, imposto, projeto | Igual | Tem | |
| V13 | Editor: categoria de rastreio na linha (ex.: Região) | Spec 02: Telas | Tem | |
| V14 | Editor: esconder e mostrar colunas | Spec 02: Listas; spec 05: Colunas do editor | Tem | |
| V15 | Editor: arrastar linhas e "adicionar 5, 10 ou 20 linhas" | Spec 01: Arrastar linhas e adicionar várias | Tem | |
| V16 | Editor: anexar arquivos | Feito | Tem | |
| V17 | Editor: modelo visual da fatura (vários temas) | Spec 05: Temas de documento | Tem | |
| V18 | Salvar rascunho, enviar para aprovação, aprovar, aprovar e enviar | Igual | Tem | |
| V19 | Salvar e criar outra, aprovar e criar outra, aprovar e ver a próxima | Spec 05: Salvar e seguir | Tem | |
| V20 | Aprovar e imprimir PDF, pré-visualizar, PDF | Pré-visualizar e PDF | Tem | |
| V21 | Enviar por e-mail | Spec 05: Enviar por e-mail; spec 13: SMTP real | Tem | Pela fila (`SMTP_URL`). Spec 13: testado contra servidor SMTP de verdade, com remetente, destinatário, assunto e o PDF anexo com o nome do arquivo, sem o caminho do servidor. Falha temporária (4xx, conexão) tenta de novo sozinha até 5 vezes; permanente só volta pelo "Reenviar". Message-ID estável por mensagem; duas rodadas não enviam a mesma mensagem duas vezes |
| V22 | Link público da fatura ("Get link") | Spec 05: Link público | Tem | |
| V23 | Copiar para nova fatura ou orçamento | Spec 05: Copiar para | Tem | |
| V24 | Fatura aprovada: registrar pagamento, estornar | Igual | Tem | |
| V25 | Fatura aprovada: editar | Spec 05: Editar fatura aprovada | Tem | |
| V26 | Anular | Existe | Tem | Anular devolve o estoque (spec 01) |
| V27 | Criar e aplicar nota de crédito | Nota de crédito com "Aplicar em fatura" | Tem | |
| V28 | Pagamento online (cartão, carteira digital) | Spec 05: Pix; spec 13: boleto, remessa e retorno de cobrança | Tem | Pix (BR Code e copia e cola) e boleto registrado (FEBRABAN: código de barras, linha digitável, ficha no PDF e na página pública). A linha digitável só aparece depois que o banco confirma o registro. Remessa e retorno de cobrança CNAB 240 no layout de cada banco aceito: Banco do Brasil, Itaú, Bradesco, Santander e Caixa (SIGCB). A liquidação dá baixa na fatura, com juros em receita financeira, desconto em despesa de descontos e tarifa em despesa bancária; o saldo que sobra volta à cobrança. Cartão e carteira digital: N/A, porque exigem contrato com adquirente; Pix e boleto cobrem a cobrança no Brasil |
| V29 | Orçamentos com abas por status e conversão em fatura | Igual | Tem | Reabre orçamento aceito ou recusado (spec 01) |
| V30 | Produtos: novo, editar, filtro de status, colunas | Igual | Tem | |
| V31 | Produtos: importar | Spec 06: Importar | Tem | |
| V32 | Produtos: exportar | CSV | Tem | |
| V33 | Produtos: ordenar e anexar arquivo | Spec 06: Lista: ordenação, colunas, visões e anexos | Tem | |
| V34 | Produtos: "Nova fatura" com o item | Spec 01: Nova fatura com o produto | Tem | |
| V35 | Rede entre usuários do mesmo software (enviar fatura direto) | Não existe | N/A | |
| V36 | Configurações de vendas | Modelo de fatura | Tem | |

## Compras

| Código | Ferramenta da referência | Prummo | Situação | Observação |
|---|---|---|---|---|
| CP01 | Visão geral de compras (por status, próximos vencimentos, pedidos) | Igual | Tem | |
| CP02 | Contas a pagar: abas, período, tipo de data, totais | Igual | Tem | |
| CP03 | Contas a pagar: escolher colunas | Feito | Tem | |
| CP04 | Contas a pagar: importar | Spec 07: Importar e anexos | Tem | |
| CP05 | Detalhe da conta: registrar pagamento | Existe | Tem | |
| CP06 | Pedidos de compra: abas, status, gerar conta a pagar | Igual | Tem | |
| CP07 | Pedidos de compra: enviar ao fornecedor | Spec 07: Pedidos | Tem | |
| CP08 | Pedidos: anexos e escolher colunas | Spec 07: Importar e anexos | Tem | |
| CP09 | Despesas: Minhas, Para revisar, Para pagar, Todas | Igual | Tem | |
| CP10 | Despesas: recibo e quilometragem | Igual | Tem | Valor por km configurável (spec 03) |
| CP11 | Despesas: aprovar, recusar, pagar | Igual | Tem | |
| CP12 | Despesas: escolher a conta de pagamento | Spec 01: Despesa paga na conta escolhida | Tem | |
| CP13 | Despesas: anexar comprovante | Spec 07: Despesas completas | Tem | |
| CP14 | Despesas: detalhe e edição | Spec 07: Despesas completas | Tem | |
| CP15 | Despesas: filtros por status e solicitante | Spec 07: Despesas completas | Tem | |
| CP16 | Despesas: análise (Explorer) | Spec 07: Análise | Tem | |
| CP17 | Cheques | Não existe | N/A | Pouco usado no Brasil |
| CP18 | Despesa faturável repassada ao cliente | Spec 07: Despesas faturáveis; spec 13: repasse sem cobrança dupla | Tem | Spec 13 (Z1): a cópia da fatura para orçamento, nota de crédito, conta a pagar ou pedido marca a linha que veio de repasse já cobrado; ao voltar para fatura (copiar, converter ou abrir o orçamento no editor), essa linha sai, com aviso no histórico, e a despesa continua presa à fatura original. Documento só com repasse não vira fatura, e recorrência com repasse é recusada. Spec 13 (Z10): a linha agrupada da fatura de projeto guarda todas as origens, e tirá-la devolve todas ao "a faturar" |

## Relatórios

A referência tem cerca de 60 relatórios em 6 grupos, além de relatórios personalizados (rascunho, publicado, arquivado). O Prummo tem 7.

| Código | Ferramenta da referência | Prummo | Situação | Observação |
|---|---|---|---|---|
| R01 | Lista com busca, favoritos e descrições | Igual | Tem | Seções recolhem e lembram o estado (specs 01 e 11) |
| R02 | DRE com comparação | Igual | Tem | |
| R03 | Balanço com comparação | Igual | Tem | |
| R04 | Balancete (data única) | Existe | Tem | |
| R05 | Balancete por período | Spec 11: Balancete por período | Tem | |
| R06 | Contas a receber e a pagar por vencimento (resumo) | Existem | Tem | |
| R07 | Contas a receber e a pagar por vencimento (detalhado) | Spec 11: Vencimentos detalhados | Tem | |
| R08 | Movimento por conta (Account Transactions) e razão geral | Razão por conta | Tem | |
| R09 | Razão geral detalhado e resumido, exceções, relatório de lançamentos | Spec 11: Razão e lançamentos | Tem | |
| R10 | Fluxo de caixa de curto prazo | Spec 01: Seletor de contas do fluxo de caixa; spec 11: Agrupamento e datas | Tem | |
| R11 | Painel de indicadores (margens, maiores despesas, comparação com o ano anterior) | Spec 11: Indicadores | Tem | |
| R12 | Relatório de impostos e conciliação de impostos | Spec 11: Impostos | Tem | |
| R13 | Demonstração do fluxo de caixa (método direto), mutações do patrimônio, resumo executivo, resumo de caixa | Spec 11: Demonstrações | Tem | |
| R14 | Orçamento: gestor, resumo e variação (budget) | Spec 11: Orçamento | Tem | |
| R15 | Por contato: transações, receitas e despesas por contato, atividade de faturas e de contas | Spec 11: Por contato | Tem | |
| R16 | Faturas detalhado e resumido (a receber e a pagar) | Spec 11: Faturas | Tem | |
| R17 | Projetos: detalhes, financeiro, resumo, horas detalhadas | Spec 10: Relatórios | Tem | |
| R18 | Banco: relatório de conciliação, resumo bancário, linhas sem categoria, linhas duplicadas | Spec 11: Banco | Tem | |
| R19 | Estoque: lista de itens, vendas por item | Spec 11: Estoque | Tem | |
| R20 | Exportar CSV e PDF | Os 7 relatórios | Tem | |
| R21 | Relatórios personalizados (montar, salvar, publicar) | Spec 11: Relatórios personalizados | Tem | |
| R22 | Ganhos e perdas cambiais | Relatório de ganhos e perdas cambiais | Tem | Spec 11 (ganhos e perdas cambiais), com a conversão de moeda da spec 03 |
| R23 | Despesas faturáveis em aberto, detalhe de despesas | Spec 11: Despesas | Tem | Filtro de cliente com todo contato que tem despesa faturável em aberto (spec 13, Z9) |

## Contabilidade

| Código | Ferramenta da referência | Prummo | Situação | Observação |
|---|---|---|---|---|
| C01 | Contas bancárias com gráfico e "Conciliar N" | Igual | Tem | |
| C02 | Adicionar conta bancária | Existe (só ADMIN); spec 13: sem limite | Tem | Da décima conta em diante o código ganha um nível (1.1.09.01, 1.1.09.02…), sem limite e sem mudar as existentes |
| C03 | Editar e excluir conta bancária | Spec 08: Editar e excluir | Tem | |
| C04 | Conciliação: conciliar, criar, transferir, comentar, sugestão automática | Igual | Tem | |
| C05 | Movimento da conta | Existe | Tem | Busca, filtros e paginação (spec 08) |
| C06 | Extratos importados (OFX e CSV) | Existe | Tem | |
| C07 | Pagamento e recebimento avulsos | "Nova transação" | Tem | |
| C08 | Transferência entre contas (tela própria) | Spec 08: Transferência | Tem | Travada para LEITURA também no proxy (spec 13, Z12) |
| C09 | Regras bancárias (pagamento, recebimento, transferência; ordem de execução) | Spec 08: Telas | Tem | |
| C10 | Relatório de conciliação | Spec 11: Banco | Tem | |
| C11 | Integração bancária automática | Não existe | N/A | Open Finance seria o caminho no Brasil, se for preciso |
| C12 | Buscar transação na conta | Spec 08: Movimento com busca | Tem | |
| C13 | Documentos: caixa de entrada, enviar por e-mail ou upload, arquivo | Spec 08: Caixa de entrada; spec 13: IMAP real | Tem | Caixa por e-mail com `IMAP_URL`, testada contra servidor IMAP de verdade na spec 13: os anexos (PDF, XML da NF-e) entram e a mensagem fica lida, e rodar de novo não duplica. Anexo recusado (tipo, tamanho) fica "ignorado" com o motivo, e cada mensagem entra inteira ou não entra. Falha de disco, banco ou download tenta de novo e, depois de 3 tentativas, vira aviso na tela da caixa. Queda da conexão interrompe a rodada sem contar tentativa |
| C14 | Plano de contas: abas por tipo, busca | Igual | Tem | |
| C15 | Plano de contas: nova conta, editar, arquivar | Igual | Tem | |
| C16 | Plano de contas: exportar | CSV | Tem | |
| C17 | Plano de contas: importar | Spec 08: Plano de contas | Tem | |
| C18 | Plano de contas: imprimir PDF, excluir, trocar alíquota em massa | Spec 08: Plano de contas | Tem | |
| C19 | Alíquota padrão da conta usada no lançamento | Spec 01: Alíquota padrão da conta | Tem | |
| C20 | Ativo imobilizado: registro, tipos, depreciação, baixa | Spec 09: Telas | Tem | |
| C21 | Lançamentos manuais: novo, rascunho, lançar, anular | Igual | Tem | Detalhe do lançamento efetivado com Anular (spec 01) |
| C22 | Lançamentos manuais: abas Todos, Rascunho, Lançados, Anulados | Igual | Tem | |
| C23 | Lançamento recorrente | Spec 08: Lançamentos: busca, recorrência, importação | Tem | |
| C24 | Importar lançamentos | Spec 08: Lançamentos: busca, recorrência, importação | Tem | |
| C25 | Lançamentos: busca e período | Spec 08: Lançamentos: busca, recorrência, importação | Tem | |
| C26 | Localizar e reclassificar (trocar conta ou imposto em lote, com histórico) | Spec 08: Localizar e reclassificar | Tem | |
| C27 | Painel de auditoria (atividade por usuário) | Spec 08: Painel de auditoria | Tem | |
| C28 | Relatório de histórico e notas (por período, usuário e tipo) | Spec 02: Auditoria; spec 08: Relatório de histórico e notas | Tem | |
| C29 | Configurações de contabilidade | Atalhos em Configurações | Tem | |
| C30 | Razão por conta | Existe | Tem | |
| C31 | Saldo inicial | Só na conta bancária | Tem | Saldos de abertura (spec 03, S11) |

## Contatos

| Código | Ferramenta da referência | Prummo | Situação | Observação |
|---|---|---|---|---|
| K01 | Abas Todos, Clientes, Fornecedores, Arquivados | Igual | Tem | |
| K02 | Busca, "Você deve" e "Devem a você" | Igual | Tem | |
| K03 | Ações em massa: adicionar a grupo, mesclar, arquivar | Igual | Tem | |
| K04 | Grupos (tela própria, criar e renomear) | Spec 04: Grupos | Tem | |
| K05 | Listas inteligentes (filtros salvos) | Spec 04: Listas inteligentes | Tem | |
| K06 | Novo contato e editar | Igual | Tem | |
| K07 | Detalhe: atividade, dados de contato, financeiro, notas | Igual | Tem | Campo "Recebe e-mails" editável (spec 01) |
| K08 | Novo documento a partir do contato | Igual | Tem | |
| K09 | Importar e exportar contatos | Spec 04: Importar e exportar | Tem | |
| K10 | Links do contato para sistemas externos | Spec 04: Links externos | Tem | |
| K11 | Excluir contato | Não existe | N/A | O arquivamento resolve |

## Projetos

| Código | Ferramenta da referência | Prummo | Situação | Observação |
|---|---|---|---|---|
| P01 | Lista com abas Rascunho, Em andamento, Encerrados | Igual | Tem | "Todos os projetos (N)" clicável (spec 01) |
| P02 | Novo projeto | Existe | Tem | |
| P03 | Detalhe: estimativa, faturado, horas e despesas, a faturar, prazo | Igual | Tem | |
| P04 | Tarefas com valor por hora | Existe | Tem | Editar, excluir e arquivar tarefa (spec 01) |
| P05 | Lançar horas | Existe | Tem | |
| P06 | Faturar horas | Existe | Tem | |
| P07 | Faturar despesas do projeto | Spec 01: Faturar despesas do projeto | Tem | |
| P08 | Editar projeto e mudar de Rascunho para Em andamento | Spec 10: Editar, duplicar, excluir, status | Tem | |
| P09 | Cronômetro (timer) | Spec 10: Cronômetro | Tem | |
| P10 | Planilha de horas semanal (todos os projetos) | Spec 10: Planilha semanal | Tem | |
| P11 | Visão de horas por pessoa (faturável × não faturável) | Spec 10: Horas por pessoa e custo | Tem | |
| P12 | Custo por hora da equipe | Spec 10: Horas por pessoa e custo | Tem | |
| P13 | Relatórios de projeto | Spec 10: Relatórios | Tem | |

## Configurações

| Código | Ferramenta da referência | Prummo | Situação | Observação |
|---|---|---|---|---|
| S01 | Dados da empresa | Spec 03: Logo | Tem | |
| S02 | Usuários e permissões | Spec 03: Convite e redefinição | Tem | |
| S03 | Modelo de fatura | Existe | Tem | Prévia com a data de hoje (spec 01) |
| S04 | Alíquotas de imposto | Existe (com componentes) | Tem | |
| S05 | Moedas | Spec 03: Moeda converte | Tem | |
| S06 | Plano de contas | Existe | Tem | |
| S07 | E-mail: remetente e modelos de mensagem | Spec 02: Fila de e-mail; spec 13: Testar envio | Tem | Envio por `SMTP_URL`. Botão "Testar envio" (só ADMIN, com auditoria) manda uma mensagem pela configuração atual para o e-mail de quem pediu e mostra a resposta do servidor. A caixa de saída mostra as tentativas |
| S08 | Despesas: usuários, contas, taxa por km | Spec 03: Despesas | Tem | |
| S09 | Relatórios: regime caixa ou competência | Spec 03: Financeiro; spec 11: Filtros comuns e regime; spec 13: Regime caixa completo | Tem | Regime caixa (spec 13): despesas de funcionários na data do reembolso; créditos do contato usados em documento na data em que foram recebidos ou pagos; nota de crédito aplicada em fatura na data da aplicação; depreciação e lançamentos manuais na data do lançamento, como a referência. A regra está na nota de todo relatório em regime caixa |
| S10 | Categorias de rastreio (centro de custo, região) | Spec 02: Modelo | Tem | |
| S11 | Saldos de abertura (conversão) | Spec 03: Saldos de abertura | Tem | |
| S12 | Financeiro: fim do exercício, datas de bloqueio, fuso | Spec 02: Datas de bloqueio; spec 03: Financeiro | Tem | |
| S13 | Ativo imobilizado: tipos, contas, método de depreciação | Spec 09: Tipos | Tem | |
| S14 | Exportar dados contábeis | Spec 03: Exportar dados contábeis | Tem | |
| S15 | Aplicativos conectados | Spec 03: Aplicativos conectados | Tem | Webhook só para https em host público; `WEBHOOK_PERMITIR_PRIVADO=1` libera rede interna |
| S16 | Pagamentos online | Spec 05: Pix; spec 13: boleto | Tem | Pix e boleto (carteira e convênio de cobrança da conta bancária), como V28. Cartão e carteira digital: N/A, porque exigem contrato com adquirente |
| S17 | Links personalizados de contato | Spec 04: Links externos | Tem | |
| S18 | Custo por hora da equipe | Spec 10: Horas por pessoa e custo | Tem | |
| S19 | Estilos de cheque | | N/A | |
| S20 | Rede entre usuários do mesmo software | | N/A | |
| S21 | Assistente de IA | Não existe | N/A | Fora do escopo agora |

## Defeitos encontrados nas telas que já existem

Funcionavam, mas tinham erro. Todos foram corrigidos na spec 01.

- `N07`: notificação de aprovação abre só faturas. Corrigido: um aviso por tipo, cada um com a aba certa.
- `I09`: tarefas de todos os usuários; iniciais fixas. Corrigido: só as do usuário, com excluir; iniciais da razão social.
- `V06`: exportação CSV ignora a aba e as datas. Corrigido.
- `V15`: alça de arrastar que não arrasta. Corrigido.
- `V34`: "Nova fatura" do produto vem sem o item. Corrigido.
- `V26`: anular fatura não devolve o estoque. Corrigido.
- `CP12`: pagamento de despesa usa sempre o primeiro banco. Corrigido: escolhe o banco.
- `P07`: "A faturar" soma despesas que a fatura não cobra. Corrigido: a fatura cobra as despesas (conta de reembolso 4.1.04).
- `R10`: seletor de contas do fluxo de caixa é só visual. Corrigido.
- `C19`: alíquota padrão da conta não é usada. Corrigido.
- Leitura vê formulários que só falham ao salvar (despesa, projeto, contato, produto, lançamento). Corrigido: telas de escrita mandam LEITURA de volta com aviso (`exigirEscrita` e o proxy).
- Rotas de API checam login, mas não checam papel. Corrigido: `requireApi` com papel em todas as rotas.

## Defeitos encontrados na spec 13

Achados pelos testes contra servidores reais e pelas revisões da spec 13, todos corrigidos:

- `CP18`: repasse cobrado duas vezes ao copiar a fatura e voltar para fatura. Corrigido (frente A, Z1).
- `C13`: a mensagem lida ganhava a palavra-chave "Seen" em vez da flag de sistema de lida do IMAP, e cada rodada importava os mesmos anexos de novo. Corrigido (frente C, Z5).
- `V21`: o anexo por caminho saía com o caminho inteiro do servidor como nome. Corrigido (frente C, Z6).
- `C02`: código de conta fora do padrão no grupo gerava `1.1.NaN`. Corrigido (frente B, Z8).

## Decisões e premissas

Escolhas de produto e condições de uso, com a fonte. Nenhuma é pendência: cada uma é o comportamento definido.

**Configuração**
- **E-mail.** O envio sai pela fila e usa `SMTP_URL`. Sem ela, as mensagens ficam na caixa de saída, e o "Testar envio" avisa que o envio está desligado. Fonte: spec 02; spec 13, frente C (Z6).
- **Caixa de documentos por e-mail.** Só existe com `IMAP_URL`. Fonte: spec 08; spec 13, frente C (Z5).
- **Retorno de cobrança.** Entra pela tela `/vendas/boletos/importar` ou pela rotina `boletos:retorno`, que lê a pasta `COBRANCA_RETORNO_DIR` (o arquivo vai para `importados` ou `com-erro`). Sem a variável, a rotina responde "não configurado". Fonte: spec 13, frente A (D7).

**Fila de e-mail e caixa por e-mail**
- **Reenvio.** Falha temporária (4xx, conexão, timeout) tenta de novo sozinha até 5 vezes; falha permanente (5xx) só volta pelo "Reenviar". Envio interrompido (mensagem em envio há mais de 10 minutos) vira falha "confira antes de reenviar" e não volta sozinho. O Message-ID estável deixa o destino descartar a repetição de uma mensagem que o servidor tenha aceitado antes de a conexão cair. Fonte: spec 13, frente C, rubrica seções 8 e 9.
- **Falha operacional na caixa por e-mail** (disco, banco, download). A mensagem não fica lida e é tentada de novo; na 3ª falha fica lida e aparece o aviso na caixa de documentos. Queda da conexão interrompe a rodada sem contar tentativa. Fonte: spec 13, frente C, seções 9 a 11.

**Regime caixa (S09)**
- Faturas, notas de crédito e contas a pagar entram na data do pagamento, na proporção paga.
- Despesas de funcionários entram na data do reembolso.
- O valor quitado com crédito do contato entra na data em que o crédito foi recebido ou pago. A nota de crédito aplicada em fatura entra na data da aplicação.
- Depreciação e lançamentos manuais entram na data do lançamento, como na referência. A despesa no cartão corporativo entra na data da despesa.
- A regra está na nota de todo relatório em regime caixa.

Fonte: spec 13, frente C (Z7, D1).

**Cobrança e pagamentos**
- **Boleto.** Bancos aceitos: Banco do Brasil (convênio de 7 dígitos), Itaú, Bradesco, Santander e Caixa (SIGCB). Outro banco é recusado ao ligar o boleto, com a lista dos aceitos. A remessa e o retorno seguem o manual de cobrança CNAB 240 de cada banco. O boleto nasce na remessa ou em "Gerar boleto". A linha digitável só aparece depois de o banco confirmar o registro. Fonte: spec 13, frente A (D4, D6, B6).
- **Cartão e carteira digital (V28, S16).** N/A: exigem contrato com adquirente, e Pix e boleto cobrem a cobrança no Brasil. Não são códigos próprios do levantamento: ficam na observação de V28 e S16. Fonte: spec 13, Z2.
- **Remessa e retorno de pagamentos.** Seguem o layout FEBRABAN CNAB 240 v11.0 (11/09/2026, com CNPJ alfanumérico), o vigente. Fonte: spec 13, frente B, seção 8.
- **Contas bancárias.** Da décima em diante, o código ganha um nível (`1.1.09.01`…), sem limite e sem mudar as existentes. Fonte: spec 13, frente B (Z8).

**NF-e (X11)**
- **AUTORIZADA.** Quer dizer "protocolo assinado por certificado de uma base de CNPJ autorizadora da NF-e", e não "consultado na SEFAZ". O sistema não consulta a SEFAZ nem a revogação (LCR), por isso a prévia e o histórico mostram sempre a chave e o link da Consulta Pública do Portal Nacional da NF-e. A lista das bases autorizadoras e a fonte estão em `src/lib/contabil/icp-brasil/ORIGEM.md`. Fonte: spec 13, frente B, seção 13 (M1).
- **Conta da NF-e não é recorrente.** A nota, a chave e o crédito valem uma vez. Para repetir o caminho, usa-se "Copiar para". Fonte: spec 13, frente B, seção 15 (S11).
- **Crédito de impostos.**
  - ICMS destacado na nota.
  - PIS e COFINS pelo regime do comprador (não cumulativo: 1,65% e 7,6% sobre o custo de aquisição; cumulativo: sem crédito), configurável em Configurações › Financeiro.
  - IPI só para empresa industrial e só com alíquota de compra com crédito.

  Fonte: spec 13, frente B, seções 8 a 13 (S10).

**Fora por decisão (N/A)**
- N10, V35, CP17, C11, K11, S19, S20 e S21, com o motivo na tabela de cada módulo.
