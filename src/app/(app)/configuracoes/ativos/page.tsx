import { Plus } from "lucide-react";
import { prisma } from "@/lib/db";
import { exigirAdmin } from "@/lib/permissoes";
import { formatDate, toInput } from "@/lib/contabil/datas";
import { METODOS, RATEIOS, type Metodo, type Rateio } from "@/lib/contabil/depreciacao";
import { METODO_LABEL, RATEIO_LABEL, vidaOuTaxa } from "@/lib/ativos/rotulos";
import { PageHeader, Page } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { ActionForm, FormDialog, Submit } from "@/components/ui/form";
import { Field, Input, Select } from "@/components/ui/input";
import { salvarInicioDepreciacao, salvarTipoAtivo } from "@/app/acoes/ativos";

export const metadata = { title: "Ativo imobilizado" };

type Conta = { id: string; code: string; name: string };
type Tipo = { id: string; name: string; assetAccountId: string; accumulatedAccountId: string; expenseAccountId: string; method: string; rate: number | null; lifeMonths: number | null; averaging: string };

const numero = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n).replace(".", ","));

function Contas({ name, contas, value }: { name: string; contas: Conta[]; value?: string }) {
  return (
    <Select name={name} defaultValue={value ?? ""} required>
      <option value="">Escolha a conta</option>
      {contas.map((c) => (
        <option key={c.id} value={c.id}>
          {c.code} · {c.name}
        </option>
      ))}
    </Select>
  );
}

function Campos({ t, imobilizado, despesa }: { t?: Tipo; imobilizado: Conta[]; despesa: Conta[] }) {
  return (
    <>
      {t && <input type="hidden" name="id" value={t.id} />}
      <Field label="Nome do tipo">
        <Input name="name" defaultValue={t?.name} required />
      </Field>
      <Field label="Conta do ativo">
        <Contas name="assetAccountId" contas={imobilizado} value={t?.assetAccountId} />
      </Field>
      <Field label="Depreciação acumulada">
        <Contas name="accumulatedAccountId" contas={imobilizado} value={t?.accumulatedAccountId} />
      </Field>
      <Field label="Despesa de depreciação">
        <Contas name="expenseAccountId" contas={despesa} value={t?.expenseAccountId} />
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Método">
          <Select name="method" defaultValue={t?.method ?? "STRAIGHT_LINE"}>
            {METODOS.map((m) => (
              <option key={m} value={m}>
                {METODO_LABEL[m]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Rateio">
          <Select name="averaging" defaultValue={t?.averaging ?? "FULL_MONTH"}>
            {RATEIOS.map((r) => (
              <option key={r} value={r}>
                {RATEIO_LABEL[r]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Taxa anual (%)">
          <Input name="rate" defaultValue={numero(t?.rate)} className="text-right" inputMode="decimal" />
        </Field>
        <Field label="Vida útil (meses)">
          <Input name="lifeMonths" defaultValue={numero(t?.lifeMonths)} className="text-right" inputMode="numeric" />
        </Field>
      </div>
    </>
  );
}

export default async function ConfigAtivos() {
  await exigirAdmin("/configuracoes");
  const [tipos, contas, company, uso] = await Promise.all([
    prisma.assetType.findMany({ orderBy: { name: "asc" } }),
    prisma.account.findMany({ where: { archived: false, type: { in: ["FIXED_ASSET", "EXPENSE", "DIRECT_COST"] } }, orderBy: { code: "asc" } }),
    prisma.company.findFirst(),
    prisma.asset.groupBy({ by: ["typeId"], _count: { _all: true } }),
  ]);
  const imobilizado = contas.filter((c) => c.type === "FIXED_ASSET");
  const despesa = contas.filter((c) => c.type !== "FIXED_ASSET");
  const nome = new Map(contas.map((c) => [c.id, `${c.code} · ${c.name}`]));
  const qtd = (id: string) => uso.find((u) => u.typeId === id)?._count._all ?? 0;

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Configurações", href: "/configuracoes" }]}
        title="Ativo imobilizado"
        actions={
          <FormDialog
            title="Novo tipo de ativo"
            action={salvarTipoAtivo}
            wide
            trigger={
              <Button>
                <Plus /> Novo tipo
              </Button>
            }
          >
            <Campos imobilizado={imobilizado} despesa={despesa} />
          </FormDialog>
        }
      />
      <Page narrow className="max-w-[980px] space-y-6">
        <section>
          <h2 className="mb-2 font-semibold text-slate-800">Início da depreciação</h2>
          <div className="card p-4 text-[13px]">
            <p className="text-slate-600">
              O sistema deprecia os ativos a partir desta data. Antes dela, a depreciação já deve estar no saldo inicial.{" "}
              {company?.assetStartDate ? <b>Hoje: {formatDate(company.assetStartDate)}.</b> : <b>Hoje: desde o início de cada ativo.</b>}
            </p>
            <ActionForm action={salvarInicioDepreciacao} className="mt-3 flex items-end gap-2">
              <Field label="Depreciar a partir de">
                <Input type="date" name="assetStartDate" defaultValue={toInput(company?.assetStartDate)} />
              </Field>
              <Submit variant="outline">Salvar data</Submit>
            </ActionForm>
          </div>
        </section>

        <section>
          <h2 className="mb-2 font-semibold text-slate-800">Tipos de ativo</h2>
          <div className="card overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="border-b bg-slate-50/80">
                <tr>
                  <th className="th">Tipo</th>
                  <th className="th">Contas</th>
                  <th className="th">Método</th>
                  <th className="th">Vida útil ou taxa</th>
                  <th className="th">Rateio</th>
                  <th className="th text-right">Ativos</th>
                  <th className="th" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {tipos.map((t) => (
                  <tr key={t.id}>
                    <td className="td font-medium text-slate-800">{t.name}</td>
                    <td className="td text-[12px] text-slate-600">
                      <span className="block">{nome.get(t.assetAccountId) ?? "—"}</span>
                      <span className="block">{nome.get(t.accumulatedAccountId) ?? "—"}</span>
                      <span className="block">{nome.get(t.expenseAccountId) ?? "—"}</span>
                    </td>
                    <td className="td">{METODO_LABEL[t.method as Metodo] ?? t.method}</td>
                    <td className="td">{vidaOuTaxa(t)}</td>
                    <td className="td">{RATEIO_LABEL[t.averaging as Rateio] ?? t.averaging}</td>
                    <td className="td num">{qtd(t.id)}</td>
                    <td className="td text-right">
                      <FormDialog title={`Editar ${t.name}`} action={salvarTipoAtivo} wide trigger={<Button size="sm" variant="ghost">Editar</Button>}>
                        <Campos t={t} imobilizado={imobilizado} despesa={despesa} />
                      </FormDialog>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[12px] text-slate-500">Método, taxa e rateio ficam gravados em cada ativo no cadastro. As contas valem para todos os ativos do tipo, inclusive nas próximas rodadas.</p>
        </section>
      </Page>
    </>
  );
}
