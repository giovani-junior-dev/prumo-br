import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { exigirAdmin } from "@/lib/permissoes";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { listarRegrasAprovacao, TIPOS_APROVACAO } from "@/lib/servicos/aprovacao";
import { excluirRegraAprovacaoAcao, salvarRegraAprovacaoAcao } from "@/app/acoes/compras";
import { PageHeader, Page, EmptyState } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ActionButton, ActionForm, Submit } from "@/components/ui/form";
import { Field, Input, Select } from "@/components/ui/input";

export const metadata: Metadata = { title: "Regras de aprovação" };

const PAPEIS: Record<string, string> = { ADMIN: "Qualquer administrador", FINANCEIRO: "Qualquer usuário financeiro (ou administrador)" };
const reais = (c: number) => (c / 100).toFixed(2).replace(".", ",");

export default async function Aprovacoes() {
  await exigirAdmin("/configuracoes");
  const [regras, usuarios] = await Promise.all([listarRegrasAprovacao(), prisma.user.findMany({ where: { active: true, role: { in: ["ADMIN", "FINANCEIRO"] } }, orderBy: { name: "asc" } })]);
  const nomes = new Map(usuarios.map((u) => [u.id, u.name]));
  const quem = (r: { approverId: string | null; approverRole: string | null }) => (r.approverId ? (nomes.get(r.approverId) ?? "Usuário inativo") : (PAPEIS[r.approverRole ?? ""] ?? "—"));
  const aprovador = (
    <Select name="aprovador" required>
      <optgroup label="Papel">
        {Object.entries(PAPEIS).map(([k, v]) => (
          <option key={k} value={`papel:${k}`}>
            {v}
          </option>
        ))}
      </optgroup>
      <optgroup label="Pessoa">
        {usuarios.map((u) => (
          <option key={u.id} value={`usuario:${u.id}`}>
            {u.name}
          </option>
        ))}
      </optgroup>
    </Select>
  );
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Configurações", href: "/configuracoes" }]}
        title="Regras de aprovação"
        sub="A regra de maior valor mínimo que o total do documento alcança decide quem aprova. Sem regra, qualquer administrador ou usuário financeiro aprova."
      />
      <Page narrow className="space-y-4">
        <Card>
          <CardHeader title="Nova regra" />
          <CardBody>
            <ActionForm action={salvarRegraAprovacaoAcao} resetOnOk className="grid items-end gap-3 sm:grid-cols-[180px_160px_1fr_auto]">
              <Field label="Documento">
                <Select name="docType" required>
                  {Object.entries(TIPOS_APROVACAO).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="A partir de (R$)">
                <Input name="minAmount" inputMode="decimal" placeholder="0,00" className="text-right" />
              </Field>
              <Field label="Quem aprova">{aprovador}</Field>
              <Submit>Adicionar</Submit>
            </ActionForm>
          </CardBody>
        </Card>
        {(Object.keys(TIPOS_APROVACAO) as (keyof typeof TIPOS_APROVACAO)[]).map((tipo) => {
          const doTipo = regras.filter((r) => r.docType === tipo);
          return (
            <Card key={tipo}>
              <CardHeader title={TIPOS_APROVACAO[tipo]} subtitle={doTipo.length ? `${doTipo.length} regra(s)` : "Sem regra: qualquer administrador ou financeiro aprova"} />
              <CardBody className="px-0 pb-1 pt-0">
                {doTipo.length === 0 ? (
                  <EmptyState title="Nenhuma regra" />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-[13px]">
                    <thead className="border-y bg-slate-50">
                      <tr>
                        <th className="th">A partir de</th>
                        <th className="th">Quem aprova</th>
                        <th className="th" />
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {doTipo.map((r) => (
                        <tr key={r.id}>
                          <td className="td">
                            <ActionForm action={salvarRegraAprovacaoAcao} className="flex items-center gap-2">
                              <input type="hidden" name="id" value={r.id} />
                              <input type="hidden" name="docType" value={r.docType} />
                              <input type="hidden" name="aprovador" value={r.approverId ? `usuario:${r.approverId}` : `papel:${r.approverRole}`} />
                              <Input name="minAmount" defaultValue={reais(r.minAmount)} inputMode="decimal" className="h-8 w-32 text-right" aria-label="Valor mínimo" />
                              <Submit size="sm" variant="outline">
                                Salvar
                              </Submit>
                            </ActionForm>
                          </td>
                          <td className="td">
                            {quem(r)} <span className="text-slate-500">· totais de {formatBRL(r.minAmount)} em diante</span>
                          </td>
                          <td className="td text-right">
                            <ActionButton action={excluirRegraAprovacaoAcao} fields={{ id: r.id }} size="sm" variant="ghost" confirm="Excluir esta regra?">
                              Excluir
                            </ActionButton>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                )}
              </CardBody>
            </Card>
          );
        })}
      </Page>
    </>
  );
}
