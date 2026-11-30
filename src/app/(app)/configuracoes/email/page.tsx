import { prisma } from "@/lib/db";
import { canWrite, exigirAdmin } from "@/lib/permissoes";
import { formatDate } from "@/lib/contabil/datas";
import { MAX_TENTATIVAS } from "@/lib/email";
import { ocultarLink } from "@/lib/email/link-seguro";
import { CHAVES_MODELO, MODELOS_PADRAO, PLACEHOLDERS, ROTULO_MODELO, renderModelo } from "@/lib/email/modelos";
import { PageHeader, Page, Alert, EmptyState } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs } from "@/components/ui/tabs";
import { ActionButton, ActionForm, FormDialog, Submit } from "@/components/ui/form";
import { Field, Input, Textarea } from "@/components/ui/input";
import { VerMensagem } from "@/components/email/ver-mensagem";
import { estadoEnvio, lerConfigTela } from "@/lib/servicos/servidor";
import { PROVEDORES, ROTULO_PROVEDOR } from "@/lib/email/enviador";
import { FormServidorEnvio } from "@/components/configuracoes/form-servidor-envio";
import { excluirEmail, reenviarEmail, salvarModeloEmail, salvarRemetente, testarEnvio } from "@/app/acoes/email";

export const metadata = { title: "E-mail" };

const STATUS: Record<string, [string, "info" | "success" | "danger"]> = {
  QUEUED: ["Na fila", "info"],
  SENDING: ["Enviando", "info"],
  SENT: ["Enviada", "success"],
  FAILED: ["Com falha", "danger"],
};

const ABAS = [
  { key: "todas", label: "Todas", status: undefined },
  { key: "fila", label: "Na fila", status: "QUEUED" },
  { key: "enviadas", label: "Enviadas", status: "SENT" },
  { key: "falhas", label: "Com falha", status: "FAILED" },
] as const;

const EXEMPLO = { contato: "Maria Souza", numero: "FAT-0042", valor: "R$ 1.250,00", vencimento: "30/11/2026", link: "https://exemplo.com/fatura" };

export default async function ConfiguracoesEmail({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const user = await exigirAdmin("/configuracoes");
  const admin = user.role === "ADMIN";
  const write = canWrite(user.role);
  const aba = ABAS.find((a) => a.key === sp.caixa) ?? ABAS[0];
  const [empresa, salvos, mensagens, contagem, cfgTela, envio] = await Promise.all([
    prisma.company.findFirstOrThrow(),
    prisma.emailTemplate.findMany(),
    prisma.emailMessage.findMany({ where: { status: aba.status }, orderBy: { createdAt: "desc" }, take: 100 }),
    prisma.emailMessage.groupBy({ by: ["status"], _count: true }),
    admin ? lerConfigTela() : Promise.resolve(null),
    admin ? estadoEnvio() : Promise.resolve(null),
  ]);
  const porStatus = new Map(contagem.map((c) => [c.status, c._count]));
  const modelo = (k: (typeof CHAVES_MODELO)[number]) => salvos.find((t) => t.key === k) ?? MODELOS_PADRAO[k];
  const assinar = (body: string) => (empresa.emailSignature ? `${body}\n\n${empresa.emailSignature}` : body);

  return (
    <>
      <PageHeader crumbs={[{ label: "Configurações", href: "/configuracoes" }]} title="E-mail" />
      <Page narrow className="max-w-[980px] space-y-4">
        {admin && cfgTela && envio && (
          <Card>
            <CardHeader title="Servidor de envio" subtitle="de onde os e-mails saem: SMTP, Resend, Brevo ou Mailflare" />
            <CardBody>
              <FormServidorEnvio
                cfg={{
                  provedor: cfgTela.provedor,
                  smtpSalvo: cfgTela.smtpSalvo,
                  apiUrl: cfgTela.apiUrl,
                  caixaId: cfgTela.caixaId,
                  caixaEndereco: cfgTela.caixaEndereco,
                  remetente: cfgTela.remetente,
                  chaveSalva: cfgTela.chaveSalva,
                  origem: envio.origem,
                  ligado: envio.ligado,
                  provedores: PROVEDORES.map((p) => ({ valor: p, rotulo: ROTULO_PROVEDOR[p] })),
                }}
              />
            </CardBody>
          </Card>
        )}

        <Card>
          <CardHeader title="Remetente" subtitle="como os e-mails saem do sistema" />
          <CardBody>
            {cfgTela?.provedor === "MAILFLARE" && (
              <Alert tone="info" className="mb-3">
                No Mailflare, os e-mails saem da caixa configurada em Envio de e-mail.
              </Alert>
            )}
            {admin ? (
              <ActionForm action={salvarRemetente} className="grid gap-3 sm:grid-cols-2">
                <Field label="Remetente" hint={`Vazio usa o e-mail da empresa (${empresa.email}).`}>
                  <Input name="emailFrom" type="email" defaultValue={empresa.emailFrom} placeholder={empresa.email} />
                </Field>
                <Field label="Responder para" hint="Para onde vão as respostas dos clientes.">
                  <Input name="emailReplyTo" type="email" defaultValue={empresa.emailReplyTo} />
                </Field>
                <Field label="Assinatura" className="sm:col-span-2">
                  <Textarea name="emailSignature" rows={3} defaultValue={empresa.emailSignature} placeholder={`Equipe financeira · ${empresa.name}`} />
                </Field>
                <div className="sm:col-span-2">
                  <Submit>Salvar remetente</Submit>
                </div>
              </ActionForm>
            ) : (
              <dl className="grid grid-cols-[140px_1fr] gap-y-1 text-[13px]">
                <dt className="text-slate-500">Remetente</dt>
                <dd>{empresa.emailFrom || empresa.email}</dd>
                <dt className="text-slate-500">Responder para</dt>
                <dd>{empresa.emailReplyTo || "—"}</dd>
                <dt className="text-slate-500">Assinatura</dt>
                <dd className="whitespace-pre-line">{empresa.emailSignature || "—"}</dd>
              </dl>
            )}
          </CardBody>
        </Card>

        {admin && envio && (
          <Card>
            <CardHeader title="Testar envio" subtitle={`manda agora uma mensagem pela configuração atual para ${user.email}`} />
            <CardBody>
              <ActionForm action={testarEnvio} className="flex flex-col items-start gap-2">
                <Submit variant="outline" disabled={!envio.ligado}>
                  Testar envio
                </Submit>
                {!envio.ligado && <span className="text-[12px] text-slate-500">Configure o servidor de envio para poder testar.</span>}
              </ActionForm>
            </CardBody>
          </Card>
        )}

        <Card>
          <CardHeader title="Modelos" subtitle={`campos: ${PLACEHOLDERS.map((p) => `{${p}}`).join(" ")}`} />
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="border-y bg-slate-50/80">
                <tr>
                  <th className="th">Modelo</th>
                  <th className="th">Assunto</th>
                  <th className="th" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {CHAVES_MODELO.map((k) => {
                  const t = modelo(k);
                  const previa = renderModelo({ subject: t.subject, body: assinar(t.body) }, { ...EXEMPLO, empresa: empresa.name });
                  return (
                    <tr key={k}>
                      <td className="td font-medium">
                        {ROTULO_MODELO[k]} {!salvos.some((x) => x.key === k) && <Badge tone="muted">Padrão</Badge>}
                      </td>
                      <td className="td text-slate-600">{t.subject}</td>
                      <td className="td whitespace-nowrap text-right">
                        <VerMensagem rotulo="Prévia" titulo={previa.subject} cabecalho={[["Exemplo", `${EXEMPLO.contato} · ${EXEMPLO.numero}`]]} html={previa.html} />
                        {admin && (
                          <FormDialog title={`Modelo: ${ROTULO_MODELO[k]}`} description={`Campos: ${PLACEHOLDERS.map((p) => `{${p}}`).join(" ")}`} action={salvarModeloEmail} wide trigger={<Button size="sm" variant="ghost">Editar</Button>}>
                            <input type="hidden" name="key" value={k} />
                            <Field label="Assunto">
                              <Input name="subject" defaultValue={t.subject} required />
                            </Field>
                            <Field label="Texto" hint="A assinatura entra no fim automaticamente.">
                              <Textarea name="body" rows={10} defaultValue={t.body} required />
                            </Field>
                          </FormDialog>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>

        <Card>
          <CardHeader title="Caixa de saída" subtitle="últimas 100 mensagens" />
          <div className="mt-2 border-b px-3">
            <Tabs
              active={aba.key}
              items={ABAS.map((a) => ({ key: a.key, label: a.label, href: a.key === "todas" ? "/configuracoes/email" : `/configuracoes/email?caixa=${a.key}`, count: a.status ? porStatus.get(a.status) : undefined }))}
            />
          </div>
          {mensagens.length === 0 ? (
            <EmptyState title="Nenhuma mensagem" description="Os e-mails enviados pelo sistema aparecem aqui." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead className="border-b bg-slate-50/80">
                  <tr>
                    <th className="th">Data</th>
                    <th className="th">Para</th>
                    <th className="th">Assunto</th>
                    <th className="th">Situação</th>
                    <th className="th" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {mensagens.map((m) => {
                    const [rotulo, tom] = STATUS[m.status] ?? [m.status, "info"];
                    return (
                      <tr key={m.id} className="align-top">
                        <td className="td whitespace-nowrap tabular-nums">{formatDate(m.createdAt)}</td>
                        <td className="td max-w-[200px] truncate">{m.to}</td>
                        <td className="td">
                          {m.subject}
                          {m.error && <span className="block text-[12px] text-rose-700">{m.error}</span>}
                        </td>
                        <td className="td whitespace-nowrap">
                          <Badge tone={tom}>{rotulo}</Badge>
                          {m.sentAt && <span className="ml-1 text-[12px] text-slate-500">{formatDate(m.sentAt)}</span>}
                          {m.status === "FAILED" && (
                            <span className="block text-[12px] text-slate-500">
                              {m.retry && m.attempts < MAX_TENTATIVAS
                                ? `${m.attempts} de ${MAX_TENTATIVAS} tentativas; nova tentativa automática`
                                : `${m.attempts} tentativa(s); volta só pelo Reenviar`}
                            </span>
                          )}
                          {m.status === "SENT" && m.attempts > 1 && <span className="block text-[12px] text-slate-500">{m.attempts} tentativas</span>}
                        </td>
                        <td className="td whitespace-nowrap text-right">
                          <span className="inline-flex items-start gap-1">
                            <VerMensagem rotulo="Ver" titulo={m.subject} cabecalho={[["Para", m.to], ...(m.cc ? ([["Cópia", m.cc]] as [string, string][]) : [])]} html={ocultarLink(m.html)} />
                            {write && m.status !== "QUEUED" && m.status !== "SENDING" && (
                              <ActionButton action={reenviarEmail} fields={{ id: m.id }} size="sm" variant="ghost">
                                Reenviar
                              </ActionButton>
                            )}
                            {write && (
                              <ActionButton action={excluirEmail} fields={{ id: m.id }} size="sm" variant="ghost" confirm="Excluir esta mensagem da caixa de saída?">
                                Excluir
                              </ActionButton>
                            )}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </Page>
    </>
  );
}
