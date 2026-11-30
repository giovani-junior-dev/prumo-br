import Link from "next/link";
import type { Metadata } from "next";
import { Pencil, Trash2 } from "lucide-react";
import { prisma } from "@/lib/db";
import { exigirEscrita } from "@/lib/permissoes";
import { criarCategoriaAcao, excluirCategoriaAcao, renomearCategoriaAcao } from "@/app/acoes/produtos";
import { PageHeader, Page, EmptyState } from "@/components/ui/misc";
import { ActionButton, ActionForm, FormDialog, Submit } from "@/components/ui/form";
import { Field, Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { LIMITES } from "@/lib/limites";

export const metadata: Metadata = { title: "Categorias de produtos" };

export default async function Categorias() {
  await exigirEscrita("/vendas/produtos");
  const categorias = await prisma.itemCategory.findMany({ orderBy: { name: "asc" }, include: { _count: { select: { items: true } } } });
  const semCategoria = await prisma.item.count({ where: { categoryId: null } });
  return (
    <>
      <PageHeader crumbs={[{ label: "Produtos e serviços", href: "/vendas/produtos" }]} title="Categorias de produtos" />
      <Page narrow>
        <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
          <div className="card min-w-0">
            {categorias.length === 0 ? (
              <EmptyState title="Nenhuma categoria" description="Crie categorias para organizar e filtrar produtos e serviços." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                <thead className="border-b bg-slate-50/80">
                  <tr>
                    <th className="th">Categoria</th>
                    <th className="th text-right">Itens</th>
                    <th className="th w-[220px]" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {categorias.map((c) => (
                    <tr key={c.id}>
                      <td className="td font-medium text-slate-800">{c.name}</td>
                      <td className="td num">
                        <Link href={`/vendas/produtos?status=todos&categoria=${c.id}`} className="link">
                          {c._count.items}
                        </Link>
                      </td>
                      <td className="td">
                        <div className="flex justify-end gap-1">
                          <FormDialog
                            title="Renomear categoria"
                            action={renomearCategoriaAcao}
                            trigger={
                              <Button size="sm" variant="ghost">
                                <Pencil /> Renomear
                              </Button>
                            }
                          >
                            <input type="hidden" name="id" value={c.id} />
                            <Field label="Nome">
                              <Input name="name" defaultValue={c.name} required maxLength={LIMITES.nomeCurto} />
                            </Field>
                          </FormDialog>
                          <ActionButton
                            action={excluirCategoriaAcao}
                            fields={{ id: c.id }}
                            variant="ghost"
                            size="sm"
                            confirm={`Excluir a categoria "${c.name}"? ${c._count.items} item(ns) ficarão sem categoria.`}
                          >
                            <Trash2 /> Excluir
                          </ActionButton>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
            <p className="border-t px-4 py-2 text-[12px] text-slate-500">
              {semCategoria} item(ns){" "}
              <Link href="/vendas/produtos?status=todos&categoria=sem" className="link">
                sem categoria
              </Link>
              . Para mudar a categoria de vários itens, selecione-os na lista e use "Mover para categoria".
            </p>
          </div>
          <div className="card h-fit p-4">
            <h2 className="mb-2 text-[13.5px] font-semibold text-slate-800">Nova categoria</h2>
            <ActionForm action={criarCategoriaAcao} resetOnOk className="space-y-3">
              <Field label="Nome">
                <Input name="name" required maxLength={LIMITES.nomeCurto} placeholder="Ex.: Papelaria" />
              </Field>
              <Submit>Criar categoria</Submit>
            </ActionForm>
          </div>
        </div>
      </Page>
    </>
  );
}
