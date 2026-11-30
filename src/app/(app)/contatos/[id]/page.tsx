import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronRight, ExternalLink, Mail, MapPin, Phone, Smartphone, Printer, Truck, User } from "lucide-react";
import { prisma } from "@/lib/db";
import { currentUser, canWrite } from "@/lib/permissoes";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { addMonths, diffDays, formatDate, monthLabel, startOfMonth, today } from "@/lib/contabil/datas";
import { displayStatus } from "@/lib/contabil/status";
import { agingReport, AGING_BUCKETS } from "@/lib/contabil/vencimentos";
import { DOC_META } from "@/lib/servicos/documentos";
import { PageHeader, Page, Avatar, EmptyState } from "@/components/ui/misc";
import { Tabs } from "@/components/ui/tabs";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { MenuButton } from "@/components/ui/menus";
import { StatusBadge } from "@/components/ui/badge";
import { ActionForm, Submit } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { CashInOut } from "@/components/graficos/graficos";
import { notaContato } from "@/app/acoes/cadastros";
import { param, type SearchParams } from "@/lib/utils";
import type { DocType } from "@/lib/contabil/status";
import { montarLink, TIPOS_CHAVE_PIX, TIPOS_CONTA_BANCARIA } from "@/lib/contabil/contatos";

const TYPE_LABEL: Record<string, string> = { INVOICE: "Fatura", CREDIT_NOTE: "Nota de crédito", QUOTE: "Orçamento", BILL: "Conta a pagar", PURCHASE_ORDER: "Pedido de compra" };

export default async function Contato({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const aba = param(sp, "aba") || "atividade";
  const docTab = param(sp, "docs") || "todos";
  const user = await currentUser();
  const write = canWrite(user.role);
  const c = await prisma.contact.findUnique({ where: { id }, include: { noteEntries: { orderBy: { at: "desc" } }, contactGroup: { select: { id: true, name: true } } } });
  if (!c) notFound();
  const hoje = today();
  const links = (await prisma.contactLink.findMany({ orderBy: { name: "asc" } })).map((l) => ({ id: l.id, name: l.name, href: montarLink(l.urlTemplate, c) })).filter((l): l is { id: string; name: string; href: string } => !!l.href);
  const docs = await prisma.document.findMany({ where: { contactId: id }, orderBy: [{ issueDate: "desc" }, { number: "desc" }], include: { payments: true } });
  const owed = docs.filter((d) => d.type === "INVOICE" && d.status === "AUTHORISED").reduce((a, d) => a + d.amountDue, 0) - docs.filter((d) => d.type === "CREDIT_NOTE" && d.status === "AUTHORISED").reduce((a, d) => a + d.amountDue, 0);
  const toPay = docs.filter((d) => d.type === "BILL" && d.status === "AUTHORISED").reduce((a, d) => a + d.amountDue, 0);
  const person = [c.personFirstName, c.personLastName].filter(Boolean).join(" ");
  const billing = [c.billingStreet, c.billingCity, c.billingState, c.billingZip].filter(Boolean).join(", ");

  // Entradas e saídas com o contato nos últimos 12 meses (pagamentos)
  const m0 = startOfMonth(addMonths(hoje, -11));
  const months = Array.from({ length: 12 }, (_, i) => ({ d: addMonths(m0, i), entradas: 0, saidas: 0 }));
  for (const d of docs)
    for (const p of d.payments) {
      if (p.date < m0) continue;
      const idx = (p.date.getUTCFullYear() - m0.getUTCFullYear()) * 12 + p.date.getUTCMonth() - m0.getUTCMonth();
      if (!months[idx]) continue;
      if (d.type === "INVOICE") months[idx].entradas += p.amount / 100;
      else months[idx].saidas += p.amount / 100;
    }
  const hasCash = months.some((m) => m.entradas || m.saidas);

  const filtered = docs.filter((d) => docTab === "todos" || (docTab === "faturas" && (d.type === "INVOICE" || d.type === "CREDIT_NOTE")) || (docTab === "orcamentos" && d.type === "QUOTE") || (docTab === "contas" && d.type === "BILL") || (docTab === "pedidos" && d.type === "PURCHASE_ORDER"));

  const base = `/contatos/${id}`;
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Contatos", href: "/contatos" }]}
        title={
          <span className="flex items-center gap-2">
            <Avatar name={c.name} /> {c.name}
          </span>
        }
        badge={c.archived ? <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11.5px] text-slate-600">Arquivado</span> : undefined}
        sub={
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-600">
            {person && (
              <span className="flex items-center gap-1">
                <User className="size-3.5" /> {person}
              </span>
            )}
            {c.email && (
              <a href={`mailto:${c.email}`} className="flex items-center gap-1 underline">
                <Mail className="size-3.5" /> {c.email}
              </a>
            )}
            {c.phone && (
              <span className="flex items-center gap-1">
                <Phone className="size-3.5" /> {c.phone}
              </span>
            )}
            {billing && (
              <span className="flex items-center gap-1">
                <MapPin className="size-3.5" /> {billing}
              </span>
            )}
          </span>
        }
        actions={
          (write || links.length > 0) && (
            <>
              {links.map((l) => (
                <Button key={l.id} asChild variant="ghost" size="sm">
                  <a href={l.href} target="_blank" rel="noopener noreferrer" title={`Abrir ${l.name} em outra aba`}>
                    <ExternalLink /> {l.name}
                  </a>
                </Button>
              ))}
              {write && (
                <>
                  <Button asChild variant="outline">
                    <Link href={`${base}/editar`}>Editar</Link>
                  </Button>
                  <MenuButton
                    label="Novo"
                    variant="default"
                    items={[
                      ...(c.isCustomer
                        ? [
                            { label: "Fatura", href: `/vendas/faturas/nova?contato=${id}` },
                            { label: "Orçamento", href: `/vendas/orcamentos/novo?contato=${id}` },
                            { label: "Nota de crédito", href: `/vendas/faturas/nova?tipo=nota&contato=${id}` },
                          ]
                        : []),
                      ...(c.isSupplier
                        ? [
                            { label: "Conta a pagar", href: `/compras/contas/nova?contato=${id}` },
                            { label: "Pedido de compra", href: `/compras/pedidos/novo?contato=${id}` },
                          ]
                        : []),
                    ]}
                  />
                </>
              )}
            </>
          )
        }
      >
        <Tabs
          active={aba}
          items={[
            { key: "atividade", label: "Atividade", href: `${base}?aba=atividade` },
            { key: "dados", label: "Dados de contato", href: `${base}?aba=dados` },
            { key: "financeiro", label: "Financeiro", href: `${base}?aba=financeiro` },
            { key: "creditos", label: "Créditos", href: `${base}/creditos` }, // spec 07 [X09]
          ]}
        />
      </PageHeader>

      {aba === "atividade" && (
        <Page className="grid gap-4 lg:grid-cols-[230px_1fr]">
          <div className="card h-fit divide-y">
            <Link href={`/vendas/faturas?q=${encodeURIComponent(c.name)}`} className="block px-4 py-3 hover:bg-slate-50">
              <span className="flex items-center gap-1 text-[12.5px] font-medium text-slate-700">
                Faturas a receber <ChevronRight className="size-3.5" />
              </span>
              <span className="text-[22px] font-semibold tabular-nums text-brand-800">{formatBRL(owed)}</span>
            </Link>
            <Link href={`/compras/contas?q=${encodeURIComponent(c.name)}`} className="block px-4 py-3 hover:bg-slate-50">
              <span className="flex items-center gap-1 text-[12.5px] font-medium text-slate-700">
                Contas a pagar <ChevronRight className="size-3.5" />
              </span>
              <span className="text-[22px] font-semibold tabular-nums text-brand-800">{formatBRL(toPay)}</span>
            </Link>
          </div>
          <div className="min-w-0 space-y-4">
            <div className="card px-4 py-3">
              {hasCash ? (
                <CashInOut data={months.map((m) => ({ mes: monthLabel(m.d), entradas: m.entradas, saidas: m.saidas }))} height={150} />
              ) : (
                <p className="py-6 text-center text-slate-500">Sem entradas ou saídas nos últimos 12 meses</p>
              )}
            </div>
            <div className="card">
              <div className="border-b px-3">
                <Tabs
                  active={docTab}
                  items={[
                    { key: "todos", label: "Todos", href: `${base}?docs=todos` },
                    { key: "faturas", label: "Faturas", href: `${base}?docs=faturas` },
                    { key: "orcamentos", label: "Orçamentos", href: `${base}?docs=orcamentos` },
                    { key: "contas", label: "Contas a pagar", href: `${base}?docs=contas` },
                    { key: "pedidos", label: "Pedidos", href: `${base}?docs=pedidos` },
                  ]}
                />
              </div>
              {filtered.length === 0 ? (
                <EmptyState title="Nenhum documento" />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[13px]">
                    <thead className="border-b bg-slate-50/80">
                      <tr>
                        <th className="th">Tipo</th>
                        <th className="th">Número</th>
                        <th className="th">Referência</th>
                        <th className="th">Emissão</th>
                        <th className="th">Pago em</th>
                        <th className="th text-right">Devido</th>
                        <th className="th text-right">Total</th>
                        <th className="th">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filtered.map((d) => (
                        <tr key={d.id} className="hover:bg-slate-50/70">
                          <td className="td">
                            <Link href={`${DOC_META[d.type as DocType].base}/${d.id}`} className="font-semibold text-slate-800 underline-offset-2 hover:underline">
                              {TYPE_LABEL[d.type]}
                            </Link>
                          </td>
                          <td className="td">{d.number}</td>
                          <td className="td text-slate-600">{d.reference}</td>
                          <td className="td tabular-nums">{formatDate(d.issueDate)}</td>
                          <td className="td tabular-nums">{d.status === "PAID" && d.payments.length ? formatDate(d.payments[d.payments.length - 1].date) : ""}</td>
                          <td className="td num">{["INVOICE", "BILL", "CREDIT_NOTE"].includes(d.type) && d.status === "AUTHORISED" ? formatBRL(d.amountDue) : ""}</td>
                          <td className="td num">{formatBRL(d.total)}</td>
                          <td className="td">
                            <StatusBadge kind={d.type} status={displayStatus(d, hoje)} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="border-t px-4 py-2 text-[12px] text-slate-500">Mostrando {filtered.length} itens</p>
            </div>
            <Notes id={id} notes={c.noteEntries} write={write} />
          </div>
        </Page>
      )}

      {aba === "dados" && (
        <Page narrow className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <Card>
              <CardHeader title="Pessoa principal" />
              <CardBody>
                {person ? (
                  <div className="flex items-center gap-3">
                    <Avatar name={person} className="size-9 rounded-full" />
                    <div>
                      <p className="font-semibold text-slate-800">
                        {person}{" "}
                        <span className="ml-1 rounded border px-1 text-[11px] font-normal text-slate-500">{c.receivesEmail ? "Recebe e-mails" : "Não recebe e-mails"}</span>
                      </p>
                      {c.email && (
                        <a href={`mailto:${c.email}`} className="link text-[12.5px]">
                          {c.email}
                        </a>
                      )}
                    </div>
                  </div>
                ) : (
                  <p className="text-slate-500">Nenhuma pessoa cadastrada.</p>
                )}
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="Telefones e e-mail" />
              <CardBody className="space-y-3">
                {[
                  [Printer, "Fax", c.fax],
                  [Phone, "Telefone", c.phone],
                  [Smartphone, "Celular", c.mobile],
                  [Mail, "E-mail", c.email],
                ].map(([Icon, label, value]) => {
                  const I = Icon as typeof Phone;
                  return value ? (
                    <div key={label as string} className="flex gap-3">
                      <I className="mt-0.5 size-4 text-slate-500" />
                      <div>
                        <p className="text-[11.5px] text-slate-500">{label as string}</p>
                        <p className="text-slate-800">{value as string}</p>
                      </div>
                    </div>
                  ) : null;
                })}
                {!c.fax && !c.phone && !c.mobile && !c.email && <p className="text-slate-500">Nenhum contato cadastrado.</p>}
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="Endereços" />
              <CardBody className="space-y-4">
                {[
                  [MapPin, "Endereço de cobrança", c.billingAttn, c.billingStreet, `${c.billingCity}${c.billingState ? " – " + c.billingState : ""} ${c.billingZip}`.trim()],
                  [Truck, "Endereço de entrega", c.deliveryAttn, c.deliveryStreet, `${c.deliveryCity}${c.deliveryState ? " – " + c.deliveryState : ""} ${c.deliveryZip}`.trim()],
                ].map(([Icon, label, attn, street, city]) => {
                  const I = Icon as typeof MapPin;
                  return street ? (
                    <div key={label as string} className="flex gap-3">
                      <I className="mt-0.5 size-4 text-slate-500" />
                      <div className="text-slate-800">
                        <p className="text-[11.5px] text-slate-500">{label as string}</p>
                        {attn && <p>{attn as string}</p>}
                        <p>{street as string}</p>
                        <p>{city as string}</p>
                        <p>Brasil</p>
                        <a className="link text-[12.5px]" target="_blank" rel="noreferrer" href={`https://www.openstreetmap.org/search?query=${encodeURIComponent(`${street} ${city}`)}`}>
                          Ver no mapa
                        </a>
                      </div>
                    </div>
                  ) : null;
                })}
                {!c.billingStreet && !c.deliveryStreet && <p className="text-slate-500">Nenhum endereço cadastrado.</p>}
              </CardBody>
            </Card>
          </div>
          <Notes id={id} notes={c.noteEntries} write={write} />
        </Page>
      )}

      {aba === "financeiro" && <Financeiro contactId={id} c={c} docs={docs} hoje={hoje} />}
    </>
  );
}

function Notes({ id, notes, write }: { id: string; notes: { id: string; at: Date; userName: string; text: string }[]; write: boolean }) {
  return (
    <Card>
      <CardHeader title="Histórico e notas" />
      <CardBody>
        {write && (
          <ActionForm action={notaContato} resetOnOk className="mb-3 flex gap-2">
            <input type="hidden" name="id" value={id} />
            <Input name="text" placeholder="Adicionar nota sobre o contato" />
            <Submit variant="outline">Adicionar nota</Submit>
          </ActionForm>
        )}
        {notes.length === 0 ? (
          <p className="text-slate-500">Sem notas.</p>
        ) : (
          <ul className="space-y-2 text-[13px]">
            {notes.map((n) => (
              <li key={n.id} className="flex gap-3">
                <span className="w-[90px] shrink-0 tabular-nums text-slate-500">{formatDate(n.at)}</span>
                <span>
                  {n.text} <span className="text-slate-400">· {n.userName}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

type DadosBancarios = { bankCode: string; bankAgency: string; bankAccount: string; bankAccountType: string; pixKeyType: string; pixKey: string; directDebitAuthorized: boolean; directDebitDate: Date | null };

function Financeiro({
  c,
  docs,
  hoje,
}: {
  contactId: string;
  c: { name: string; document: string; paymentTerms: number | null; creditLimit: number | null; isCustomer: boolean; isSupplier: boolean; contactGroup: { id: string; name: string } | null; id: string } & DadosBancarios;
  docs: { type: string; status: string; total: number; amountDue: number; dueDate: Date | null; issueDate: Date; payments: { date: Date; amount: number }[] }[];
  hoje: Date;
}) {
  const year = hoje.getUTCFullYear();
  const inv = docs.filter((d) => d.type === "INVOICE" && ["AUTHORISED", "PAID"].includes(d.status));
  const bills = docs.filter((d) => d.type === "BILL" && ["AUTHORISED", "PAID"].includes(d.status));
  const soldYear = inv.filter((d) => d.issueDate.getUTCFullYear() === year).reduce((a, d) => a + d.total, 0);
  const boughtYear = bills.filter((d) => d.issueDate.getUTCFullYear() === year).reduce((a, d) => a + d.total, 0);
  const paidInv = inv.filter((d) => d.status === "PAID" && d.payments.length);
  const avgDays = paidInv.length ? Math.round(paidInv.reduce((a, d) => a + diffDays(d.payments[d.payments.length - 1].date, d.issueDate), 0) / paidInv.length) : null;
  const ar = agingReport(inv.filter((d) => d.status === "AUTHORISED").map((d) => ({ contactId: c.id, contactName: c.name, dueDate: d.dueDate, amount: d.amountDue })), hoje);
  const ap = agingReport(bills.filter((d) => d.status === "AUTHORISED").map((d) => ({ contactId: c.id, contactName: c.name, dueDate: d.dueDate, amount: d.amountDue })), hoje);
  const info: [string, string][] = [
    ["CPF/CNPJ", c.document || "—"],
    ["Tipo", [c.isCustomer && "Cliente", c.isSupplier && "Fornecedor"].filter(Boolean).join(" e ")],
    ["Grupo", c.contactGroup?.name ?? "—"],
    ["Prazo de pagamento", c.paymentTerms !== null ? `${c.paymentTerms} dias` : "Padrão da empresa"],
    ["Limite de crédito", c.creditLimit !== null ? formatBRL(c.creditLimit) : "Sem limite"],
  ];
  const banco: [string, string][] = [
    ["Banco", c.bankCode || "—"],
    ["Agência", c.bankAgency || "—"],
    ["Conta", c.bankAccount ? `${c.bankAccount}${c.bankAccountType ? ` (${TIPOS_CONTA_BANCARIA[c.bankAccountType as keyof typeof TIPOS_CONTA_BANCARIA] ?? c.bankAccountType})` : ""}` : "—"],
    ["Chave Pix", c.pixKey ? `${TIPOS_CHAVE_PIX[c.pixKeyType as keyof typeof TIPOS_CHAVE_PIX] ?? c.pixKeyType}: ${c.pixKey}` : "—"],
    ["Débito automático", c.directDebitAuthorized ? `Autorizado${c.directDebitDate ? ` em ${formatDate(c.directDebitDate)}` : ""}` : "Não autorizado"],
  ];
  return (
    <Page narrow className="space-y-4">
      <div className="grid gap-4 md:grid-cols-4">
        {[
          ["Vendido no ano", formatBRL(soldYear)],
          ["Comprado no ano", formatBRL(boughtYear)],
          ["Prazo médio de recebimento", avgDays === null ? "—" : `${avgDays} dias`],
          ["Saldo em aberto", formatBRL(ar.total - ap.total)],
        ].map(([l, v]) => (
          <div key={l} className="card px-4 py-3">
            <p className="text-[12px] text-slate-600">{l}</p>
            <p className="text-[19px] font-semibold tabular-nums text-slate-800">{v}</p>
          </div>
        ))}
      </div>
      <div className="grid gap-4 md:grid-cols-[320px_1fr]">
        <Card className="min-w-0">
          <CardHeader title="Condições" />
          <CardBody>
            <dl className="space-y-2 text-[13px]">
              {info.map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4">
                  <dt className="text-slate-500">{k}</dt>
                  <dd className="min-w-0 text-right text-slate-800 [overflow-wrap:anywhere]">{v}</dd>
                </div>
              ))}
            </dl>
          </CardBody>
        </Card>
        <Card className="min-w-0 md:col-start-1">
          <CardHeader title="Dados bancários e Pix" />
          <CardBody>
            <dl className="space-y-2 text-[13px]">
              {banco.map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4">
                  <dt className="shrink-0 text-slate-500">{k}</dt>
                  <dd className="min-w-0 text-right text-slate-800 [overflow-wrap:anywhere]">{v}</dd>
                </div>
              ))}
            </dl>
          </CardBody>
        </Card>
        <Card className="min-w-0 md:col-start-2 md:row-span-2 md:row-start-1">
          <CardHeader title="Em aberto por vencimento" />
          <CardBody className="px-0">
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead className="border-y bg-slate-50/80">
                  <tr>
                    <th className="th" />
                    {AGING_BUCKETS.map((b) => (
                      <th key={b} className="th text-right">
                        {b}
                      </th>
                    ))}
                    <th className="th text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {[
                    ["A receber", ar.totals, ar.total],
                    ["A pagar", ap.totals, ap.total],
                  ].map(([l, t, tot]) => (
                    <tr key={l as string}>
                      <td className="td font-medium">{l as string}</td>
                      {(t as number[]).map((v, i) => (
                        <td key={i} className={`td num ${i > 0 && v ? "text-rose-700" : ""}`}>
                          {formatBRL(v)}
                        </td>
                      ))}
                      <td className="td num font-semibold">{formatBRL(tot as number)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardBody>
        </Card>
      </div>
    </Page>
  );
}
