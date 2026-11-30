import { categoriasParaForm } from "@/lib/servicos/rastreio";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { toInput, formatDate } from "@/lib/contabil/datas";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { PageHeader, Page } from "@/components/ui/misc";
import { StatusBadge } from "@/components/ui/badge";
import { JournalForm } from "@/components/contabilidade/lancamento-form";
import { currentUser, canWrite } from "@/lib/permissoes";
import { ActionButton } from "@/components/ui/form";
import { anularLancamento } from "@/app/acoes/contabilidade";

const money = (c: number) => (c ? (c / 100).toFixed(2).replace(".", ",") : "");

export default async function Lancamento({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser();
  const j = await prisma.journal.findUnique({ where: { id }, include: { lines: { include: { account: true } } } });
  if (!j) notFound();
  const canVoid = canWrite(user.role) && j.sourceType === "MANUAL" && j.status === "POSTED";
  const header = (
    <PageHeader
      crumbs={[{ label: "Lançamentos manuais", href: "/contabilidade/lancamentos" }]}
      title={`Lançamento ${j.number ?? ""}`}
      badge={<StatusBadge kind="JOURNAL" status={j.status} />}
      sub={j.narration}
      actions={
        canVoid && (
          <ActionButton action={anularLancamento} fields={{ id: j.id }} confirm="Anular este lançamento? Ele sai dos relatórios e não pode ser desfeito.">
            Anular
          </ActionButton>
        )
      }
    />
  );
  if (j.status === "DRAFT" && canWrite(user.role)) {
    const accounts = await prisma.account.findMany({ where: { archived: false }, orderBy: { code: "asc" } });
    return (
      <>
        {header}
        <Page narrow>
          <JournalForm
            accounts={accounts.map((a) => ({ id: a.id, label: `${a.code} · ${a.name}` }))}
            initial={{
              id: j.id,
              date: toInput(j.date),
              narration: j.narration,
              lines: j.lines.map((l) => ({ accountId: l.accountId, lineDesc: l.description, debit: money(l.debit), credit: money(l.credit), tracking1Id: l.tracking1Id ?? "", tracking2Id: l.tracking2Id ?? "" })),
            }}
            tracking={await categoriasParaForm()}
          />
        </Page>
      </>
    );
  }
  return (
    <>
      {header}
      <Page narrow>
        <div className="card">
          <p className="border-b px-5 py-3 text-[13px] text-slate-600">Data: {formatDate(j.date)}</p>
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
            <thead className="border-b bg-slate-50/80">
              <tr>
                <th className="th">Conta</th>
                <th className="th">Histórico</th>
                <th className="th text-right">Débito</th>
                <th className="th text-right">Crédito</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {j.lines.map((l) => (
                <tr key={l.id}>
                  <td className="td">
                    {l.account.code} · {l.account.name}
                  </td>
                  <td className="td text-slate-600">{l.description}</td>
                  <td className="td num">{l.debit ? formatBRL(l.debit) : ""}</td>
                  <td className="td num">{l.credit ? formatBRL(l.credit) : ""}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t-2 font-semibold">
              <tr>
                <td className="td" colSpan={2}>
                  Total
                </td>
                <td className="td num">{formatBRL(j.lines.reduce((s, l) => s + l.debit, 0))}</td>
                <td className="td num">{formatBRL(j.lines.reduce((s, l) => s + l.credit, 0))}</td>
              </tr>
            </tfoot>
          </table>
          </div>
        </div>
      </Page>
    </>
  );
}
