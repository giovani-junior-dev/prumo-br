import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { exigirEscrita } from "@/lib/permissoes";
import { toInput, today } from "@/lib/contabil/datas";
import { custosPadrao } from "@/lib/servicos/estoque";
import { PageHeader, Page } from "@/components/ui/misc";
import type { SearchParams } from "@/lib/utils";
import { GradeAjuste } from "./grade";

export const metadata: Metadata = { title: "Novo ajuste de estoque" };

export default async function NovoAjuste({ searchParams }: { searchParams: SearchParams }) {
  await exigirEscrita("/vendas/produtos/ajustes");
  const sp = await searchParams;
  const id = typeof sp.id === "string" ? sp.id : "";
  const categoria = typeof sp.categoria === "string" ? sp.categoria : "";
  const rascunho = id ? await prisma.stockAdjustment.findUnique({ where: { id }, include: { lines: true } }) : null;
  if (id && (!rascunho || rascunho.status !== "DRAFT")) notFound();

  const [categorias, itens] = await Promise.all([
    prisma.itemCategory.findMany({ orderBy: { name: "asc" } }),
    prisma.item.findMany({
      where: {
        tracked: true,
        OR: [{ active: true }, { id: { in: rascunho?.lines.map((l) => l.itemId) ?? [] } }],
        ...(categoria === "sem" ? { categoryId: null } : categoria ? { categoryId: categoria } : {}),
      },
      include: { category: true },
      orderBy: { code: "asc" },
    }),
  ]);
  const custos = await custosPadrao(itens);
  const linha = new Map(rascunho?.lines.map((l) => [l.itemId, l]));
  // Linhas do rascunho fora do filtro de categoria continuam no ajuste.
  const naGrade = new Set(itens.map((i) => i.id));
  const outrasLinhas = (rascunho?.lines ?? []).filter((l) => !naGrade.has(l.itemId)).map((l) => ({ itemId: l.itemId, quantityAfter: l.quantityAfter, unitCost: l.unitCost }));

  return (
    <>
      <PageHeader
        crumbs={[
          { label: "Produtos e serviços", href: "/vendas/produtos" },
          { label: "Ajustes de estoque", href: "/vendas/produtos/ajustes" },
        ]}
        title={rascunho ? `Ajuste ${rascunho.number} (rascunho)` : "Novo ajuste de estoque"}
        sub="Informe a quantidade contada dos itens que mudaram. Itens sem quantidade contada ficam fora do ajuste."
      />
      <Page>
        <div className="mb-3 flex flex-wrap items-center gap-1.5 text-[12.5px]">
          <span className="text-slate-500">Categoria:</span>
          {[{ id: "", name: "Todas" }, { id: "sem", name: "Sem categoria" }, ...categorias].map((c) => (
            <Link
              key={c.id || "todas"}
              href={`/vendas/produtos/ajustes/novo?${new URLSearchParams({ ...(id ? { id } : {}), ...(c.id ? { categoria: c.id } : {}) }).toString()}`}
              className={`rounded-md border px-2 py-0.5 ${c.id === categoria ? "border-brand-600 bg-brand-50 font-medium text-brand-800" : "text-slate-600 hover:bg-slate-50"}`}
            >
              {c.name}
            </Link>
          ))}
        </div>
        {/* Trocar de categoria só muda o searchParam: sem a chave, a grade cliente seguiria montada com as contagens e custos da categoria anterior. */}
        <GradeAjuste
          key={`categoria:${categoria}`}
          id={rascunho?.id ?? ""}
          data={toInput(rascunho?.date ?? today())}
          motivo={rascunho?.reason ?? ""}
          outrasLinhas={outrasLinhas}
          itens={itens.map((i) => {
            const l = linha.get(i.id);
            return {
              id: i.id,
              code: i.code,
              name: i.name,
              categoria: i.category?.name ?? "",
              atual: i.quantityOnHand,
              contada: l ? String(l.quantityAfter).replace(".", ",") : "",
              custo: l?.unitCost ?? custos.get(i.id) ?? 0,
            };
          })}
        />
      </Page>
    </>
  );
}
