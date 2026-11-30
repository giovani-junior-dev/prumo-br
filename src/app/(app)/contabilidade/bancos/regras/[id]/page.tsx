import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { exigirEscrita } from "@/lib/permissoes";
import { lerRegra } from "@/lib/servicos/regras-bancarias";
import { categoriasParaForm } from "@/lib/servicos/rastreio";
import { formatDate } from "@/lib/contabil/datas";
import { PageHeader, Page } from "@/components/ui/misc";
import { RegraEditor, type RegraForm } from "@/components/banco/regra-editor";
import { LINHAS_PREVIA } from "@/components/banco/previa-regra";
import { param, type SearchParams } from "@/lib/utils";

export const metadata: Metadata = { title: "Regra bancária" };

const decimal = (v: number) => String(v).replace(".", ",");

/**
 * Editor de regra. `nova` cria; com ?linha=<id da linha do extrato>&conta=<conta>&imposto=<alíquota>
 * vem preenchida a partir da aba Criar da conciliação ("Salvar como regra").
 */
export default async function RegraPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  await exigirEscrita("/contabilidade/bancos/regras");
  const { id } = await params;
  const sp = await searchParams;
  let inicial: RegraForm;
  if (id === "nova") {
    const linha = param(sp, "linha") ? await prisma.statementLine.findUnique({ where: { id: param(sp, "linha") } }) : null;
    inicial = {
      name: linha ? linha.payee : "",
      kind: linha && linha.amount > 0 ? "RECEIVE" : "SPEND",
      bankAccountId: linha?.bankAccountId ?? "",
      matchMode: "ALL",
      conditions: [{ campo: "favorecido", op: "contem", valor: linha?.payee ?? "" }],
      contactId: param(sp, "contato"),
      reference: linha ? "{favorecido}" : "",
      lines: [{ accountId: param(sp, "conta"), taxRateId: param(sp, "imposto"), tracking1Id: "", tracking2Id: "", descricao: param(sp, "descricao"), modo: "percentual", valor: "100" }],
      transferBankAccountId: "",
      active: true,
    };
  } else {
    const row = await prisma.bankRule.findUnique({ where: { id } });
    if (!row) notFound();
    const r = lerRegra(row);
    inicial = {
      id: r.id,
      name: r.name,
      kind: r.kind,
      bankAccountId: r.bankAccountId ?? "",
      matchMode: r.matchMode,
      conditions: r.conditions,
      contactId: r.contactId ?? "",
      reference: r.reference,
      lines: r.lines.map((l) => ({
        accountId: l.accountId,
        taxRateId: l.taxRateId ?? "",
        tracking1Id: l.tracking1Id ?? "",
        tracking2Id: l.tracking2Id ?? "",
        descricao: l.descricao,
        modo: l.fixo ? "fixo" : "percentual",
        valor: l.fixo ? (l.fixo / 100).toFixed(2).replace(".", ",") : decimal(l.percentual ?? 0),
      })),
      transferBankAccountId: r.transferBankAccountId ?? "",
      active: r.active,
    };
  }
  const [banks, accounts, contacts, rates, tracking] = await Promise.all([
    prisma.bankAccount.findMany({ where: { account: { archived: false } }, include: { account: true }, orderBy: { account: { code: "asc" } } }),
    prisma.account.findMany({ where: { archived: false, systemKey: null, type: { not: "BANK" } }, orderBy: { code: "asc" } }),
    prisma.contact.findMany({ where: { archived: false }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.taxRate.findMany({ where: { archived: false } }),
    categoriasParaForm(),
  ]);
  // Prévia: as linhas ainda não conciliadas de cada banco; o editor mostra as do banco escolhido (R32).
  const recentes = (
    await Promise.all(banks.map((b) => prisma.statementLine.findMany({ where: { bankAccountId: b.id, status: "UNRECONCILED" }, orderBy: [{ date: "desc" }, { id: "desc" }], take: LINHAS_PREVIA })))
  )
    .flat()
    .sort((x, y) => y.date.getTime() - x.date.getTime() || (y.id > x.id ? 1 : -1));
  return (
    <>
      <PageHeader crumbs={[{ label: "Regras bancárias", href: "/contabilidade/bancos/regras" }]} title={inicial.id ? `Regra: ${inicial.name}` : "Nova regra bancária"} />
      <Page>
        <RegraEditor
          inicial={inicial}
          banks={banks.map((b) => ({ id: b.id, label: b.account.name }))}
          accounts={accounts.map((a) => ({ id: a.id, label: `${a.code} · ${a.name}` }))}
          contacts={contacts.map((c) => ({ id: c.id, label: c.name }))}
          rates={rates.map((r) => ({ id: r.id, label: r.name }))}
          tracking={tracking}
          previa={recentes.map((l) => ({ id: l.id, date: formatDate(l.date), bankAccountId: l.bankAccountId, payee: l.payee, description: l.description, reference: l.reference, amount: l.amount }))}
        />
      </Page>
    </>
  );
}
