import { Plus } from "lucide-react";
import Link from "next/link";
import { prisma } from "@/lib/db";
import { exigirAdmin } from "@/lib/permissoes";
import { PageHeader, Page } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ActionButton, FormDialog } from "@/components/ui/form";
import { Field, Input, Select } from "@/components/ui/input";
import { salvarAliquota, arquivarAliquota } from "@/app/acoes/config";

export const metadata = { title: "Alíquotas de imposto" };

const KIND: Record<string, string> = { SALES: "Vendas", PURCHASES: "Compras", EXEMPT: "Isento" };

function Fields({ r }: { r?: { id: string; name: string; kind: string; components: { name: string; rate: number }[] } }) {
  return (
    <>
      <input type="hidden" name="id" value={r?.id ?? ""} />
      <Field label="Nome">
        <Input name="name" defaultValue={r?.name} required />
      </Field>
      <Field label="Uso">
        <Select name="kind" defaultValue={r?.kind ?? "SALES"}>
          {Object.entries(KIND).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Componentes" hint='Separe por ponto e vírgula. Ex.: "ISS 5; PIS 0,65; COFINS 3"'>
        <Input name="components" defaultValue={r?.components.map((c) => `${c.name} ${c.rate.toLocaleString("pt-BR")}`).join("; ")} />
      </Field>
    </>
  );
}

export default async function Impostos() {
  const user = await exigirAdmin("/configuracoes");
  const admin = user.role === "ADMIN";
  const rates = await prisma.taxRate.findMany({ include: { components: true, _count: { select: { lines: true } } }, orderBy: [{ archived: "asc" }, { name: "asc" }] });
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Configurações", href: "/configuracoes" }]}
        title="Alíquotas de imposto"
        actions={
          admin && (
            <FormDialog
              title="Nova alíquota"
              action={salvarAliquota}
              trigger={
                <Button>
                  <Plus /> Nova alíquota
                </Button>
              }
            >
              <Fields />
            </FormDialog>
          )
        }
      />
      <Page narrow className="max-w-[960px]">
        <p className="mb-3 text-[13px]">
          <Link href="/configuracoes/impostos/reforma" className="font-medium text-brand-700 underline-offset-2 hover:underline">
            Reforma tributária (IBS, CBS e IS)
          </Link>{" "}
          <span className="text-slate-500">— cálculo pela calculadora oficial da Receita, opcional.</span>
        </p>
        <div className="card overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="border-b bg-slate-50/80">
              <tr>
                <th className="th">Alíquota</th>
                <th className="th">Uso</th>
                <th className="th">Componentes</th>
                <th className="th text-right">Taxa efetiva</th>
                <th className="th text-right">Linhas</th>
                <th className="th" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {rates.map((r) => (
                <tr key={r.id} className={r.archived ? "text-slate-400" : ""}>
                  <td className="td font-medium">
                    {r.name} {r.archived && <Badge>Arquivada</Badge>}
                  </td>
                  <td className="td">{KIND[r.kind]}</td>
                  <td className="td text-slate-600">{r.components.length ? r.components.map((c) => `${c.name} ${c.rate.toLocaleString("pt-BR")}%`).join(" + ") : "—"}</td>
                  <td className="td num font-semibold">{r.components.reduce((s, c) => s + c.rate, 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%</td>
                  <td className="td num text-slate-500">{r._count.lines}</td>
                  <td className="td text-right">
                    {admin && r.systemKey && <span className="text-[12px] text-slate-500">Técnica do crédito da NF-e</span>}
                    {admin && !r.systemKey && (
                      <span className="flex justify-end gap-1">
                        <FormDialog title={`Editar ${r.name}`} action={salvarAliquota} trigger={<Button size="sm" variant="ghost">Editar</Button>}>
                          <Fields r={r} />
                        </FormDialog>
                        <ActionButton action={arquivarAliquota} fields={{ id: r.id }} size="sm" variant="ghost">
                          {r.archived ? "Reativar" : "Arquivar"}
                        </ActionButton>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-[12px] text-slate-500">Mudanças valem para novos documentos. Documentos já aprovados mantêm o imposto calculado na aprovação.</p>
      </Page>
    </>
  );
}
