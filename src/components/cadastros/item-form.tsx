import Link from "next/link";
import { prisma } from "@/lib/db";
import { ActionButton, ActionForm, Submit } from "@/components/ui/form";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { BuscaCodigo } from "@/components/fiscal/busca-codigo";
import { salvarItem, alternarItem } from "@/app/acoes/cadastros";
import { LIMITES } from "@/lib/limites";

const money = (c: number | null | undefined) => (c === null || c === undefined ? "" : (c / 100).toFixed(2).replace(".", ","));

export async function ItemForm({ id }: { id?: string }) {
  const [item, accounts, rates, categorias] = await Promise.all([
    id ? prisma.item.findUnique({ where: { id } }) : null,
    prisma.account.findMany({ where: { archived: false, systemKey: null }, orderBy: { code: "asc" } }),
    prisma.taxRate.findMany({ where: { archived: false } }),
    prisma.itemCategory.findMany({ orderBy: { name: "asc" } }),
  ]);
  const sales = accounts.filter((a) => ["REVENUE", "OTHER_INCOME"].includes(a.type));
  const purchases = accounts.filter((a) => ["DIRECT_COST", "EXPENSE", "FIXED_ASSET"].includes(a.type));
  return (
    <div className="card max-w-3xl p-5">
      <ActionForm action={salvarItem} className="space-y-4">
        <input type="hidden" name="id" value={item?.id ?? ""} />
        <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
          <Field label="Código">
            <Input name="code" defaultValue={item?.code} required />
          </Field>
          <Field label="Nome">
            <Input name="name" defaultValue={item?.name} required />
          </Field>
        </div>
        <Field label="Categoria" hint="Crie e renomeie em Produtos e serviços › Categorias.">
          <Select name="categoryId" defaultValue={item?.categoryId ?? ""} className="sm:w-80">
            <option value="">Sem categoria</option>
            {categorias.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Descrição (vai para a linha do documento)">
          <Textarea name="description" defaultValue={item?.description} rows={2} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <fieldset className="space-y-3 rounded-md border p-3">
            <legend className="px-1 text-[12px] font-semibold text-slate-600">Compra</legend>
            <Field label="Preço de custo (R$)">
              <Input name="costPrice" defaultValue={money(item?.costPrice)} className="text-right" placeholder="0,00" />
            </Field>
            <Field label="Conta de compra">
              <Select name="purchaseAccountId" defaultValue={item?.purchaseAccountId ?? ""}>
                <option value="">—</option>
                {purchases.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} · {a.name}
                  </option>
                ))}
              </Select>
            </Field>
          </fieldset>
          <fieldset className="space-y-3 rounded-md border p-3">
            <legend className="px-1 text-[12px] font-semibold text-slate-600">Venda</legend>
            <Field label="Preço de venda (R$)">
              <Input name="salePrice" defaultValue={money(item?.salePrice)} className="text-right" placeholder="0,00" />
            </Field>
            <Field label="Conta de receita">
              <Select name="salesAccountId" defaultValue={item?.salesAccountId ?? ""}>
                <option value="">—</option>
                {sales.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} · {a.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Alíquota de venda">
              <Select name="taxRateId" defaultValue={item?.taxRateId ?? ""}>
                <option value="">Sem imposto</option>
                {rates
                  .filter((r) => r.kind !== "PURCHASES")
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
              </Select>
            </Field>
          </fieldset>
        </div>
        <fieldset className="space-y-3 rounded-md border p-3">
          <legend className="px-1 text-[12px] font-semibold text-slate-600">Reforma tributária (IBS, CBS e IS)</legend>
          <p className="text-[12px] text-slate-500">Usados pelo cálculo da reforma. Deixe em branco quando o item não tem classificação fiscal.</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <BuscaCodigo tipo="ncm" name="ncm" label="NCM" placeholder="8 dígitos" defaultValue={item?.ncm} />
            <BuscaCodigo tipo="nbs" name="nbs" label="NBS" placeholder="9 dígitos" defaultValue={item?.nbs} />
            <BuscaCodigo tipo="cst" name="cstIbsCbs" label="CST do IBS/CBS" placeholder="3 dígitos" defaultValue={item?.cstIbsCbs} />
            <BuscaCodigo tipo="classtrib" name="cClassTrib" label="cClassTrib" placeholder="6 dígitos" defaultValue={item?.cClassTrib} />
            <Field label="Atividade do Simples (cAtivSN)" hint="2 caracteres, do cadastro do Simples Nacional.">
              <Input name="cAtivSN" defaultValue={item?.cAtivSN} maxLength={LIMITES.uf} />
            </Field>
          </div>
        </fieldset>
        <div className="flex flex-wrap items-end gap-4">
          <label className="flex h-8 items-center gap-2 text-[13px]">
            <input type="checkbox" name="tracked" defaultChecked={item?.tracked} className="size-4 accent-brand-700" /> Controlar estoque
          </label>
          {item ? (
            <p className="text-[12.5px] text-slate-600">
              {item.tracked ? (
                <>
                  Em estoque: <strong className="tabular-nums">{item.quantityOnHand.toLocaleString("pt-BR")}</strong>. A quantidade muda por fatura, conta a pagar ou{" "}
                  <Link href="/vendas/produtos/ajustes/novo" className="link">
                    ajuste de estoque
                  </Link>
                  .
                </>
              ) : (
                "Ao ligar o controle de estoque, informe a quantidade por um ajuste de estoque."
              )}
            </p>
          ) : (
            <Field label="Quantidade inicial" className="w-48" hint="Entra como saldo inicial.">
              <Input name="quantityOnHand" defaultValue="0" className="text-right" />
            </Field>
          )}
        </div>
        <div className="flex items-center gap-2 border-t pt-4">
          <Link href="/vendas/produtos" className="mr-auto text-[13px] text-slate-600 hover:underline">
            Cancelar
          </Link>
          <Submit>Salvar item</Submit>
        </div>
      </ActionForm>
      {item && (
        <div className="mt-4 border-t pt-4">
          <ActionButton action={alternarItem} fields={{ id: item.id }} variant="ghost">
            {item.active ? "Inativar item" : "Reativar item"}
          </ActionButton>
        </div>
      )}
    </div>
  );
}
