import { Plus } from "lucide-react";
import { prisma } from "@/lib/db";
import { exigirAdmin } from "@/lib/permissoes";
import { PageHeader, Page } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormDialog } from "@/components/ui/form";
import { Field, Input } from "@/components/ui/input";
import { salvarMoeda } from "@/app/acoes/config";
import { LIMITES } from "@/lib/limites";

export const metadata = { title: "Moedas" };

function Fields({ c }: { c?: { code: string; name: string; symbol: string; rate: number; enabled: boolean } }) {
  return (
    <>
      <div className="grid grid-cols-[90px_1fr_80px] gap-2">
        <Field label="Código">
          <Input name="code" defaultValue={c?.code} readOnly={!!c} maxLength={LIMITES.moeda} required />
        </Field>
        <Field label="Nome">
          <Input name="name" defaultValue={c?.name} required />
        </Field>
        <Field label="Símbolo">
          <Input name="symbol" defaultValue={c?.symbol} />
        </Field>
      </div>
      <Field label="Cotação (R$ por 1 unidade)">
        <Input name="rate" defaultValue={c ? String(c.rate).replace(".", ",") : ""} disabled={c?.code === "BRL"} />
      </Field>
      <label className="flex items-center gap-2 text-[13px]">
        <input type="checkbox" name="enabled" defaultChecked={c ? c.enabled : true} className="size-4 accent-brand-700" /> Ativa nos documentos
      </label>
    </>
  );
}

export default async function Moedas() {
  const user = await exigirAdmin("/configuracoes");
  const admin = user.role === "ADMIN";
  const currencies = await prisma.currency.findMany({ orderBy: { code: "asc" } });
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Configurações", href: "/configuracoes" }]}
        title="Moedas"
        actions={
          admin && (
            <FormDialog
              title="Nova moeda"
              action={salvarMoeda}
              trigger={
                <Button>
                  <Plus /> Adicionar moeda
                </Button>
              }
            >
              <Fields />
            </FormDialog>
          )
        }
      />
      <Page narrow className="max-w-[820px]">
        <div className="card overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="border-b bg-slate-50/80">
              <tr>
                <th className="th">Moeda</th>
                <th className="th">Símbolo</th>
                <th className="th text-right">Cotação</th>
                <th className="th">Situação</th>
                <th className="th" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {currencies.map((c) => (
                <tr key={c.code}>
                  <td className="td">
                    <b>{c.code}</b> — {c.name} {c.code === "BRL" && <Badge tone="info">Moeda base</Badge>}
                  </td>
                  <td className="td">{c.symbol}</td>
                  <td className="td num">{c.code === "BRL" ? "1,0000" : c.rate.toLocaleString("pt-BR", { minimumFractionDigits: 4 })}</td>
                  <td className="td">{c.enabled ? <Badge tone="success">Ativa</Badge> : <Badge>Inativa</Badge>}</td>
                  <td className="td text-right">
                    {admin && (
                      <FormDialog title={`Editar ${c.code}`} action={salvarMoeda} trigger={<Button size="sm" variant="ghost">Editar</Button>}>
                        <Fields c={c} />
                      </FormDialog>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-[12px] text-slate-500">Relatórios e o razão são sempre em reais (BRL).</p>
      </Page>
    </>
  );
}
