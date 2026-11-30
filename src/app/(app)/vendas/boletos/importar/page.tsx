// Spec 13 [Z2]: importar o retorno de cobrança CNAB 240 e ver o resultado de cada ocorrência.
import Link from "next/link";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { exigirEscrita } from "@/lib/permissoes";
import { formatDate } from "@/lib/contabil/datas";
import { cobrancaAtiva, linhasDoRetorno, type LinhaResumo } from "@/lib/servicos/boletos";
import { importarRetornoAcao } from "@/app/acoes/boletos";
import { PageHeader, Page, Alert } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ActionForm, Submit } from "@/components/ui/form";
import { ArquivoComLimite } from "@/components/arquivos/arquivo-com-limite";
import { LIMITES_ARQUIVO } from "@/components/arquivos/limites";
import { param, type SearchParams } from "@/lib/utils";

export const metadata: Metadata = { title: "Importar retorno de cobrança" };

const RESULTADO: Record<LinhaResumo["resultado"], { rotulo: string; cor: string }> = {
  APLICADA: { rotulo: "Aplicada", cor: "text-emerald-700" },
  SEM_EFEITO: { rotulo: "Sem efeito", cor: "text-slate-600" },
  CONFERIR: { rotulo: "Conferir", cor: "text-amber-700" },
  JA_IMPORTADA: { rotulo: "Já importada", cor: "text-slate-500" },
  NAO_ENCONTRADO: { rotulo: "Sem boleto", cor: "text-amber-700" },
  ERRO: { rotulo: "Erro", cor: "text-rose-700" },
};

export default async function ImportarRetorno({ searchParams }: { searchParams: SearchParams }) {
  await exigirEscrita("/vendas/boletos");
  const sp = await searchParams;
  const ativa = await cobrancaAtiva();
  const id = param(sp, "retorno");
  const retorno = id ? await prisma.retornoCobranca.findUnique({ where: { id } }) : null;
  const anterior = retorno ? await prisma.retornoCobranca.findFirst({ where: { hash: retorno.hash, bankAccountId: retorno.bankAccountId, importadoEm: { lt: retorno.importadoEm } }, orderBy: { importadoEm: "asc" } }) : null;
  const linhas = retorno ? linhasDoRetorno(retorno.resumo) : [];
  return (
    <>
      <PageHeader
        crumbs={[
          { label: "Vendas", href: "/vendas" },
          { label: "Cobrança por boleto", href: "/vendas/boletos" },
        ]}
        title="Importar retorno de cobrança"
      />
      <Page narrow className="space-y-4">
        {!ativa ? (
          <Alert tone="info">
            O boleto está desligado. Ligue em <Link href="/configuracoes/pagamentos-online" className="link">Configurações › Pagamentos online</Link> para importar o retorno.
          </Alert>
        ) : (
          <Card>
            <CardHeader title="Arquivo de retorno" subtitle="CNAB 240 de cobrança, como o banco entrega (.ret ou .txt)" />
            <CardBody className="space-y-2 text-[13px]">
              <ActionForm action={importarRetornoAcao} className="flex flex-wrap items-end gap-3">
                <label className="min-w-[260px] flex-1">
                  <span className="field-label">Arquivo</span>
                  <ArquivoComLimite limite={LIMITES_ARQUIVO.retornoCobranca} name="arquivo" accept=".ret,.txt,.cnab,text/plain" required />
                </label>
                <Submit>Importar</Submit>
              </ActionForm>
              <p className="text-[12px] text-slate-500">
                Liquidação registra o pagamento da fatura na conta de cobrança, na data do crédito, e a tarifa vai para despesa bancária. Rejeição aparece na fatura com o motivo. Importar o mesmo arquivo de novo não repete nada. Com a variável COBRANCA_RETORNO_DIR, a rotina boletos:retorno importa sozinha os arquivos da pasta.
              </p>
            </CardBody>
          </Card>
        )}

        {retorno && (
          <Card>
            <CardHeader title={retorno.arquivo} subtitle={`Importado em ${formatDate(retorno.importadoEm)} por ${retorno.userName}`} />
            <CardBody className="space-y-3 text-[13px]">
              {anterior && <Alert tone="info">Este arquivo já tinha sido importado em {formatDate(anterior.importadoEm)}. O que já estava aplicado não foi feito de novo.</Alert>}
              <p className="text-slate-700">
                {retorno.aplicadas} aplicada(s) · {retorno.jaImportadas} já importada(s) · {retorno.naoEncontradas} sem boleto · {retorno.erros} com erro
              </p>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="border-y bg-slate-50">
                    <tr>
                      <th className="th">Linha</th>
                      <th className="th">Ocorrência</th>
                      <th className="th">Nosso número</th>
                      <th className="th">Fatura</th>
                      <th className="th">Resultado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {linhas.map((l) => (
                      <tr key={l.linha}>
                        <td className="td tabular-nums">{l.linha}</td>
                        <td className="td">
                          {l.codigo} {l.descricao}
                        </td>
                        <td className="td tabular-nums">{l.nossoNumero}</td>
                        <td className="td">
                          {l.documentId ? (
                            <Link href={`/vendas/faturas/${l.documentId}`} className="link">
                              {l.fatura}
                            </Link>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="td">
                          <span className={`font-medium ${RESULTADO[l.resultado]?.cor ?? ""}`}>{RESULTADO[l.resultado]?.rotulo ?? l.resultado}</span>
                          <span className="block text-[12px] text-slate-600">{l.mensagem}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardBody>
          </Card>
        )}
      </Page>
    </>
  );
}
