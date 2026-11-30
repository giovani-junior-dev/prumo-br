import { prisma } from "@/lib/db";
import { bankSummaries } from "@/lib/consultas";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { formatDate } from "@/lib/contabil/datas";
import { PageHeader } from "@/components/ui/misc";
import { Tabs } from "@/components/ui/tabs";
import { MenuButton } from "@/components/ui/menus";
import { notFound } from "next/navigation";

export async function BankHeader({ id, tab }: { id: string; tab: "conciliar" | "transacoes" | "importar" }) {
  const todas = await bankSummaries({ arquivadas: true });
  const b = todas.find((x) => x.id === id);
  const banks = todas.filter((x) => !x.archived || x.id === id);
  if (!b) notFound();
  const imported = await prisma.statementLine.count({ where: { bankAccountId: id } });
  return (
    <PageHeader
      crumbs={[{ label: "Contas bancárias", href: "/contabilidade/bancos" }]}
      title={
        <span>
          {b.name} <span className="text-[13px] font-normal text-slate-500">{b.number}</span>
        </span>
      }
      actions={
        <>
          <div className="flex divide-x rounded-md border bg-white text-[12.5px]">
            <div className="px-3 py-1">
              <p className="font-semibold tabular-nums">{formatBRL(b.statementBalance)}</p>
              <p className="text-slate-500">Saldo do extrato{b.lastStatementDate ? ` (${formatDate(b.lastStatementDate)})` : ""}</p>
            </div>
            <div className="px-3 py-1">
              <p className="font-semibold tabular-nums">{formatBRL(b.ledgerBalance)}</p>
              <p className="text-slate-500">Saldo no sistema</p>
            </div>
            <div className="px-3 py-1">
              <p className={`font-semibold tabular-nums ${b.difference ? "text-amber-700" : ""}`}>{formatBRL(b.difference)}</p>
              <p className="text-slate-500">Diferença</p>
            </div>
          </div>
          <MenuButton
            label="Trocar conta"
            items={banks.map((x) => ({ label: x.name, href: `/contabilidade/bancos/${x.id}/${tab}` }))}
          />
        </>
      }
    >
      <Tabs
        active={tab}
        items={[
          { key: "conciliar", label: "Conciliar", href: `/contabilidade/bancos/${id}/conciliar`, count: b.unreconciled },
          { key: "transacoes", label: "Transações da conta", href: `/contabilidade/bancos/${id}/transacoes` },
          { key: "importar", label: "Extratos importados", href: `/contabilidade/bancos/${id}/importar`, count: imported || undefined },
        ]}
      />
    </PageHeader>
  );
}
