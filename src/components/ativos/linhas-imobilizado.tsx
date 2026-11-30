import Link from "next/link";
import { prisma } from "@/lib/db";
import { canWrite, currentUser } from "@/lib/permissoes";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { Page } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ActionButton } from "@/components/ui/form";
import { registrarDaLinha } from "@/app/acoes/ativos";

/** Na conta a pagar: linhas lançadas em conta de imobilizado, com "Registrar como ativo". */
export async function LinhasImobilizado({ documentId }: { documentId: string }) {
  const doc = await prisma.document.findUnique({ where: { id: documentId }, include: { lines: { orderBy: { position: "asc" } } } });
  if (!doc || doc.type !== "BILL") return null;
  const contas = await prisma.account.findMany({ where: { type: "FIXED_ASSET", id: { in: doc.lines.map((l) => l.accountId).filter((x): x is string => !!x) } } });
  const linhas = doc.lines.filter((l) => contas.some((c) => c.id === l.accountId));
  if (!linhas.length || doc.status === "VOIDED") return null;
  const [user, ativos] = await Promise.all([currentUser(), prisma.asset.findMany({ where: { sourceDocumentLineId: { in: linhas.map((l) => l.id) } } })]);
  const write = canWrite(user.role);
  const aprovada = ["AUTHORISED", "PAID"].includes(doc.status);
  const conta = new Map(contas.map((c) => [c.id, `${c.code} · ${c.name}`]));
  const valor = (l: (typeof linhas)[number]) => (doc.taxMode === "INCLUSIVE" ? l.lineAmount - l.taxAmount : l.lineAmount);

  return (
    <Page narrow className="pt-0">
      <Card>
        <CardHeader title="Ativo imobilizado" subtitle="linhas em conta de imobilizado" />
        <CardBody className="px-0 pb-2">
          {!aprovada && <p className="px-5 pb-2 text-[12.5px] text-slate-500">Aprove a conta a pagar para registrar estas linhas como ativo.</p>}
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <tbody className="divide-y">
                {linhas.map((l) => {
                  const ativo = ativos.find((a) => a.sourceDocumentLineId === l.id);
                  return (
                    <tr key={l.id}>
                      <td className="td">{l.description}</td>
                      <td className="td text-slate-600">{l.accountId ? conta.get(l.accountId) : ""}</td>
                      <td className="td num">{formatBRL(valor(l))}</td>
                      <td className="td text-right">
                        {ativo ? (
                          <Link href={`/contabilidade/ativos/${ativo.id}`} className="link">
                            {ativo.number}
                          </Link>
                        ) : (
                          write &&
                          aprovada && (
                            <ActionButton action={registrarDaLinha} fields={{ lineId: l.id }} size="sm">
                              Registrar como ativo
                            </ActionButton>
                          )
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardBody>
      </Card>
    </Page>
  );
}
