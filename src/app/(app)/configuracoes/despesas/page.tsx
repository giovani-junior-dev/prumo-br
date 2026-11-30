import { prisma } from "@/lib/db";
import { exigirAdmin, ROLE_LABEL, type Role } from "@/lib/permissoes";
import { formatNum } from "@/lib/contabil/dinheiro";
import { PageHeader, Page } from "@/components/ui/misc";
import { ActionForm, Submit } from "@/components/ui/form";
import { Field, Input } from "@/components/ui/input";
import { salvarDespesas } from "@/app/acoes/configuracoes";

export const metadata = { title: "Configurações de despesas" };

export default async function ConfigDespesas() {
  await exigirAdmin("/configuracoes");
  const [c, usuarios, contas] = await Promise.all([
    prisma.company.findFirstOrThrow(),
    prisma.user.findMany({ where: { active: true }, orderBy: { name: "asc" } }),
    prisma.account.findMany({ where: { type: { in: ["EXPENSE", "DIRECT_COST"] }, archived: false }, orderBy: { code: "asc" } }),
  ]);
  return (
    <>
      <PageHeader crumbs={[{ label: "Configurações", href: "/configuracoes" }]} title="Despesas" />
      <Page narrow className="max-w-[820px]">
        <ActionForm action={salvarDespesas} className="card space-y-5 p-5">
          <Field label="Taxa por quilômetro (R$)" hint="Usada nas despesas de quilometragem: km × taxa.">
            <Input name="mileageRate" defaultValue={formatNum(c.mileageRate)} className="w-40 text-right" required />
          </Field>

          <fieldset className="space-y-2 border-t pt-4">
            <legend className="font-semibold text-slate-800">Quem pode lançar despesas</legend>
            <p className="text-[12.5px] text-slate-600">Usuários somente leitura nunca lançam, mesmo marcados.</p>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {usuarios.map((u) => (
                <label key={u.id} className="flex items-center gap-2 text-[13px]">
                  <input type="checkbox" name="usuarios" value={u.id} defaultChecked={u.canClaimExpenses} className="size-4 accent-brand-700" />
                  {u.name} <span className="text-slate-500">· {ROLE_LABEL[u.role as Role] ?? u.role}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="space-y-2 border-t pt-4">
            <legend className="font-semibold text-slate-800">Contas que aparecem na nova despesa</legend>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {contas.map((a) => (
                <label key={a.id} className="flex items-center gap-2 text-[13px]">
                  <input type="checkbox" name="contas" value={a.id} defaultChecked={a.showInExpenses} className="size-4 accent-brand-700" />
                  <span className="tabular-nums text-slate-500">{a.code}</span> {a.name}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="flex justify-end border-t pt-3">
            <Submit>Salvar</Submit>
          </div>
        </ActionForm>
      </Page>
    </>
  );
}
