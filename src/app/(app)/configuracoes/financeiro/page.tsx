import { prisma } from "@/lib/db";
import { exigirAdmin } from "@/lib/permissoes";
import { formatDate, toInput, today } from "@/lib/contabil/datas";
import { FUSOS, fimDoExercicio, inicioDoExercicio } from "@/lib/contabil/exercicio";
import { PageHeader, Page } from "@/components/ui/misc";
import { ActionForm, Submit } from "@/components/ui/form";
import { Field, Input, Select } from "@/components/ui/input";
import { salvarFinanceiro } from "@/app/acoes/configuracoes";

export const metadata = { title: "Configurações financeiras" };

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

export default async function Financeiro() {
  await exigirAdmin("/configuracoes");
  const c = await prisma.company.findFirstOrThrow();
  const hoje = today();
  return (
    <>
      <PageHeader crumbs={[{ label: "Configurações", href: "/configuracoes" }]} title="Configurações financeiras" />
      <Page narrow className="max-w-[820px]">
        <ActionForm action={salvarFinanceiro} className="card space-y-5 p-5">
          <section className="space-y-2">
            <h2 className="font-semibold text-slate-800">Exercício fiscal</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Mês de início">
                <Select name="fiscalYearStart" defaultValue={String(c.fiscalYearStart)}>
                  {MESES.map((m, i) => (
                    <option key={m} value={i + 1}>
                      {m} (termina em {MESES[(i + 11) % 12]})
                    </option>
                  ))}
                </Select>
              </Field>
              <p className="self-end pb-2 text-[13px] text-slate-600">
                Exercício atual: {formatDate(inicioDoExercicio(c.fiscalYearStart, hoje))} a <b>{formatDate(fimDoExercicio(c.fiscalYearStart, hoje))}</b>
              </p>
            </div>
          </section>

          <section className="space-y-2 border-t pt-4">
            <h2 className="font-semibold text-slate-800">Datas de bloqueio</h2>
            <p className="text-[12.5px] text-slate-600">Nada é lançado, alterado ou anulado no razão com data até o dia bloqueado. Deixe em branco para não bloquear.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Bloqueio para não administradores" hint="O financeiro não lança até esta data; o administrador ainda pode ajustar.">
                <Input type="date" name="lockDate" defaultValue={toInput(c.lockDate)} />
              </Field>
              <Field label="Bloqueio para todos" hint="Ninguém lança até esta data, nem o administrador. Use para períodos já entregues ao contador.">
                <Input type="date" name="hardLockDate" defaultValue={toInput(c.hardLockDate)} />
              </Field>
            </div>
          </section>

          <section className="space-y-2 border-t pt-4">
            <h2 className="font-semibold text-slate-800">Fuso horário e relatórios</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Fuso horário" hint={`Define o dia de hoje para vencimentos e datas padrão. Hoje: ${formatDate(hoje)}.`}>
                <Select name="timezone" defaultValue={c.timezone}>
                  {FUSOS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.nome}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Regime dos relatórios" hint="Padrão dos relatórios; cada relatório pode trocar na hora.">
                <Select name="reportBasis" defaultValue={c.reportBasis}>
                  <option value="ACCRUAL">Competência (pela data do documento)</option>
                  <option value="CASH">Caixa (pela data do pagamento)</option>
                </Select>
              </Field>
              <Field label="Regime de PIS/COFINS" hint="Não cumulativo: as NF-e de compra creditam PIS (1,65%) e COFINS (7,6%) pela alíquota com crédito.">
                <Select name="pisCofinsRegime" defaultValue={c.pisCofinsRegime}>
                  <option value="NAO_CUMULATIVO">Não cumulativo (com crédito)</option>
                  <option value="CUMULATIVO">Cumulativo (sem crédito de PIS/COFINS)</option>
                </Select>
              </Field>
              <Field label="Empresa industrial (IPI recuperável)" hint="Sim: o IPI das NF-e de compra vira crédito (Impostos a recuperar) e sai da base do PIS/COFINS.">
                <Select name="ipiRecuperavel" defaultValue={c.ipiRecuperavel ? "SIM" : "NAO"}>
                  <option value="NAO">Não</option>
                  <option value="SIM">Sim</option>
                </Select>
              </Field>
            </div>
          </section>

          <div className="flex justify-end border-t pt-3">
            <Submit>Salvar</Submit>
          </div>
        </ActionForm>
      </Page>
    </>
  );
}
