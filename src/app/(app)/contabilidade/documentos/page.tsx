import type { Metadata } from "next";
import { FolderPlus } from "lucide-react";
import { prisma } from "@/lib/db";
import { canWrite, currentUser } from "@/lib/permissoes";
import { contarCaixa, contarNaCaixa, listarCaixa, listarPastas, type AbaCaixa } from "@/lib/servicos/documentos-recebidos";
import { DOC_META } from "@/lib/servicos/documentos";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { formatDate, toInput, today } from "@/lib/contabil/datas";
import { PageHeader, Page, EmptyState, Alert } from "@/components/ui/misc";
import { Tabs } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { ActionButton, FormDialog } from "@/components/ui/form";
import { Field, Input, Select } from "@/components/ui/input";
import { EnvioDocumentos } from "@/components/documentos-recebidos/envio";
import { BotaoDaCaixa, DialogosDaCaixa } from "@/components/documentos-recebidos/dialogos-caixa";
import { arquivarDocumentoRecebido, criarPastaDocumentos, excluirDocumento, excluirPastaDocumentos, renomearPastaDocumentos, restaurarDocumentoRecebido } from "@/app/acoes/documentos-recebidos";
import { param, type SearchParams } from "@/lib/utils";
import { lerLista } from "@/lib/listas";
import { Paginacao } from "@/components/listas/paginacao";
import { errosDaCaixaDeEmail } from "@/lib/servicos/email-entrada";

export const metadata: Metadata = { title: "Caixa de documentos" };

const ABAS: { key: AbaCaixa; label: string }[] = [
  { key: "entrada", label: "Caixa de entrada" },
  { key: "pastas", label: "Pastas" },
  { key: "arquivados", label: "Arquivados" },
];

const tamanho = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1).replace(".", ",")} MB`);

export default async function Documentos({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const aba = ABAS.find((a) => a.key === param(sp, "aba"))?.key ?? "entrada";
  const pasta = param(sp, "pasta");
  const user = await currentUser();
  const write = canWrite(user.role);
  const filtro = { aba, pasta: aba === "pastas" ? pasta : undefined };
  const lista = lerLista(sp, { ordens: ["recentes"], padrao: "recentes" });
  const [arquivos, total, contagem, pastas, errosEmail] = await Promise.all([listarCaixa(filtro, { skip: lista.skip, take: lista.take }), contarNaCaixa(filtro), contarCaixa(), listarPastas(), errosDaCaixaDeEmail()]);
  const [fornecedores, clientes, contasDespesa, documentos, despesas] = write
    ? await Promise.all([
        prisma.contact.findMany({ where: { archived: false, isSupplier: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
        prisma.contact.findMany({ where: { archived: false, isCustomer: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
        prisma.account.findMany({ where: { archived: false, type: { in: ["EXPENSE", "DIRECT_COST"] } }, orderBy: { code: "asc" } }),
        prisma.document.findMany({ where: { status: { not: "VOIDED" } }, include: { contact: true }, orderBy: { issueDate: "desc" }, take: 300 }),
        prisma.expenseClaim.findMany({ orderBy: { date: "desc" }, take: 100 }),
      ])
    : [[], [], [], [], []];
  const registros = [
    ...documentos.map((d) => ({ valor: `Document:${d.id}`, rotulo: `${DOC_META[d.type as keyof typeof DOC_META]?.label ?? d.type} ${d.number} · ${d.contact.name} · ${formatBRL(d.total)}` })),
    ...despesas.map((e) => ({ valor: `ExpenseClaim:${e.id}`, rotulo: `Despesa ${e.number} · ${e.payee} · ${formatBRL(e.amount)}` })),
  ];
  const href = (k: string, extra = "") => `/contabilidade/documentos?aba=${k}${extra}`;
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Contabilidade", href: "/contabilidade/bancos" }]}
        title="Caixa de documentos"
        actions={
          write &&
          aba === "pastas" && (
            <FormDialog
              title="Nova pasta"
              action={criarPastaDocumentos}
              trigger={
                <Button variant="outline">
                  <FolderPlus /> Nova pasta
                </Button>
              }
            >
              <Field label="Nome">
                <Input name="nome" required />
              </Field>
            </FormDialog>
          )
        }
      >
        <Tabs active={aba} items={ABAS.map((a) => ({ key: a.key, label: a.label, href: href(a.key), count: contagem[a.key] }))} />
      </PageHeader>
      <Page className="space-y-3">
        {param(sp, "enviar") === "1" && write && <Alert tone="info">Escolha ou arraste os arquivos para a caixa de entrada.</Alert>}
        {write && aba !== "arquivados" && <EnvioDocumentos pasta={aba === "pastas" ? pasta : ""} destacar={param(sp, "enviar") === "1"} />}
        {!write && <Alert tone="warning">Seu perfil é somente leitura: dá para ver e baixar os arquivos.</Alert>}
        {aba === "entrada" && errosEmail.length > 0 && (
          <Alert tone="warning">
            <p className="font-medium">Mensagens do e-mail que não entraram depois de 3 tentativas (últimos 30 dias). Elas ficaram como lidas na caixa de e-mail; reenvie os anexos ou envie por aqui.</p>
            <ul className="mt-1 space-y-0.5 text-[12.5px]">
              {errosEmail.map((e) => (
                <li key={e.id}>
                  {formatDate(e.createdAt)} · {e.from || "(sem remetente)"} · {e.subject || "(sem assunto)"}: {e.reason}
                </li>
              ))}
            </ul>
          </Alert>
        )}

        {aba === "pastas" && (
          <div className="card flex flex-wrap items-center gap-2 p-3 text-[13px]">
            {pastas.length === 0 && <span className="text-slate-500">Nenhuma pasta. Crie uma para organizar os arquivos.</span>}
            {pastas.map((p) => (
              <span key={p.id} className={`flex items-center gap-1 rounded-md border px-2 py-1 ${p.name === pasta ? "border-brand-600 bg-brand-50" : ""}`}>
                <a href={href("pastas", `&pasta=${encodeURIComponent(p.name)}`)} className="font-medium text-brand-800 hover:underline">
                  {p.name}
                </a>
                {write && (
                  <>
                    <FormDialog title={`Renomear ${p.name}`} action={renomearPastaDocumentos} trigger={<Button size="sm" variant="ghost">Renomear</Button>}>
                      <input type="hidden" name="id" value={p.id} />
                      <Field label="Nome">
                        <Input name="nome" defaultValue={p.name} required />
                      </Field>
                    </FormDialog>
                    <ActionButton action={excluirPastaDocumentos} fields={{ id: p.id }} size="sm" variant="ghost" confirm="Excluir a pasta? Os arquivos dela voltam para a caixa de entrada.">
                      Excluir
                    </ActionButton>
                  </>
                )}
              </span>
            ))}
          </div>
        )}

        <DialogosDaCaixa
          fornecedores={fornecedores}
          clientes={clientes}
          contasDespesa={contasDespesa.map((c) => ({ id: c.id, code: c.code, name: c.name }))}
          registros={registros}
          pastas={pastas.map((p) => ({ id: p.id, name: p.name }))}
          hoje={toInput(today())}
        >
          <div className="card">
            {arquivos.length === 0 ? (
              <EmptyState title={aba === "arquivados" ? "Nenhum arquivo arquivado" : aba === "pastas" ? "Nenhum arquivo nesta pasta" : "Caixa de entrada vazia"} description="Envie boletos, notas e recibos para lançar depois." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                <thead className="border-b bg-slate-50/80">
                  <tr>
                    <th className="th">Arquivo</th>
                    {aba === "pastas" && <th className="th">Pasta</th>}
                    <th className="th">Enviado</th>
                    <th className="th text-right">Tamanho</th>
                    <th className="th" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {arquivos.map((a) => {
                    const xml = a.fileName.toLowerCase().endsWith(".xml");
                    return (
                      <tr key={a.id} className="align-top hover:bg-slate-50/70">
                        <td className="td">
                          <a href={`/api/anexos/${a.id}`} target="_blank" rel="noreferrer" className="link font-medium">
                            {a.fileName}
                          </a>
                          {a.description && <span className="block text-[12px] text-slate-500">{a.description}</span>}
                        </td>
                        {aba === "pastas" && <td className="td text-slate-600">{a.folder}</td>}
                        <td className="td whitespace-nowrap text-slate-600">
                          {formatDate(a.createdAt)}
                          <span className="block text-[12px] text-slate-500">{a.uploadedBy}</span>
                        </td>
                        <td className="td num">{tamanho(a.size)}</td>
                        <td className="td">
                          {write && (
                            <span className="flex flex-wrap justify-end gap-1">
                              {aba !== "arquivados" && (
                                <>
                                  <BotaoDaCaixa acao="BILL" arquivo={{ id: a.id, xml }}>
                                    Conta a pagar
                                  </BotaoDaCaixa>
                                  <BotaoDaCaixa acao="INVOICE" arquivo={{ id: a.id, xml }}>
                                    Fatura
                                  </BotaoDaCaixa>
                                  <BotaoDaCaixa acao="despesa" arquivo={{ id: a.id, xml }}>
                                    Despesa
                                  </BotaoDaCaixa>
                                  <BotaoDaCaixa acao="anexar" arquivo={{ id: a.id, xml }}>
                                    Anexar
                                  </BotaoDaCaixa>
                                  <BotaoDaCaixa acao="mover" arquivo={{ id: a.id, xml }}>
                                    Mover
                                  </BotaoDaCaixa>
                                  <ActionButton action={arquivarDocumentoRecebido} fields={{ id: a.id }} size="sm" variant="ghost">
                                    Arquivar
                                  </ActionButton>
                                </>
                              )}
                              {aba === "arquivados" && (
                                <ActionButton action={restaurarDocumentoRecebido} fields={{ id: a.id }} size="sm" variant="ghost">
                                  Restaurar
                                </ActionButton>
                              )}
                              <ActionButton action={excluirDocumento} fields={{ id: a.id }} size="sm" variant="ghost" confirm="Excluir este arquivo? Não dá para desfazer.">
                                Excluir
                              </ActionButton>
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            )}
            <Paginacao base="/contabilidade/documentos" sp={Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]))} lista={lista} total={total} />
          </div>
        </DialogosDaCaixa>
      </Page>
    </>
  );
}
