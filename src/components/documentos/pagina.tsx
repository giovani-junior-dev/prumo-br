import Link from "next/link";
import { notFound } from "next/navigation";
import { FileDown, Printer } from "lucide-react";
import { prisma } from "@/lib/db";
import { currentUser, canWrite, exigirEscrita } from "@/lib/permissoes";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { observacaoDoRateio } from "@/lib/contabil/projetos";
import { ValorEmMoeda } from "./valor-moeda";
import { formatDate, toInput, today, addDays } from "@/lib/contabil/datas";
import { displayStatus, formatSequence, type DocType } from "@/lib/contabil/status";
import { DOC_META, isEditable, linhasDaOrigemParaFatura, loadTaxRates } from "@/lib/servicos/documentos";
import { allowedTaxIds, defaultTaxFor, lineFromItem } from "@/lib/documentos/linhas";
import { bankAccountsForSelect } from "@/lib/consultas";
import { DocumentEditor, type EditorDoc } from "./editor";
import { salvarDocumento, anularDocumento, statusOrcamento, excluirRascunho, converterDocumento, registrarPagamento, estornarPagamento, aplicarCredito, adicionarNota } from "@/app/acoes/documentos";
import { calcularReformaDocumento } from "@/app/acoes/reforma-documento"; // fiscal-reforma
import { TIPOS_REFORMA } from "@/lib/fiscal/reforma"; // fiscal-reforma
import { PageHeader, Page, Alert } from "@/components/ui/misc";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ActionButton, ActionForm, Submit } from "@/components/ui/form";
import { Input, Select } from "@/components/ui/input";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Anexos } from "@/components/anexos/anexos";
import { categoriasAtivas } from "@/lib/servicos/rastreio";
import { CHAVE_COLUNAS_EDITOR, colunasVisiveis } from "@/lib/documentos/colunas-editor";
import { CopiarPara, EnviarDocumento, LinkPublico, PedirSinal, Recorrencia } from "./acoes-vendas";
import { ehFrequencia, ROTULO_FREQUENCIA } from "@/lib/contabil/recorrencia";
import { BoletoDaFatura } from "./boleto-fatura"; // spec 13
import { AcoesPedido, AprovadorExigido, AvisoFaturaveis, DataPlanejada, EnviarComprovante, UsarCredito } from "./acoes-compras"; // spec 07

const CRUMBS: Record<DocType, { label: string; href: string }[]> = {
  INVOICE: [
    { label: "Vendas", href: "/vendas" },
    { label: "Faturas", href: "/vendas/faturas" },
  ],
  CREDIT_NOTE: [
    { label: "Vendas", href: "/vendas" },
    { label: "Faturas", href: "/vendas/faturas" },
  ],
  QUOTE: [
    { label: "Vendas", href: "/vendas" },
    { label: "Orçamentos", href: "/vendas/orcamentos" },
  ],
  PURCHASE_ORDER: [
    { label: "Compras", href: "/compras" },
    { label: "Pedidos de compra", href: "/compras/pedidos" },
  ],
  BILL: [
    { label: "Compras", href: "/compras" },
    { label: "Contas a pagar", href: "/compras/contas" },
  ],
};

async function editorData(type: DocType) {
  const isSale = DOC_META[type].isSale;
  const user = await currentUser();
  const [contacts, items, accounts, rates, rateKinds, projects, tracking, currencies, company, seq, defAcc, prefColunas, temas] = await Promise.all([
    prisma.contact.findMany({ where: { archived: false, ...(isSale ? { isCustomer: true } : { isSupplier: true }) }, orderBy: { name: "asc" }, select: { id: true, name: true, paymentTerms: true } }),
    prisma.item.findMany({ where: { active: true }, orderBy: { code: "asc" } }),
    prisma.account.findMany({
      where: {
        archived: false,
        type: { in: isSale ? ["REVENUE", "OTHER_INCOME"] : ["DIRECT_COST", "EXPENSE", "FIXED_ASSET", "CURRENT_ASSET"] },
        // spec 13: 1.1.20 (Impostos a recuperar) recebe as linhas de crédito da conta a pagar da NF-e
        OR: [{ systemKey: null }, { systemKey: { in: ["EXPENSE_REBILL", ...(isSale ? [] : ["TAX_RECOVERABLE"])] } }],
      },
      orderBy: { code: "asc" },
    }),
    loadTaxRates(),
    prisma.taxRate.findMany({ where: { archived: false }, select: { id: true, kind: true, systemKey: true } }),
    prisma.project.findMany({ where: { status: { not: "CLOSED" } }, orderBy: { name: "asc" } }),
    categoriasAtivas(),
    prisma.currency.findMany({ where: { enabled: true } }),
    prisma.company.findFirst(),
    prisma.sequence.findUnique({ where: { type: DOC_META[type].seq } }),
    prisma.account.findUnique({ where: { code: isSale ? "4.1.01" : "6.1.99" } }),
    prisma.userPreference.findUnique({ where: { userId_key: { userId: user.id, key: CHAVE_COLUNAS_EDITOR } } }),
    prisma.documentTheme.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, isDefault: true } }),
  ]);
  // spec 07 [CP18]: clientes para o repasse de linhas faturáveis da conta a pagar
  const clientes = type === "BILL" ? await prisma.contact.findMany({ where: { archived: false, isCustomer: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }) : [];
  let colunasSalvas: unknown = null;
  try {
    colunasSalvas = prefColunas ? JSON.parse(prefColunas.value) : null;
  } catch {
    colunasSalvas = null;
  }
  const kinds = new Map(rateKinds.map((r) => [r.id, r.kind]));
  return {
    contacts,
    items: items.map((i) => ({
      id: i.id,
      code: i.code,
      name: i.name,
      description: i.description,
      price: (isSale ? i.salePrice : i.costPrice) ?? 0,
      accountId: isSale ? i.salesAccountId : i.purchaseAccountId,
      taxRateId: isSale ? i.taxRateId : null,
    })),
    accounts: accounts.map((a) => ({ id: a.id, code: a.code, name: a.name, taxRateId: a.taxRateId })),
    taxRates: rates.filter((r) => kinds.has(r.id)).map((r) => ({ ...r, kind: kinds.get(r.id)! })),
    // spec 13: alíquotas técnicas e conta (1.1.20) das linhas de crédito da NF-e
    creditoNFe: {
      aliquotas: rateKinds.filter((r) => r.systemKey?.startsWith("CREDITO_NFE_")).map((r) => r.id),
      conta: isSale ? null : (accounts.find((a) => a.systemKey === "TAX_RECOVERABLE")?.id ?? null),
    },
    projects: projects.map((p) => ({ id: p.id, name: p.name })),
    tracking: tracking.map((c) => ({ id: c.id, name: c.name, position: c.position, options: c.options.map((o) => ({ id: o.id, name: o.name })) })),
    currencies: currencies.map((c) => ({ code: c.code, name: c.name, rate: c.rate })),
    defaultTerms: company?.invoiceTerms ?? 15,
    nextNumber: seq ? formatSequence(seq.prefix, seq.next) : "",
    defaultAccountId: defAcc?.id ?? accounts[0]?.id ?? "",
    taxModeDefault: (company?.defaultTaxMode ?? "EXCLUSIVE") as EditorDoc["taxMode"],
    colunas: colunasVisiveis(colunasSalvas),
    temas,
    clientes,
  };
}

const text = (c: number) => (c / 100).toFixed(2).replace(".", ",");

// fiscal-reforma: textos exatos R1, R2 e R3 e rótulos dos estados por linha.
const REFORMA_BOTAO = "Calcular tributos da reforma";
const REFORMA_NAO_CALCULADO = "Tributos da reforma não calculados: a calculadora está fora do ar.";
const REFORMA_SIMULADO = "Valores simulados com alíquotas nominais informadas pela empresa.";
const ESTADO_REFORMA: Record<string, string> = {
  CALCULADO: "Calculado",
  CALCULO_SIMULADO: "Simulado",
  INCONSISTENCIA_ENTRADA: "Inconsistência de entrada",
  NAO_IMPLEMENTADO: "Não implementado",
  FALHA_TECNICA: "Falha técnica",
  SEM_CLASSIFICACAO: "Sem classificação",
};
const REFORMA_COM_VALOR = ["CALCULADO", "SIMULADO", "PARCIAL"];

/** Página "novo documento". */
export async function NewDocumentPage({
  type,
  contactId,
  projectId,
  itemId,
  sourceId,
  recurring = false,
}: {
  type: DocType;
  contactId?: string;
  projectId?: string;
  itemId?: string;
  /** Orçamento de origem: o editor abre com as linhas, o contato e a referência dele. */
  sourceId?: string;
  recurring?: boolean;
}) {
  await exigirEscrita(CRUMBS[type][1].href);
  const data = await editorData(type);
  const allowedTaxes = allowedTaxIds(data.taxRates, DOC_META[type].isSale);
  const item = itemId ? data.items.find((i) => i.id === itemId) : undefined;
  const hoje = today();
  const due = type === "PURCHASE_ORDER" ? null : addDays(hoje, type === "QUOTE" ? 30 : data.defaultTerms);
  const origem = sourceId ? await prisma.document.findUnique({ where: { id: sourceId }, include: { lines: { orderBy: { position: "asc" } }, contact: true } }) : null;
  if (origem && !data.contacts.some((c) => c.id === origem.contactId)) data.contacts.unshift({ id: origem.contact.id, name: origem.contact.name, paymentTerms: origem.contact.paymentTerms });
  // spec 13 [Z1, C4]: fatura nova do orçamento não traz a linha de repasse; orçamento só de repasse é recusado
  let linhasOrigem = origem?.lines ?? [];
  let avisoRepasse = "";
  if (origem && type === "INVOICE") {
    try {
      const r = await linhasDaOrigemParaFatura(origem.id);
      linhasOrigem = r.linhas;
      avisoRepasse = r.aviso;
    } catch (e) {
      return (
        <>
          <PageHeader crumbs={CRUMBS[type]} title="Nova fatura" />
          <Page className="space-y-4">
            <Alert tone="danger">{e instanceof Error ? e.message : "Este orçamento não vira fatura."}</Alert>
            <Link href={`/vendas/orcamentos/${origem.id}`} className="link text-[13px]">
              Voltar ao orçamento {origem.number}
            </Link>
          </Page>
        </>
      );
    }
  }
  const doc: EditorDoc = {
    sourceId: origem?.id,
    themeId: origem?.themeId ?? "",
    contactId: origem?.contactId ?? contactId ?? "",
    issueDate: toInput(hoje),
    dueDate: due ? toInput(due) : "",
    reference: origem?.number ?? "",
    taxMode: (origem?.taxMode as EditorDoc["taxMode"]) ?? data.taxModeDefault,
    currency: origem?.currency ?? "BRL",
    recurring,
    frequency: "MENSAL",
    projectId: origem?.projectId ?? projectId ?? "",
    terms: origem?.terms ?? "",
    lines: linhasOrigem.length
      ? linhasOrigem.map((l) => ({
          itemId: l.itemId ?? "",
          description: l.description,
          quantity: String(l.quantity).replace(".", ","),
          unitPrice: text(l.unitPrice),
          discountPct: l.discountPct ? String(l.discountPct).replace(".", ",") : "",
          accountId: l.accountId ?? data.defaultAccountId,
          taxRateId: l.taxRateId ?? "",
          projectId: l.projectId ?? "",
          costCenter: l.costCenter,
          tracking1Id: l.tracking1Id ?? "",
          tracking2Id: l.tracking2Id ?? "",
          repasseOrigem: l.repasseOrigem,
        }))
      : [
      {
        itemId: "",
        description: "",
        quantity: "1",
        unitPrice: "",
        discountPct: "",
        accountId: data.defaultAccountId,
        taxRateId: defaultTaxFor(data.defaultAccountId, data.accounts, allowedTaxes),
        projectId: "",
        costCenter: "",
        tracking1Id: "",
        tracking2Id: "",
        ...(item ? lineFromItem(item, data.defaultAccountId, data.accounts, allowedTaxes) : {}),
      },
    ],
  };
  return (
    <>
      <PageHeader crumbs={CRUMBS[type]} title={`Nov${type === "QUOTE" || type === "PURCHASE_ORDER" ? "o" : "a"} ${DOC_META[type].label.toLowerCase()}`} />
      <Page className="space-y-4">
        <AvisoFaturaveis type={type} contactId={doc.contactId} />
        {avisoRepasse && <Alert tone="warning">{avisoRepasse}</Alert>}
        <DocumentEditor type={type} doc={doc} {...data} action={salvarDocumento} cancelHref={CRUMBS[type][1].href} />
      </Page>
    </>
  );
}

/** Página de um documento: editor se ainda editável, visualização caso contrário. `editar` abre o editor de documento aprovado [V25]. */
export async function DocumentPage({ id, expected, editar = false }: { id: string; expected: DocType[]; editar?: boolean }) {
  const user = await currentUser();
  const write = canWrite(user.role);
  const doc = await prisma.document.findUnique({
    where: { id },
    include: {
      contact: true,
      lines: { orderBy: { position: "asc" }, include: { item: true, taxRate: { include: { components: true } } } },
      payments: { include: { bankAccount: { include: { account: true } }, batch: true }, orderBy: { date: "asc" } },
      history: { orderBy: { at: "desc" } },
      project: true,
    },
  });
  if (!doc || !expected.includes(doc.type as DocType)) notFound();
  const type = doc.type as DocType;
  const meta = DOC_META[type];
  const hoje = today();
  const st = displayStatus(doc, hoje);
  const statusKind = type;
  const editandoAprovada = write && editar && meta.posts && ["AUTHORISED", "PAID"].includes(doc.status) && !doc.depositForId;
  const editable = (write && isEditable(type, doc.status)) || editandoAprovada;
  const source = doc.sourceId ? await prisma.document.findUnique({ where: { id: doc.sourceId } }) : null;
  const derived = await prisma.document.findMany({ where: { sourceId: doc.id } });
  const [sinais, sinalDe] = await Promise.all([
    prisma.document.findMany({ where: { depositForId: doc.id }, orderBy: { number: "asc" } }),
    doc.depositForId ? prisma.document.findUnique({ where: { id: doc.depositForId } }) : null,
  ]);
  // fiscal-reforma: botão R1 com a reforma ativa, para quem grava, em qualquer status menos VOIDED
  const reformaAtiva = (await prisma.company.findFirst({ select: { reformaAtiva: true } }))?.reformaAtiva ?? false;
  const podeReforma = write && reformaAtiva && (TIPOS_REFORMA as readonly string[]).includes(type) && doc.status !== "VOIDED";

  const actions = (
    <>
      <Button asChild variant="outline">
        <a href={`/api/documentos/${doc.id}/pdf`} target="_blank" rel="noreferrer">
          <FileDown /> PDF
        </a>
      </Button>
      {podeReforma && (
        <ActionButton action={calcularReformaDocumento} fields={{ id: doc.id }} variant="outline">
          {REFORMA_BOTAO}
        </ActionButton>
      )}
      {write && <CopiarPara doc={doc} />}
      {write && doc.recurring && <Recorrencia doc={doc} />}
      {write && <PedirSinal doc={doc} />}
      {write && <AcoesPedido doc={doc} />}
      {write && meta.posts && ["AUTHORISED", "PAID"].includes(doc.status) && !editar && !doc.depositForId && (
        <Button asChild variant="outline">
          <Link href={`${meta.base}/${doc.id}?editar=1`}>Editar</Link>
        </Button>
      )}
      {write && type === "QUOTE" && doc.status === "SENT" && (
        <>
          <ActionButton action={statusOrcamento} fields={{ id: doc.id, status: "DECLINED" }}>
            Recusado
          </ActionButton>
          <ActionButton action={statusOrcamento} fields={{ id: doc.id, status: "ACCEPTED" }}>
            Aceito
          </ActionButton>
        </>
      )}
      {write && type === "QUOTE" && ["ACCEPTED", "DECLINED"].includes(doc.status) && (
        <ActionButton action={statusOrcamento} fields={{ id: doc.id, status: "SENT" }} confirm="Reabrir este orçamento? Ele volta para Enviado.">
          Reabrir
        </ActionButton>
      )}
      {write && type === "QUOTE" && doc.status === "ACCEPTED" && (
        <Button asChild variant="outline">
          <Link href={`/vendas/faturas/nova?orcamento=${doc.id}&recorrente=1`}>Criar fatura recorrente</Link>
        </Button>
      )}
      {write && type === "QUOTE" && ["ACCEPTED", "SENT", "DRAFT"].includes(doc.status) && (
        <ActionButton action={converterDocumento} fields={{ id: doc.id, to: "INVOICE" }} variant="default">
          Converter em fatura
        </ActionButton>
      )}
      {write && type === "PURCHASE_ORDER" && doc.status === "AUTHORISED" && (
        <ActionButton action={converterDocumento} fields={{ id: doc.id, to: "BILL" }} variant="default">
          Gerar conta a pagar
        </ActionButton>
      )}
      {write && <EnviarDocumento doc={doc} />}
      {write && doc.status === "AUTHORISED" && doc.amountPaid === 0 && type !== "QUOTE" && (
        <ActionButton action={anularDocumento} fields={{ id: doc.id }} variant="ghost" confirm="Anular este documento? O lançamento sai do razão.">
          Anular
        </ActionButton>
      )}
      {write && ["DRAFT", "SUBMITTED"].includes(doc.status) && (
        <ActionButton action={excluirRascunho} fields={{ id: doc.id }} variant="ghost" confirm="Excluir este rascunho? O número não será reutilizado.">
          Excluir
        </ActionButton>
      )}
    </>
  );

  const header = (
    <PageHeader
      crumbs={CRUMBS[type]}
      title={`${editable ? "Editar " + meta.label.toLowerCase() : meta.label} ${doc.number}`}
      badge={<StatusBadge kind={statusKind} status={st} />}
      actions={actions}
      sub={
        <span className="flex flex-wrap gap-x-4">
          <span>
            {meta.isSale ? "Cliente" : "Fornecedor"}:{" "}
            <Link href={`/contatos/${doc.contactId}`} className="link">
              {doc.contact.name}
            </Link>
          </span>
          {source && (
            <span>
              Origem:{" "}
              <Link href={`${DOC_META[source.type as DocType].base}/${source.id}`} className="link">
                {source.number}
              </Link>
            </span>
          )}
          {derived.map((d) => (
            <span key={d.id}>
              Gerou:{" "}
              <Link href={`${DOC_META[d.type as DocType].base}/${d.id}`} className="link">
                {d.number}
              </Link>
            </span>
          ))}
          {doc.recurring && (
            <span>
              Recorrente ({ehFrequencia(doc.frequency) ? ROTULO_FREQUENCIA[doc.frequency].toLowerCase() : "mensal"}
              {doc.recurringPaused ? ", pausada" : doc.nextRunDate ? `, próxima em ${formatDate(doc.nextRunDate)}` : ", encerrada"})
            </span>
          )}
          {sinalDe && (
            <span>
              Sinal de:{" "}
              <Link href={`${DOC_META[sinalDe.type as DocType].base}/${sinalDe.id}`} className="link">
                {sinalDe.number}
              </Link>
            </span>
          )}
          {sinais.length > 0 && (
            <span>
              Sinais:{" "}
              {sinais.map((s, i) => (
                <span key={s.id}>
                  {i > 0 && ", "}
                  <Link href={`/vendas/faturas/${s.id}`} className="link">
                    {s.number}
                  </Link>{" "}
                  ({s.status === "PAID" ? "pago" : s.status === "VOIDED" ? "anulado" : `devido ${formatBRL(s.amountDue)}`})
                </span>
              ))}
            </span>
          )}
          {doc.generatedFromId && (
            <span>
              Gerada por:{" "}
              <Link href={`${meta.base}/${doc.generatedFromId}`} className="link">
                recorrência
              </Link>
            </span>
          )}
        </span>
      }
    />
  );

  const history = (
    <Card>
      <CardHeader title="Histórico e notas" />
      <CardBody>
        {write && (
          <ActionForm action={adicionarNota} resetOnOk className="mb-4 flex gap-2">
            <input type="hidden" name="id" value={doc.id} />
            <Input name="text" placeholder="Adicionar uma nota ao histórico" />
            <Submit variant="outline">Adicionar nota</Submit>
          </ActionForm>
        )}
        <ol className="space-y-2">
          {doc.history.map((h) => (
            <li key={h.id} className="flex flex-col gap-0.5 text-[13px] sm:flex-row sm:gap-3">
              <span className="shrink-0 tabular-nums text-slate-500 sm:w-[140px]">{h.at.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" })}</span>
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <span className="font-medium text-slate-800">{h.action}</span>
                {h.detail && <span className="text-slate-600"> — {h.detail}</span>}
                <span className="text-slate-400"> · {h.userName}</span>
              </span>
            </li>
          ))}
        </ol>
      </CardBody>
    </Card>
  );

  // fiscal-reforma: o card "Tributos da reforma" aparece na edição e na visualização (documento
  // aprovado, pago ou leitura); os botões de ação ficam fora dele, no cabeçalho.
  const cardReforma =
    doc.reformaEstado !== "" ? (
      <Card>
        <CardHeader title="Tributos da reforma" />
        <CardBody className="space-y-3 text-[13px]">
          {doc.reformaEstado === "NAO_CALCULADO" && <Alert tone="danger">{REFORMA_NAO_CALCULADO}</Alert>}
          {doc.reformaEstado === "SIMULADO" && (
            <Alert tone="warning">
              <span className="mr-1 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">Simulado</span>
              {REFORMA_SIMULADO}
            </Alert>
          )}
          {REFORMA_COM_VALOR.includes(doc.reformaEstado) && (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead className="border-b bg-slate-50">
                    <tr>
                      <th className="th">Descrição</th>
                      <th className="th">Situação</th>
                      <th className="th text-right">CBS</th>
                      <th className="th text-right">IBS</th>
                      <th className="th text-right">IS</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {doc.lines.map((l) => (
                      <tr key={l.id}>
                        <td className="td">{l.description}</td>
                        <td className="td text-slate-600">{ESTADO_REFORMA[l.reformaEstado] ?? l.reformaEstado}</td>
                        <td className="td num">{formatBRL(l.vCBS)}</td>
                        <td className="td num">{formatBRL(l.vIBS)}</td>
                        <td className="td num">{formatBRL(l.vIS)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1 border-t pt-2">
                <span className="text-slate-600">
                  CBS <strong className="tabular-nums text-slate-800">{formatBRL(doc.reformaCBS)}</strong>
                </span>
                <span className="text-slate-600">
                  IBS <strong className="tabular-nums text-slate-800">{formatBRL(doc.reformaIBS)}</strong>
                </span>
                <span className="text-slate-600">
                  IS <strong className="tabular-nums text-slate-800">{formatBRL(doc.reformaIS)}</strong>
                </span>
                <span className="text-[12px] text-slate-500">
                  {doc.reformaVersao && `calculadora ${doc.reformaVersao}`}
                  {doc.reformaEm && `${doc.reformaVersao ? " · " : ""}calculado em ${formatDate(doc.reformaEm)}`}
                </span>
              </div>
            </>
          )}
        </CardBody>
      </Card>
    ) : null;

  if (editable) {
    const data = await editorData(type);
    const ed: EditorDoc = {
      id: doc.id,
      number: doc.number,
      contactId: doc.contactId,
      issueDate: toInput(doc.issueDate),
      dueDate: toInput(doc.dueDate),
      reference: doc.reference,
      taxMode: doc.taxMode as EditorDoc["taxMode"],
      currency: doc.currency,
      exchangeRate: doc.currency !== "BRL" && doc.exchangeRate !== 1 ? String(doc.exchangeRate).replace(".", ",") : "",
      recurring: doc.recurring,
      frequency: doc.frequency ?? "MENSAL",
      nextRunDate: toInput(doc.nextRunDate),
      endDate: toInput(doc.endDate),
      recurringAction: doc.recurringAction,
      recurringPaused: doc.recurringPaused,
      dueDays: doc.dueDays === null ? "" : String(doc.dueDays),
      themeId: doc.themeId ?? "",
      projectId: doc.projectId ?? "",
      terms: doc.terms,
      lines: doc.lines.map((l) => ({
        itemId: l.itemId ?? "",
        description: l.description,
        quantity: String(l.quantity).replace(".", ","),
        unitPrice: text(l.unitPrice),
        discountPct: l.discountPct ? String(l.discountPct).replace(".", ",") : "",
        accountId: l.accountId ?? data.defaultAccountId,
        taxRateId: l.taxRateId ?? "",
        projectId: l.projectId ?? "",
        costCenter: l.costCenter,
        tracking1Id: l.tracking1Id ?? "",
        tracking2Id: l.tracking2Id ?? "",
        billable: l.billable,
        billableContactId: l.billableContactId ?? "",
        repasseOrigem: l.repasseOrigem,
      })),
    };
    if (!data.contacts.find((c) => c.id === doc.contactId)) data.contacts.unshift({ id: doc.contact.id, name: doc.contact.name, paymentTerms: doc.contact.paymentTerms });
    return (
      <>
        {header}
        <Page className="space-y-4">
          {editandoAprovada && (
            <Alert tone="warning">
              Esta {meta.label.toLowerCase()} já foi aprovada. Ao salvar, o lançamento contábil é anulado e refeito no mesmo número e o estoque é ajustado pela diferença. Com pagamento, o novo total não pode ficar abaixo do valor pago. Datas de bloqueio valem para a data antiga e a nova.
            </Alert>
          )}
          <AprovadorExigido doc={doc} />
          <AvisoFaturaveis type={type} contactId={doc.contactId} />
          <DocumentEditor
            type={type}
            doc={ed}
            {...data}
            action={salvarDocumento}
            cancelHref={editandoAprovada ? `${meta.base}/${doc.id}` : CRUMBS[type][1].href}
            modo={editandoAprovada ? "aprovada" : "normal"}
            daNFe={!!doc.nfeKey}
          />
        {cardReforma}

        <DataPlanejada doc={doc} write={write} />
          <Anexos ownerType="Document" ownerId={doc.id} write={write} />
          {history}
        </Page>
      </>
    );
  }

  // ---------- Visualização ----------
  const banks = await bankAccountsForSelect();
  const taxes = new Map<string, number>();
  doc.lines.forEach((l) => {
    const comps = l.taxRate?.components ?? [];
    const r = comps.reduce((s, c) => s + c.rate, 0);
    comps.forEach((c) => {
      const k = `${c.name} ${c.rate.toLocaleString("pt-BR")}%`;
      const part = r ? Math.round((l.taxAmount * c.rate) / r) : 0;
      taxes.set(k, (taxes.get(k) ?? 0) + part);
    });
  });
  const openInvoices =
    type === "CREDIT_NOTE" && doc.status === "AUTHORISED"
      ? await prisma.document.findMany({ where: { type: "INVOICE", contactId: doc.contactId, status: "AUTHORISED", amountDue: { gt: 0 } } })
      : [];
  const [lineAccs, lineProjs] = await Promise.all([
    prisma.account.findMany({ where: { id: { in: doc.lines.map((l) => l.accountId).filter((x): x is string => !!x) } } }),
    prisma.project.findMany({ where: { id: { in: doc.lines.map((l) => l.projectId).filter((x): x is string => !!x) } } }),
  ]);
  const accMap = new Map(lineAccs.map((a) => [a.id, a]));
  const projMap = new Map(lineProjs.map((a) => [a.id, a]));
  const canPay = write && doc.status === "AUTHORISED" && doc.amountDue > 0 && (type === "INVOICE" || type === "BILL" || type === "CREDIT_NOTE");
  const cotacaoAtual = doc.currency !== "BRL" ? (await prisma.currency.findUnique({ where: { code: doc.currency } }))?.rate : undefined;

  return (
    <>
      {header}
      <Page narrow className="space-y-4">
        <div className="card">
          <div className="flex items-center justify-between border-b px-5 py-2.5 text-[12.5px] text-slate-600">
            <StatusBadge kind={statusKind} status={st} />
            <span>{doc.taxMode === "INCLUSIVE" ? "Valores com imposto incluso" : doc.taxMode === "NONE" ? "Sem impostos" : "Valores com imposto por fora"}</span>
          </div>
          <div className="grid gap-4 px-5 py-4 text-[13px] sm:grid-cols-5">
            <div>
              <p className="text-[11.5px] font-semibold uppercase text-slate-500">{meta.isSale ? "Para" : "De"}</p>
              <Link href={`/contatos/${doc.contactId}`} className="link">
                {doc.contact.name}
              </Link>
              <p className="text-slate-500">{[doc.contact.billingStreet, doc.contact.billingCity].filter(Boolean).join(", ") || "Sem endereço"}</p>
            </div>
            <div>
              <p className="text-[11.5px] font-semibold uppercase text-slate-500">Emissão</p>
              <p className="tabular-nums">{formatDate(doc.issueDate)}</p>
            </div>
            <div>
              <p className="text-[11.5px] font-semibold uppercase text-slate-500">{type === "QUOTE" ? "Validade" : type === "PURCHASE_ORDER" ? "Entrega" : "Vencimento"}</p>
              <p className={`tabular-nums ${st === "OVERDUE" ? "font-medium text-rose-700" : ""}`}>{formatDate(doc.dueDate) || "—"}</p>
            </div>
            <div>
              <p className="text-[11.5px] font-semibold uppercase text-slate-500">Referência</p>
              <p>{doc.reference || "—"}</p>
            </div>
            <div className="text-right">
              <p className="text-[11.5px] font-semibold uppercase text-slate-500">Total</p>
              <ValorEmMoeda cents={doc.total} moeda={doc.currency} taxa={doc.exchangeRate} className="block text-lg font-semibold tabular-nums" />
            </div>
          </div>
          <div className="overflow-x-auto px-5">
            <table className="w-full text-[13px]">
              <thead className="border-y bg-slate-50">
                <tr>
                  <th className="th">Item</th>
                  <th className="th">Descrição</th>
                  <th className="th text-right">Qtd.</th>
                  <th className="th text-right">Preço</th>
                  <th className="th text-right">Desc.</th>
                  <th className="th">Conta</th>
                  <th className="th">Alíquota</th>
                  <th className="th text-right">Imposto</th>
                  <th className="th">Projeto</th>
                  <th className="th text-right">Valor</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {doc.lines.map((l) => {
                  const acc = l.accountId ? accMap.get(l.accountId) : null;
                  const proj = l.projectId ? projMap.get(l.projectId) : null;
                  return (
                    <tr key={l.id}>
                      <td className="td text-slate-500">{l.item?.code ?? ""}</td>
                      <td className="td whitespace-pre-line">{l.description}</td>
                      <td className="td num">{l.quantity.toLocaleString("pt-BR")}</td>
                      <td className="td num">{formatBRL(l.unitPrice)}</td>
                      <td className="td num">{l.discountPct ? `${l.discountPct.toLocaleString("pt-BR")}%` : ""}</td>
                      <td className="td text-slate-600">{acc ? `${acc.code} · ${acc.name}` : ""}</td>
                      <td className="td text-slate-600">{l.taxRate?.name ?? "Sem imposto"}</td>
                      <td className="td num">{formatBRL(l.taxAmount)}</td>
                      <td className="td text-slate-600">{proj?.name ?? ""}</td>
                      <td className="td num font-medium">{formatBRL(l.lineAmount)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex justify-end px-5 py-4">
            <div className="w-full max-w-sm text-[13px]">
              <div className="flex justify-between py-1">
                <span className="text-slate-600">Subtotal</span>
                <span className="tabular-nums">{formatBRL(doc.subtotal)}</span>
              </div>
              {[...taxes.entries()].map(([k, v]) => (
                <div key={k} className="flex justify-between py-0.5 pl-3 text-[12.5px] text-slate-500">
                  <span>
                    {doc.taxMode === "INCLUSIVE" ? "Inclui" : "Mais"} {k}
                  </span>
                  <span className="tabular-nums">{formatBRL(v)}</span>
                </div>
              ))}
              <div className="mt-2 flex justify-between border-y-[3px] border-double border-slate-300 py-2 text-lg font-semibold">
                <span>Total</span>
                <ValorEmMoeda cents={doc.total} moeda={doc.currency} taxa={doc.exchangeRate} className="text-right tabular-nums" />
              </div>
              {(type === "INVOICE" || type === "BILL" || type === "CREDIT_NOTE") && doc.status !== "DRAFT" && (
                <>
                  <div className="flex justify-between py-1 text-slate-600">
                    <span>{type === "CREDIT_NOTE" ? "Utilizado" : "Pago"}</span>
                    <span className="tabular-nums">{formatBRL(doc.amountPaid)}</span>
                  </div>
                  <div className="flex justify-between py-1 font-semibold">
                    <span>{type === "CREDIT_NOTE" ? "Saldo do crédito" : "Saldo devido"}</span>
                    <ValorEmMoeda cents={doc.amountDue} moeda={doc.currency} taxa={doc.exchangeRate} className="text-right tabular-nums" />
                  </div>
                </>
              )}
            </div>
          </div>
          {doc.terms && <p className="border-t px-5 py-3 text-[12.5px] text-slate-600">{doc.terms}</p>}
          {observacaoDoRateio(doc) && <p className="border-t px-5 py-2 text-[12px] text-slate-500">{observacaoDoRateio(doc)}</p>}
        </div>

        <DataPlanejada doc={doc} write={write} />
        {cardReforma}
        {doc.payments.length > 0 && (
          <Card>
            <CardHeader title="Pagamentos" />
            <CardBody className="px-0 pb-1">
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead className="border-y bg-slate-50">
                    <tr>
                      <th className="th">Data</th>
                      <th className="th">Conta</th>
                      <th className="th">Referência</th>
                      <th className="th text-right">Valor</th>
                      <th className="th" />
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {doc.payments.map((p) => (
                      <tr key={p.id}>
                        <td className="td tabular-nums">{formatDate(p.date)}</td>
                        <td className="td">{p.bankAccount.account.name}</td>
                        <td className="td text-slate-600">
                          {p.reference}
                          {p.batch && (
                            <Link href={`/compras/pagamentos-em-lote/${p.batch.id}`} className="link ml-1">
                              {p.batch.number}
                            </Link>
                          )}
                        </td>
                        <td className="td num">{formatBRL(p.amount)}</td>
                        <td className="td text-right">
                          {write && type === "BILL" && <EnviarComprovante paymentId={p.id} />}
                          {write && !p.batch && (
                            <ActionButton action={estornarPagamento} fields={{ id: p.id }} size="sm" variant="ghost" confirm="Estornar este pagamento? O lançamento é anulado e o saldo volta a ficar devido.">
                              Estornar
                            </ActionButton>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardBody>
          </Card>
        )}

        {canPay && (
          <Card className="bg-slate-50/60">
            <CardHeader title={type === "CREDIT_NOTE" ? "Registrar reembolso" : "Registrar pagamento"} />
            <CardBody>
              <ActionForm action={registrarPagamento} className={`grid items-end gap-3 ${doc.currency !== "BRL" ? "sm:grid-cols-[140px_130px_160px_1fr_1fr_auto]" : "sm:grid-cols-[140px_160px_1fr_1fr_auto]"}`}>
                <input type="hidden" name="id" value={doc.id} />
                <label>
                  <span className="field-label">Valor pago</span>
                  <Input name="amount" defaultValue={text(doc.amountDue)} className="text-right" />
                </label>
                {doc.currency !== "BRL" && (
                  <label>
                    <span className="field-label">Cotação do dia</span>
                    <Input name="exchangeRate" defaultValue={String(cotacaoAtual ?? doc.exchangeRate).replace(".", ",")} inputMode="decimal" className="text-right" required />
                  </label>
                )}
                <label>
                  <span className="field-label">Data do pagamento</span>
                  <Input type="date" name="date" defaultValue={toInput(hoje)} />
                </label>
                <label>
                  <span className="field-label">{meta.isSale && type !== "CREDIT_NOTE" ? "Recebido em" : "Pago com"}</span>
                  <Select name="bankAccountId" defaultValue={banks[0]?.id}>
                    {banks.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </Select>
                </label>
                <label>
                  <span className="field-label">Referência</span>
                  <Input name="reference" placeholder="PIX, TED, boleto…" />
                </label>
                <Submit>Registrar pagamento</Submit>
                {(type === "INVOICE" || type === "BILL") && doc.currency === "BRL" && (
                  <label className="flex items-center gap-2 text-[12.5px] text-slate-600 sm:col-span-full">
                    <input type="checkbox" name="excedenteComoCredito" className="size-4 accent-brand-700" /> Se o valor passar do saldo devido, registrar o excedente como crédito do contato
                  </label>
                )}
              </ActionForm>
            </CardBody>
          </Card>
        )}

        <UsarCredito doc={doc} write={write} />
        {write && openInvoices.length > 0 && (
          <Card>
            <CardHeader title="Aplicar crédito em fatura" />
            <CardBody>
              <ActionForm action={aplicarCredito} className="grid items-end gap-3 sm:grid-cols-[1fr_160px_auto]">
                <input type="hidden" name="id" value={doc.id} />
                <label>
                  <span className="field-label">Fatura em aberto</span>
                  <Select name="invoiceId">
                    {openInvoices.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.number} · devido {formatBRL(i.amountDue)}
                      </option>
                    ))}
                  </Select>
                </label>
                <label>
                  <span className="field-label">Valor</span>
                  <Input name="amount" defaultValue={text(Math.min(doc.amountDue, openInvoices[0].amountDue))} className="text-right" />
                </label>
                <Submit>Aplicar</Submit>
              </ActionForm>
            </CardBody>
          </Card>
        )}

        <BoletoDaFatura doc={doc} write={write} />
        <LinkPublico doc={doc} write={write} />
        <Anexos ownerType="Document" ownerId={doc.id} write={write} />
        {history}
        <p className="flex items-center gap-1.5 text-[12px] text-slate-500 no-print">
          <Printer className="size-3.5" /> Use o botão PDF para imprimir ou enviar o documento.
        </p>
      </Page>
    </>
  );
}

