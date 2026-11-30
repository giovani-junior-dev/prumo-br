import { prisma } from "@/lib/db";
import { exigirAdmin } from "@/lib/permissoes";
import { formatBRL, formatNum } from "@/lib/contabil/dinheiro";
import { endOfMonth, formatDate, toInput, today } from "@/lib/contabil/datas";
import { TYPE_LABEL } from "@/lib/rotulos";
import { PageHeader, Page, Alert } from "@/components/ui/misc";
import { ActionButton, ActionForm, Submit } from "@/components/ui/form";
import { Field, Input } from "@/components/ui/input";
import { aberturaAtual, conferenciaAbertura, CONTA_AJUSTE, contasDaAbertura, CONTROLE } from "@/lib/servicos/abertura";
import { bloquearAteAbertura, salvarAbertura } from "@/app/acoes/configuracoes";

export const metadata = { title: "Saldos de abertura" };

export default async function SaldosDeAbertura() {
  await exigirAdmin("/configuracoes");
  const [contas, atual, empresa] = await Promise.all([contasDaAbertura(), aberturaAtual(), prisma.company.findFirstOrThrow()]);
  const hoje = today();
  const data = atual?.date ?? endOfMonth(new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth() - 1, 1, 12)));
  const conferencia = await conferenciaAbertura(data);
  const saldo = new Map<string, number>();
  for (const l of atual?.lines ?? []) saldo.set(l.accountId, (saldo.get(l.accountId) ?? 0) + l.debit - l.credit);
  const ajuste = atual ? await prisma.account.findUnique({ where: { systemKey: CONTA_AJUSTE.systemKey } }) : null;
  const valorAjuste = ajuste ? (saldo.get(ajuste.id) ?? 0) : 0;
  const bloqueado = !!empresa.lockDate && !!atual && empresa.lockDate >= atual.date;

  return (
    <>
      <PageHeader crumbs={[{ label: "Configurações", href: "/configuracoes" }]} title="Saldos de abertura" />
      <Page narrow className="max-w-[960px] space-y-4">
        <Alert tone="info">
          Informe o saldo de cada conta de balanço na data de conversão (o último dia no sistema anterior). Clientes e fornecedores não são digitados: vêm das faturas e contas a pagar em aberto emitidas até essa data. A diferença entre débitos e créditos vai para {CONTA_AJUSTE.code} {CONTA_AJUSTE.name}. Gravar de novo substitui a abertura anterior.
        </Alert>
        {atual && (
          <div className="card flex flex-wrap items-center justify-between gap-3 p-4 text-[13px]">
            <span>
              Abertura em vigor: <b>{formatDate(atual.date)}</b>
              {valorAjuste !== 0 && (
                <>
                  {" "}
                  · ajuste de abertura {valorAjuste > 0 ? "a débito" : "a crédito"} de <b>{formatBRL(Math.abs(valorAjuste))}</b>
                </>
              )}
            </span>
            {bloqueado ? (
              <span className="text-slate-600">Lançamentos bloqueados até {formatDate(empresa.lockDate)}.</span>
            ) : (
              <ActionButton action={bloquearAteAbertura} fields={{}} size="sm">
                Bloquear lançamentos até {formatDate(atual.date)}
              </ActionButton>
            )}
          </div>
        )}
        <ActionForm action={salvarAbertura} className="card">
          <div className="flex items-end gap-3 border-b p-4">
            <Field label="Data de conversão">
              <Input type="date" name="date" defaultValue={toInput(data)} required className="w-44" />
            </Field>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
            <thead className="border-b bg-slate-50/80">
              <tr>
                <th className="th">Conta</th>
                <th className="th">Tipo</th>
                <th className="th w-40 text-right">Débito (R$)</th>
                <th className="th w-40 text-right">Crédito (R$)</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {contas.map((a) => {
                const controle = !!a.systemKey && CONTROLE.includes(a.systemKey);
                const v = saldo.get(a.id) ?? 0;
                const conf = a.systemKey === "AR" ? conferencia.clientes : a.systemKey === "AP" ? conferencia.fornecedores : 0;
                return (
                  <tr key={a.id}>
                    <td className="td">
                      <span className="tabular-nums text-slate-500">{a.code}</span> {a.name}
                      {controle && <span className="block text-[11.5px] text-slate-500">Vem dos documentos em aberto · só para conferência</span>}
                    </td>
                    <td className="td text-slate-600">{TYPE_LABEL[a.type] ?? a.type}</td>
                    {controle ? (
                      <td colSpan={2} className="td text-right tabular-nums text-slate-600">
                        {formatBRL(conf)}
                      </td>
                    ) : (
                      <>
                        <td className="td">
                          <Input name={`d_${a.id}`} defaultValue={v > 0 ? formatNum(v) : ""} aria-label={`Débito ${a.name}`} className="h-8 text-right" inputMode="decimal" />
                        </td>
                        <td className="td">
                          <Input name={`c_${a.id}`} defaultValue={v < 0 ? formatNum(-v) : ""} aria-label={`Crédito ${a.name}`} className="h-8 text-right" inputMode="decimal" />
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
          <div className="flex justify-end border-t p-4">
            <Submit>Gravar saldos de abertura</Submit>
          </div>
        </ActionForm>
      </Page>
    </>
  );
}
