import { exigirAdmin } from "@/lib/permissoes";
import { prisma } from "@/lib/db";
import { estadoCalculadora } from "@/lib/fiscal/reforma";
import { PageHeader, Page } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { ActionButton, ActionForm, Submit } from "@/components/ui/form";
import { Field, Input, Select } from "@/components/ui/input";
import { salvarAliquotaNominal, salvarAliquotaSimples, salvarReforma, testarCalculadora } from "@/app/acoes/reforma";

export const metadata = { title: "Reforma tributária" };

/** As alíquotas nominais só entram no cálculo a partir de 2027 (em 2026 a calculadora proíbe o campo). */
const ANO_MINIMO = 2027;

export default async function ReformaTributaria() {
  await exigirAdmin("/configuracoes");
  const empresa = await prisma.company.findFirstOrThrow();
  const nominais = await prisma.aliquotaNominal.findMany({ orderBy: { ano: "desc" } });
  const efetivas = await prisma.aliquotaSimples.findMany({ orderBy: { competencia: "desc" } });
  const estado = await estadoCalculadora();
  // O env (CALCULADORA_URL / CALCULADORA_SN_URL) vale mais que o campo da empresa.
  const envRegular = process.env.CALCULADORA_URL ?? "";
  const envSimples = process.env.CALCULADORA_SN_URL ?? "";
  const simples = empresa.reformaRegime === "SIMPLES";

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Configurações", href: "/configuracoes" }, { label: "Impostos", href: "/configuracoes/impostos" }]}
        title="Reforma tributária"
        sub="CBS, IBS e IS pela calculadora oficial da Receita. Opcional: sem a calculadora, o sistema segue funcionando como antes."
        actions={
          <ActionButton action={testarCalculadora} fields={{}}>Testar</ActionButton>
        }
      />
      <Page narrow className="max-w-[900px] space-y-4">
        {!empresa.reformaAtiva && (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-[13px] text-amber-800 ring-1 ring-amber-200">Cálculo da reforma desligado: os documentos não mostram CBS, IBS e IS.</p>
        )}

        <div className="card space-y-3 p-4">
          <h2 className="font-semibold">Cálculo</h2>
          <ActionForm action={salvarReforma} className="space-y-3">
            <label className="flex items-center gap-2 text-[13px]">
              <input type="checkbox" name="reformaAtiva" defaultChecked={empresa.reformaAtiva} className="size-4 accent-brand-700" />
              Calcular CBS, IBS e IS nos documentos
            </label>
            <Field label="Regime">
              <Select name="reformaRegime" defaultValue={empresa.reformaRegime} className="max-w-xs">
                <option value="REGULAR">Regime regular de IBS e CBS</option>
                <option value="SIMPLES">Simples Nacional</option>
              </Select>
            </Field>
            <label className="flex items-center gap-2 text-[13px]">
              <input type="checkbox" name="reformaContabilizar" defaultChecked={empresa.reformaContabilizar} className="size-4 accent-brand-700" />
              Contabilizar CBS e IBS ao aprovar o documento
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="URL da calculadora (regime regular)" hint="Ex.: http://calc-regular:8080/api">
                <Input name="calculadoraUrl" defaultValue={empresa.calculadoraUrl} placeholder="http://localhost:8080/api" />
                {envRegular && <p className="mt-1 text-[12px] text-amber-700">A variável CALCULADORA_URL do ambiente vale mais que este campo.</p>}
              </Field>
              <Field label="URL da calculadora do Simples" hint="Ex.: http://calc-simples:8082/api">
                <Input name="calculadoraSnUrl" defaultValue={empresa.calculadoraSnUrl} placeholder="http://localhost:8082/api" />
                {envSimples && <p className="mt-1 text-[12px] text-amber-700">A variável CALCULADORA_SN_URL do ambiente vale mais que este campo.</p>}
              </Field>
            </div>
            <Submit>Salvar</Submit>
          </ActionForm>
          <div className="flex min-w-0 flex-wrap items-center gap-2 border-t pt-3 text-[13px]">
            <span className="text-slate-500">Calculadora:</span>
            {/* No ar só quando respondeu a versão sem erro; com erro ou sem versão, está fora. */}
            {estado.ativa && !estado.erro && estado.versao ? <Badge tone="success">No ar</Badge> : <Badge tone="muted">Fora do ar</Badge>}
            <span className="min-w-0 break-all text-slate-600">{estado.regime === "SIMPLES" ? "Simples" : "Regime regular"} · {estado.url || "sem URL configurada"}</span>
            {estado.versao && <Badge tone="info">versão {estado.versao}</Badge>}
            {estado.erro && <span className="min-w-0 break-words text-[12px] text-rose-700">{estado.erro}</span>}
          </div>
        </div>

        <div className="card p-4">
          <h2 className="font-semibold">Alíquotas nominais por ano</h2>
          <p className="mt-1 text-[12.5px] text-slate-500">Percentuais informados pela Receita, usados no regime regular a partir de {ANO_MINIMO} (o ano de 2026 usa os padrões da calculadora).</p>
          <ActionForm action={salvarAliquotaNominal} resetOnOk className="mt-3 flex flex-wrap items-end gap-2">
            <Field label="Ano">
              <Input name="ano" placeholder="2027" inputMode="numeric" className="w-24" />
            </Field>
            <Field label="CBS (%)">
              <Input name="cbs" placeholder="8,8" className="w-28" />
            </Field>
            <Field label="IBS UF (%)">
              <Input name="ibsUf" placeholder="0,05" className="w-28" />
            </Field>
            <Field label="IBS município (%)">
              <Input name="ibsMun" placeholder="0,05" className="w-28" />
            </Field>
            <Submit variant="outline">Cadastrar</Submit>
          </ActionForm>
          {nominais.length > 0 && (
            <table className="mt-4 w-full text-[13px]">
              <thead className="border-b bg-slate-50/80">
                <tr>
                  <th className="th">Ano</th>
                  <th className="th text-right">CBS</th>
                  <th className="th text-right">IBS UF</th>
                  <th className="th text-right">IBS município</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {nominais.map((a) => (
                  <tr key={a.ano}>
                    <td className="td font-medium">{a.ano}</td>
                    <td className="td num text-right">{a.cbs.toLocaleString("pt-BR")}%</td>
                    <td className="td num text-right">{a.ibsUf.toLocaleString("pt-BR")}%</td>
                    <td className="td num text-right">{a.ibsMun.toLocaleString("pt-BR")}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {simples && (
          <div className="card p-4">
            <h2 className="font-semibold">Alíquotas efetivas do Simples por mês</h2>
            <p className="mt-1 text-[12.5px] text-slate-500">Percentuais efetivos de CBS e IBS do PGDAS-D, pela competência (AAAA-MM) da data do documento.</p>
            <ActionForm action={salvarAliquotaSimples} resetOnOk className="mt-3 flex flex-wrap items-end gap-2">
              <Field label="Competência">
                <Input name="competencia" placeholder="2027-01" className="w-32" />
              </Field>
              <Field label="CBS (%)">
                <Input name="pCBSSN" placeholder="0,4" className="w-28" />
              </Field>
              <Field label="IBS (%)">
                <Input name="pIBSSN" placeholder="0,2" className="w-28" />
              </Field>
              <Submit variant="outline">Cadastrar</Submit>
            </ActionForm>
            {efetivas.length > 0 && (
              <table className="mt-4 w-full text-[13px]">
                <thead className="border-b bg-slate-50/80">
                  <tr>
                    <th className="th">Competência</th>
                    <th className="th text-right">CBS</th>
                    <th className="th text-right">IBS</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {efetivas.map((a) => (
                    <tr key={a.competencia}>
                      <td className="td font-medium">{a.competencia}</td>
                      <td className="td num text-right">{a.pCBSSN.toLocaleString("pt-BR")}%</td>
                      <td className="td num text-right">{a.pIBSSN.toLocaleString("pt-BR")}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </Page>
    </>
  );
}
