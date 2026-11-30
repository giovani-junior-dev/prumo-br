// Spec 13 [Z2]: boleto da fatura no detalhe do documento: situação no banco, linha digitável,
// rejeição com o motivo, ocorrências do retorno e "Gerar novo boleto".
import Link from "next/link";
import { prisma } from "@/lib/db";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { formatDate } from "@/lib/contabil/datas";
import { formatarLinha } from "@/lib/contabil/boleto";
import { boletosDaFatura, SITUACAO_BOLETO } from "@/lib/servicos/boletos";
import { gerarNovoBoletoAcao } from "@/app/acoes/boletos";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Alert } from "@/components/ui/misc";
import { ActionButton } from "@/components/ui/form";

export async function BoletoDaFatura({ doc, write }: { doc: { id: string; type: string; status: string }; write: boolean }) {
  if (doc.type !== "INVOICE" || doc.status === "DRAFT" || doc.status === "SUBMITTED") return null;
  const ativo = await prisma.contaCobranca.findFirst({ where: { ativo: true } });
  const { boletos, vigente, desatualizado, podeGerarNovo, mostrar } = await boletosDaFatura(doc.id);
  if (!mostrar || (!boletos.length && !ativo)) return null;
  const ultimo = vigente ?? boletos[0] ?? null;
  return (
    <Card>
      <CardHeader title="Boleto" subtitle={ultimo ? SITUACAO_BOLETO[ultimo.status] ?? ultimo.status : undefined} />
      <CardBody className="space-y-3 text-[13px]">
        {ultimo ? (
          <>
            <div className="grid gap-2 sm:grid-cols-4">
              <div>
                <p className="text-[11.5px] font-semibold uppercase text-slate-500">Nosso número</p>
                <p className="tabular-nums">{ultimo.nossoNumeroImpresso}</p>
              </div>
              <div>
                <p className="text-[11.5px] font-semibold uppercase text-slate-500">Vencimento</p>
                <p className="tabular-nums">{formatDate(ultimo.vencimento)}</p>
              </div>
              <div>
                <p className="text-[11.5px] font-semibold uppercase text-slate-500">Valor</p>
                <p className="tabular-nums">{formatBRL(ultimo.valor)}</p>
              </div>
              <div>
                <p className="text-[11.5px] font-semibold uppercase text-slate-500">Pago</p>
                <p className="tabular-nums">{ultimo.valorPago ? `${formatBRL(ultimo.valorPago)} em ${formatDate(ultimo.liquidadoEm)}` : "—"}</p>
              </div>
            </div>
            {ultimo.status === "REGISTRADO" ? (
              <p className="break-all rounded-md bg-slate-50 p-2 font-mono text-[12px] text-slate-700" aria-label="Linha digitável">
                {formatarLinha(ultimo.linhaDigitavel)}
              </p>
            ) : (
              ["EMITIDO", "ENVIADO"].includes(ultimo.status) && <p className="text-slate-500">Aguardando registro no banco: a linha digitável sai no PDF e no link depois que o banco confirmar.</p>
            )}
            {ultimo.status === "REJEITADO" && (
              <Alert tone="danger">
                Rejeitado pelo banco: {ultimo.motivo}. Corrija o cadastro do cliente ou a fatura e gere um boleto novo para a próxima remessa.
              </Alert>
            )}
            {ultimo.status !== "REJEITADO" && ultimo.motivo && <Alert tone="warning">{ultimo.motivo}</Alert>}
            {desatualizado && <Alert tone="warning">O saldo da fatura mudou depois que o boleto foi ao banco ({formatBRL(ultimo.valor)}). Gere um boleto novo: o antigo vai como pedido de baixa na próxima remessa.</Alert>}
            {ultimo.tarifas > 0 && <p className="text-slate-500">Tarifas do banco: {formatBRL(ultimo.tarifas)} (despesa bancária).</p>}
          </>
        ) : (
          <p className="text-slate-500">O boleto é gerado na próxima remessa de cobrança (Vendas › Cobrança por boleto) ou em "Gerar boleto".</p>
        )}
        {boletos.some((b) => b.ocorrencias.length) && (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="border-y bg-slate-50">
                <tr>
                  <th className="th">Data</th>
                  <th className="th">Nosso número</th>
                  <th className="th">Ocorrência do banco</th>
                  <th className="th">Resultado</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {boletos.flatMap((b) =>
                  b.ocorrencias.map((o) => (
                    <tr key={o.id}>
                      <td className="td tabular-nums">{formatDate(o.dataOcorrencia ?? o.createdAt)}</td>
                      <td className="td tabular-nums">{b.nossoNumeroImpresso}</td>
                      <td className="td">
                        {o.codigo} {o.descricao}
                        {o.motivos && <span className="block text-[12px] text-rose-700">{o.motivos}</span>}
                      </td>
                      <td className="td">{o.mensagem}</td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {write && podeGerarNovo && (
            <ActionButton action={gerarNovoBoletoAcao} fields={{ id: doc.id }} confirm={vigente ? "O boleto atual deixa de valer. Gerar um boleto novo?" : undefined}>
              {vigente || boletos.length ? "Gerar novo boleto" : "Gerar boleto"}
            </ActionButton>
          )}
          <Link href="/vendas/boletos" className="link text-[12.5px]">
            Cobrança por boleto
          </Link>
        </div>
      </CardBody>
    </Card>
  );
}
