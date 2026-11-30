import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { ItemForm } from "@/components/cadastros/item-form";
import { Anexos } from "@/components/anexos/anexos";
import { PageHeader, Page, EmptyState } from "@/components/ui/misc";
import { Tabs } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { exigirEscrita } from "@/lib/permissoes";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { formatDate } from "@/lib/contabil/datas";
import { arredondarQtd, saldoCorrente } from "@/lib/contabil/estoque";
import { DOC_META, docHref } from "@/lib/servicos/documentos";
import type { DocType } from "@/lib/contabil/status";

const ORIGEM: Record<string, string> = {
  INVOICE: "Fatura",
  CREDIT_NOTE: "Nota de crédito",
  BILL: "Conta a pagar",
  VOID: "Anulação",
  ADJUSTMENT: "Ajuste de estoque",
  OPENING: "Saldo inicial",
};

export default async function EditarItem({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ aba?: string }> }) {
  const { id } = await params;
  const { aba = "dados" } = await searchParams;
  await exigirEscrita("/vendas/produtos");
  const item = await prisma.item.findUnique({ where: { id }, include: { category: true } });
  if (!item) notFound();
  const base = `/vendas/produtos/${id}`;
  const [nMov, nAnexos] = await Promise.all([prisma.stockMovement.count({ where: { itemId: id } }), prisma.attachment.count({ where: { ownerType: "Item", ownerId: id } })]);
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Produtos e serviços", href: "/vendas/produtos" }]}
        title={`${item.code} · ${item.name}`}
        sub={item.category ? `Categoria: ${item.category.name}` : undefined}
        actions={
          item.tracked ? (
            <Button asChild variant="outline">
              <Link href="/vendas/produtos/ajustes/novo">Ajustar estoque</Link>
            </Button>
          ) : undefined
        }
      >
        <Tabs
          active={aba}
          items={[
            { key: "dados", label: "Dados", href: base },
            { key: "movimentos", label: "Movimentos", href: `${base}?aba=movimentos`, count: nMov || undefined },
            { key: "anexos", label: "Anexos", href: `${base}?aba=anexos`, count: nAnexos || undefined },
          ]}
        />
      </PageHeader>
      <Page>
        {aba === "movimentos" ? (
          <Movimentos itemId={id} tracked={item.tracked} quantidade={item.quantityOnHand} />
        ) : aba === "anexos" ? (
          <div className="card max-w-3xl p-5">
            <Anexos ownerType="Item" ownerId={id} write />
          </div>
        ) : (
          <ItemForm id={id} />
        )}
      </Page>
    </>
  );
}

/** Histórico de movimentos com saldo corrente (o mais antigo primeiro). */
async function Movimentos({ itemId, tracked, quantidade }: { itemId: string; tracked: boolean; quantidade: number }) {
  const movs = await prisma.stockMovement.findMany({ where: { itemId }, orderBy: [{ date: "asc" }, { createdAt: "asc" }] });
  if (!movs.length)
    return <EmptyState title="Nenhum movimento de estoque" description={tracked ? "Faturas, contas a pagar e ajustes aprovados aparecem aqui." : "Este item não tem controle de estoque."} />;

  const ids = [...new Set(movs.map((m) => m.sourceId).filter((x): x is string => !!x))];
  const [docs, ajustes] = await Promise.all([
    prisma.document.findMany({ where: { id: { in: ids } }, select: { id: true, type: true, number: true } }),
    prisma.stockAdjustment.findMany({ where: { id: { in: ids } }, select: { id: true, number: true } }),
  ]);
  const doc = new Map(docs.map((d) => [d.id, d]));
  const ajuste = new Map(ajustes.map((a) => [a.id, a]));
  // Saldo de antes do primeiro movimento registrado (itens cadastrados antes do histórico).
  const anterior = arredondarQtd(quantidade - movs.reduce((s, m) => s + m.quantity, 0));
  const linhas = saldoCorrente(movs, anterior);

  const origem = (sourceId: string | null) => {
    const d = sourceId ? doc.get(sourceId) : undefined;
    if (d)
      return (
        <Link href={docHref(d)} className="link">
          {DOC_META[d.type as DocType]?.label} {d.number}
        </Link>
      );
    const a = sourceId ? ajuste.get(sourceId) : undefined;
    if (a)
      return (
        <Link href={`/vendas/produtos/ajustes#${a.number}`} className="link">
          Ajuste {a.number}
        </Link>
      );
    return null;
  };

  return (
    <div className="card overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead className="border-b bg-slate-50/80">
          <tr>
            <th className="th w-[110px]">Data</th>
            <th className="th">Origem</th>
            <th className="th">Documento</th>
            <th className="th">Observação</th>
            <th className="th text-right">Entrada</th>
            <th className="th text-right">Saída</th>
            <th className="th text-right">Custo unitário</th>
            <th className="th text-right">Saldo</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {anterior !== 0 && (
            <tr className="text-slate-500">
              <td className="td" colSpan={7}>
                Saldo anterior ao histórico
              </td>
              <td className="td num">{anterior.toLocaleString("pt-BR")}</td>
            </tr>
          )}
          {linhas.map((m) => (
            <tr key={m.id}>
              <td className="td">{formatDate(m.date)}</td>
              <td className="td">{ORIGEM[m.sourceType] ?? m.sourceType}</td>
              <td className="td">{origem(m.sourceId)}</td>
              <td className="td text-slate-600">{m.note}</td>
              <td className="td num">{m.quantity > 0 ? m.quantity.toLocaleString("pt-BR") : ""}</td>
              <td className="td num">{m.quantity < 0 ? (-m.quantity).toLocaleString("pt-BR") : ""}</td>
              <td className="td num">{formatBRL(m.unitCost)}</td>
              <td className="td num font-medium">{m.saldo.toLocaleString("pt-BR")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
