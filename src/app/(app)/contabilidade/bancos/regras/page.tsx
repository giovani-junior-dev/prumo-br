import Link from "next/link";
import type { Metadata } from "next";
import { ArrowDown, ArrowUp, Plus } from "lucide-react";
import { prisma } from "@/lib/db";
import { canWrite, currentUser } from "@/lib/permissoes";
import { listarRegras } from "@/lib/servicos/regras-bancarias";
import { CAMPOS, OPERADORES, TIPOS_REGRA } from "@/lib/contabil/regras-bancarias";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { PageHeader, Page, EmptyState } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ActionButton } from "@/components/ui/form";
import { Select } from "@/components/ui/input";
import { alternarRegraBancaria, excluirRegraBancaria, moverRegraBancaria } from "@/app/acoes/regras-bancarias";
import { param, type SearchParams } from "@/lib/utils";

export const metadata: Metadata = { title: "Regras bancárias" };

export default async function Regras({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const conta = param(sp, "conta");
  const user = await currentUser();
  const write = canWrite(user.role);
  const [regras, banks, accounts] = await Promise.all([
    listarRegras(conta ? { bankAccountId: conta } : {}),
    prisma.bankAccount.findMany({ include: { account: true }, orderBy: { account: { code: "asc" } } }),
    prisma.account.findMany({ select: { id: true, code: true, name: true } }),
  ]);
  const nomeBanco = new Map(banks.map((b) => [b.id, b.account.name]));
  const nomeConta = new Map(accounts.map((a) => [a.id, `${a.code} · ${a.name}`]));
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Contas bancárias", href: "/contabilidade/bancos" }]}
        title="Regras bancárias"
        actions={
          write && (
            <Button asChild>
              <Link href="/contabilidade/bancos/regras/nova">
                <Plus /> Nova regra
              </Link>
            </Button>
          )
        }
      />
      <Page narrow className="space-y-3">
        <p className="text-[13px] text-slate-600">
          Na conciliação, cada linha do extrato é testada contra as regras na ordem abaixo; vale a primeira que casar. A linha aparece com a sugestão da regra e o botão OK grava o lançamento com o rateio.
        </p>
        <form className="card flex items-center gap-2 p-3" action="/contabilidade/bancos/regras">
          <Select name="conta" defaultValue={conta} className="max-w-xs" aria-label="Conta bancária">
            <option value="">Todas as contas</option>
            {banks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.account.name}
              </option>
            ))}
          </Select>
          <Button type="submit" variant="outline">
            Filtrar
          </Button>
        </form>
        <div className="card">
          {regras.length === 0 ? (
            <EmptyState title="Nenhuma regra bancária" description="Crie regras para tarifas, IOF e outros lançamentos que se repetem no extrato." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
              <thead className="border-b bg-slate-50/80">
                <tr>
                  <th className="th w-16">Ordem</th>
                  <th className="th">Regra</th>
                  <th className="th">Quando</th>
                  <th className="th">Lança em</th>
                  <th className="th">Conta</th>
                  <th className="th w-40" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {regras.map((r, i) => (
                  <tr key={r.id} className={r.active ? "" : "text-slate-400"}>
                    <td className="td">
                      {write && (
                        <span className="flex gap-0.5">
                          {i > 0 && (
                            <ActionButton action={moverRegraBancaria} fields={{ id: r.id, dir: "subir" }} size="sm" variant="ghost">
                              <ArrowUp aria-label="Subir" />
                            </ActionButton>
                          )}
                          {i < regras.length - 1 && (
                            <ActionButton action={moverRegraBancaria} fields={{ id: r.id, dir: "descer" }} size="sm" variant="ghost">
                              <ArrowDown aria-label="Descer" />
                            </ActionButton>
                          )}
                        </span>
                      )}
                    </td>
                    <td className="td">
                      <Link href={`/contabilidade/bancos/regras/${r.id}`} className="link font-medium">
                        {r.name}
                      </Link>
                      <span className="block text-[12px] text-slate-500">{TIPOS_REGRA[r.kind]}</span>
                      {!r.active && <Badge tone="neutral">Pausada</Badge>}
                    </td>
                    <td className="td text-[12px] text-slate-600">
                      {r.conditions.map((c, k) => (
                        <span key={k} className="block">
                          {k > 0 && (r.matchMode === "ALL" ? "e " : "ou ")}
                          {CAMPOS[c.campo]} {OPERADORES[c.op]} “{c.valor}”{c.op === "entre" ? ` e “${c.valor2}”` : ""}
                        </span>
                      ))}
                    </td>
                    <td className="td text-[12px] text-slate-600">
                      {r.kind === "TRANSFER"
                        ? `Transferência com ${nomeBanco.get(r.transferBankAccountId ?? "") ?? "—"}`
                        : r.lines.map((l, k) => (
                            <span key={k} className="block">
                              {nomeConta.get(l.accountId) ?? "—"} · {l.fixo ? formatBRL(l.fixo) : `${String(l.percentual).replace(".", ",")}%`}
                            </span>
                          ))}
                    </td>
                    <td className="td text-slate-600">{r.bankAccountId ? nomeBanco.get(r.bankAccountId) : "Todas"}</td>
                    <td className="td">
                      {write && (
                        <span className="flex justify-end gap-1">
                          <ActionButton action={alternarRegraBancaria} fields={{ id: r.id }} size="sm" variant="ghost">
                            {r.active ? "Pausar" : "Ativar"}
                          </ActionButton>
                          <ActionButton action={excluirRegraBancaria} fields={{ id: r.id }} size="sm" variant="ghost" confirm="Excluir esta regra? As conciliações já feitas não mudam.">
                            Excluir
                          </ActionButton>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </div>
      </Page>
    </>
  );
}
