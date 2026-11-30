import Link from "next/link";
import { ArquivoComLimite } from "@/components/arquivos/arquivo-com-limite";
import { LIMITES_ARQUIVO } from "@/components/arquivos/limites";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { exigirEscrita } from "@/lib/permissoes";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { formatDate } from "@/lib/contabil/datas";
import { aliquotasDeCompra, previaDoArquivo } from "@/lib/servicos/compras";
import { criarContaDaNFeAcao, enviarNFe } from "@/app/acoes/compras";
import { PageHeader, Page, Alert } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ActionForm, Submit } from "@/components/ui/form";
import { Select } from "@/components/ui/input";
import { param, type SearchParams } from "@/lib/utils";
import { rotuloDaAutorizacao } from "@/lib/contabil/nfe";

export const metadata: Metadata = { title: "Conta a partir da NF-e" };

export default async function ContaDaNFe({ searchParams }: { searchParams: SearchParams }) {
  await exigirEscrita("/compras/contas");
  const sp = await searchParams;
  const ids = param(sp, "arquivos").split(",").filter(Boolean).slice(0, 20);
  const [previas, fornecedores] = await Promise.all([
    Promise.all(ids.map(async (id) => ({ id, r: await previaDoArquivo(id).catch((e: Error) => ({ erro: e.message })) }))),
    prisma.contact.findMany({ where: { archived: false, isSupplier: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  const aliquotas = await aliquotasDeCompra();
  return (
    <>
      <PageHeader
        crumbs={[
          { label: "Compras", href: "/compras" },
          { label: "Contas a pagar", href: "/compras/contas" },
        ]}
        title="Conta a partir da NF-e"
      />
      <Page narrow className="space-y-4">
        <Card>
          <CardHeader title="Enviar XML" subtitle="Um ou vários arquivos .xml de NF-e (modelo 55), até 5 MB somados" />
          <CardBody>
            <ActionForm action={enviarNFe} className="flex flex-wrap items-end gap-3">
              <label className="min-w-[260px] flex-1">
                <span className="field-label">Arquivos XML</span>
                <ArquivoComLimite limite={LIMITES_ARQUIVO.envioCaixa} name="arquivos" accept=".xml,application/xml,text/xml" multiple required />
              </label>
              <Submit>Ler notas</Submit>
            </ActionForm>
            <p className="mt-2 text-[12px] text-slate-500">
              O arquivo fica na <Link href="/contabilidade/documentos" className="link">caixa de documentos</Link> até virar conta a pagar. PDF ou foto da nota: envie pela caixa e crie a conta pelo editor.
            </p>
          </CardBody>
        </Card>

        {previas.map(({ id, r }) =>
          "erro" in r ? (
            <Alert key={id} tone="danger">
              {r.erro}
            </Alert>
          ) : (
            <Card key={id}>
              <CardHeader title={`NF-e ${r.nota.numero} série ${r.nota.serie}`} subtitle={`${r.arquivo.fileName} · emitida em ${formatDate(r.nota.emissao)} · chave ${r.nota.chave}`} />
              <CardBody className="space-y-3 text-[13px]">
                {r.avisos.map((aviso) => (
                  <Alert key={aviso} tone="warning">
                    {aviso}
                  </Alert>
                ))}
                {r.nota.assinatura.situacao === "VALIDA" && (
                  <p className="text-[12px] text-emerald-700">
                    Assinatura digital conferida ({r.nota.assinatura.algoritmo}): {r.nota.assinatura.titular} · cadeia até {r.nota.assinatura.raiz}
                  </p>
                )}
                {r.nota.protocolo.situacao === "AUTORIZADA" && (
                  <p className="text-[12px] text-emerald-700">
                    {rotuloDaAutorizacao(r.nota.protocolo)}: protocolo {r.nota.protocolo.numero} (cStat {r.nota.protocolo.cStat}) · {r.nota.protocolo.autorizadora?.nome}
                  </p>
                )}
                {r.consultaPublica && (
                  // spec 13 (M1): sempre a chave e o link; só a consulta à SEFAZ mostra cancelamento ou denegação
                  <p className={`text-[12px] ${r.nota.protocolo.situacao === "AUTORIZADA" ? "text-slate-600" : "text-amber-800"}`}>
                    Confira a chave <span className="font-mono">{r.consultaPublica.chave}</span> na{" "}
                    <a href={r.consultaPublica.url} target="_blank" rel="noopener noreferrer" className="underline">
                      Consulta Pública do Portal Nacional da NF-e
                    </a>
                    .
                  </p>
                )}
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <p className="text-[11.5px] font-semibold uppercase text-slate-500">Emitente</p>
                    <p>{r.nota.emitente.nome}</p>
                    <p className="text-slate-500">
                      {r.nota.emitente.tipo} {r.nota.emitente.documento}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11.5px] font-semibold uppercase text-slate-500">Fornecedor</p>
                    <p>{r.fornecedor ? r.fornecedor.name : "Novo: será criado com o nome e o documento da nota"}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-[11.5px] font-semibold uppercase text-slate-500">Total da nota</p>
                    <p className="text-lg font-semibold tabular-nums">{formatBRL(r.nota.totais.nota)}</p>
                    <p className="text-[12px] text-slate-500">
                      ICMS {formatBRL(r.nota.totais.icms)} · IPI {formatBRL(r.nota.totais.ipi)} · PIS {formatBRL(r.nota.totais.pis)} · COFINS {formatBRL(r.nota.totais.cofins)}
                    </p>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead className="border-y bg-slate-50">
                      <tr>
                        <th className="th">Linha da conta</th>
                        <th className="th text-right">Qtd.</th>
                        <th className="th text-right">Preço</th>
                        <th className="th text-right">Valor</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {r.linhas.map((l, i) => (
                        <tr key={i} className={l.credito ? "text-emerald-800" : undefined}>
                          <td className="td">{l.descricao}</td>
                          <td className="td num">{l.quantidade.toLocaleString("pt-BR")}</td>
                          <td className="td num">{formatBRL(l.precoUnitario)}</td>
                          <td className="td num">{formatBRL(Math.round(l.quantidade * l.precoUnitario))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-slate-600">
                  {r.nota.duplicatas.length
                    ? `Duplicatas: ${r.nota.duplicatas.map((d) => `${d.numero} em ${formatDate(d.vencimento)} (${formatBRL(d.valor)})`).join("; ")}.`
                    : "Sem duplicatas: o vencimento segue o prazo do fornecedor."}{" "}
                  As linhas vão para a última conta contábil usada com o fornecedor (ou a padrão de compras); revise no editor.{" "}
                  {r.aliquota?.creditos.length
                    ? `Crédito de ${r.aliquota.creditos.join(", ")} pela alíquota ${r.aliquota.name}: o imposto recuperável vai para a conta de ativo do crédito, não para a despesa.`
                    : "Sem crédito de impostos pela alíquota padrão da conta; escolha uma alíquota com crédito abaixo, se for o caso."}
                </p>
                {r.existente ? (
                  <Alert tone="warning">
                    Esta nota já foi importada na conta a pagar{" "}
                    <Link href={`/compras/contas/${r.existente.id}`} className="link">
                      {r.existente.number}
                    </Link>
                    .
                  </Alert>
                ) : r.arquivo.status === "ATTACHED" ? (
                  <Alert tone="info">Este arquivo já está anexado a um registro.</Alert>
                ) : (
                  <ActionForm action={criarContaDaNFeAcao} className="flex flex-wrap items-end gap-3 border-t pt-3">
                    <input type="hidden" name="id" value={id} />
                    <input type="hidden" name="taxRateIdMostrada" value={r.aliquota?.id ?? "nenhuma"} />
                    {ids.length > 1 && <input type="hidden" name="resto" value="1" />}
                    <label className="min-w-[240px]">
                      <span className="field-label">Fornecedor</span>
                      <Select name="contactId" defaultValue={r.fornecedor?.id ?? ""}>
                        <option value="">{r.fornecedor ? r.fornecedor.name : "Criar pelo CNPJ da nota"}</option>
                        {fornecedores
                          .filter((f) => f.id !== r.fornecedor?.id)
                          .map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.name}
                            </option>
                          ))}
                      </Select>
                    </label>
                    <label className="min-w-[240px]">
                      <span className="field-label">Crédito de impostos</span>
                      <Select name="taxRateId" defaultValue="">
                        <option value="">{r.aliquota ? `A da prévia (${r.aliquota.name})` : "A da prévia (sem crédito)"}</option>
                        <option value="nenhuma">Sem crédito</option>
                        {aliquotas.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </Select>
                    </label>
                    {r.nota.duplicatas.length > 1 && (
                      <label className="flex items-center gap-2 self-center text-[13px] text-slate-700">
                        <input type="checkbox" name="porParcela" className="size-4 accent-brand-700" /> Uma conta por parcela
                      </label>
                    )}
                    <Submit>Criar conta a pagar</Submit>
                  </ActionForm>
                )}
              </CardBody>
            </Card>
          ),
        )}
      </Page>
    </>
  );
}
