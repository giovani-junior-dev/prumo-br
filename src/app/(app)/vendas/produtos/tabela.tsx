"use client";
import { useState } from "react";
import Link from "next/link";
import { FolderInput } from "lucide-react";
import { moverCategoriaAcao } from "@/app/acoes/produtos";
import { formatBRL } from "@/lib/contabil/dinheiro";
import type { Lista } from "@/lib/listas";
import { FormAcao, FormMessage, useAcaoSemReset } from "@/components/ui/form";
import { EmptyState } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { CardMenu } from "@/components/ui/menus";
import { ThOrdenavel } from "@/components/listas/th-ordenavel";
import type { ColunaProduto } from "./colunas";

export interface LinhaProduto {
  id: string;
  code: string;
  name: string;
  categoria: string;
  costPrice: number | null;
  salePrice: number | null;
  tracked: boolean;
  quantityOnHand: number;
  active: boolean;
}

/** Tabela de produtos com seleção e a ação em massa "Mover para categoria". */
export function TabelaProdutos({
  base,
  sp,
  lista,
  write,
  colunas,
  categorias,
  itens,
  vazio,
}: {
  base: string;
  sp: Record<string, string | undefined>;
  lista: Lista;
  write: boolean;
  colunas: string[];
  categorias: { id: string; name: string }[];
  itens: LinhaProduto[];
  vazio: string;
}) {
  const [sel, setSel] = useState<string[]>([]);
  const { state, onSubmit: enviar, pending } = useAcaoSemReset(moverCategoriaAcao, undefined);
  const ver = (c: ColunaProduto) => colunas.includes(c);
  const th = { base, sp, lista };
  const alternar = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  if (itens.length === 0) return <EmptyState title={vazio} description="Cadastre ou importe produtos e serviços para agilizar faturas e pedidos." />;

  return (
    <FormAcao
      pending={pending}
      onSubmit={(e) => {
        enviar(e);
        setTimeout(() => setSel([]), 0);
      }}
    >
      {sel.map((id) => (
        <input key={id} type="hidden" name="ids" value={id} />
      ))}
      {write && (
        <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
          <span className="text-[12.5px] text-slate-600">{sel.length} itens selecionados</span>
          <div className="ml-auto flex flex-wrap items-center gap-1">
            <select name="categoryId" aria-label="Categoria de destino" className="h-7 rounded border border-input bg-white px-2 text-[12.5px]" defaultValue="">
              <option value="">Sem categoria</option>
              {categorias.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <button disabled={!sel.length} className="flex items-center gap-1 rounded px-2 py-1 text-[12.5px] text-slate-600 hover:bg-slate-100 disabled:opacity-40">
              <FolderInput className="size-3.5" /> Mover para categoria
            </button>
          </div>
        </div>
      )}
      {state && (
        <div className="px-4">
          <FormMessage state={state} />
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-[13px]">
        <thead className="border-b bg-slate-50/80">
          <tr>
            {write && (
              <th className="th w-10">
                <input type="checkbox" aria-label="Selecionar todos" checked={sel.length === itens.length} onChange={(e) => setSel(e.target.checked ? itens.map((i) => i.id) : [])} className="size-4 accent-brand-700" />
              </th>
            )}
            <ThOrdenavel {...th} ordem="codigo" className="w-[130px]">
              Código
            </ThOrdenavel>
            <ThOrdenavel {...th} ordem="nome">
              Nome
            </ThOrdenavel>
            {ver("categoria") && (
              <ThOrdenavel {...th} ordem="categoria">
                Categoria
              </ThOrdenavel>
            )}
            {ver("custo") && (
              <ThOrdenavel {...th} ordem="custo" className="text-right">
                Preço de custo
              </ThOrdenavel>
            )}
            {ver("venda") && (
              <ThOrdenavel {...th} ordem="venda" className="text-right">
                Preço de venda
              </ThOrdenavel>
            )}
            {ver("quantidade") && (
              <ThOrdenavel {...th} ordem="quantidade" className="text-right">
                Qtd. em estoque
              </ThOrdenavel>
            )}
            {ver("status") && <th className="th">Status</th>}
            <th className="th w-10" />
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {itens.map((i) => (
            <tr key={i.id} className={sel.includes(i.id) ? "bg-brand-50/50" : "hover:bg-slate-50/70"}>
              {write && (
                <td className="td">
                  <input type="checkbox" checked={sel.includes(i.id)} onChange={() => alternar(i.id)} aria-label={`Selecionar ${i.code}`} className="size-4 accent-brand-700" />
                </td>
              )}
              <td className="td">
                <span className="rounded border border-slate-300 px-1.5 py-0.5 text-[11.5px] text-slate-600">{i.code}</span>
              </td>
              <td className="td">
                {write ? (
                  <Link href={`${base}/${i.id}`} className="font-semibold text-slate-800 hover:underline">
                    {i.name}
                  </Link>
                ) : (
                  <span className="font-semibold text-slate-800">{i.name}</span>
                )}
              </td>
              {ver("categoria") && <td className="td text-slate-600">{i.categoria}</td>}
              {ver("custo") && <td className="td num">{i.costPrice !== null ? formatBRL(i.costPrice) : ""}</td>}
              {ver("venda") && <td className="td num">{i.salePrice !== null ? formatBRL(i.salePrice) : ""}</td>}
              {ver("quantidade") && <td className={`td num ${i.tracked && i.quantityOnHand < 10 ? "font-medium text-amber-700" : ""}`}>{i.tracked ? i.quantityOnHand.toLocaleString("pt-BR") : ""}</td>}
              {ver("status") && <td className="td">{i.active ? <Badge tone="success">Ativo</Badge> : <Badge>Inativo</Badge>}</td>}
              <td className="td">
                {write && (
                  <CardMenu
                    items={[
                      { label: "Editar", href: `${base}/${i.id}` },
                      ...(i.tracked ? [{ label: "Movimentos", href: `${base}/${i.id}?aba=movimentos` }] : []),
                      { label: "Anexos", href: `${base}/${i.id}?aba=anexos` },
                      { label: "Nova fatura", href: `/vendas/faturas/nova?item=${i.id}` },
                    ]}
                  />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </FormAcao>
  );
}
