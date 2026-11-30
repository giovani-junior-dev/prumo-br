import { KeyRound, Plus, Webhook as IconeWebhook } from "lucide-react";
import { prisma } from "@/lib/db";
import { exigirAdmin } from "@/lib/permissoes";
import { formatDate } from "@/lib/contabil/datas";
import { EVENTOS } from "@/lib/webhooks";
import { PageHeader, Page, EmptyState } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ActionButton, FormDialog } from "@/components/ui/form";
import { Field, Input, Select } from "@/components/ui/input";
import { DialogoComLink } from "@/components/configuracoes/link-gerado";
import { acaoWebhook, criarTokenApi, revogarTokenApi, salvarWebhook } from "@/app/acoes/configuracoes";

export const metadata = { title: "Aplicativos conectados" };

const RECURSOS = ["contatos", "faturas", "contas-a-pagar", "pagamentos", "plano-de-contas"];
const ROTULO_ENTREGA: Record<string, string> = { PENDING: "Na fila", SENT: "Enviada", FAILED: "Falhou" };

function CamposWebhook({ url, eventos }: { url?: string; eventos?: string[] }) {
  return (
    <>
      <Field label="URL que recebe os avisos">
        <Input name="url" type="url" defaultValue={url} placeholder="https://" required />
      </Field>
      <fieldset className="space-y-1.5">
        <legend className="field-label">Eventos</legend>
        {Object.entries(EVENTOS).map(([k, v]) => (
          <label key={k} className="flex items-center gap-2 text-[13px]">
            <input type="checkbox" name="eventos" value={k} defaultChecked={eventos?.includes(k)} className="size-4 accent-brand-700" />
            {v} <span className="font-mono text-[11.5px] text-slate-500">{k}</span>
          </label>
        ))}
      </fieldset>
    </>
  );
}

export default async function Integracoes() {
  await exigirAdmin("/configuracoes");
  const [tokens, ganchos] = await Promise.all([
    prisma.apiToken.findMany({ orderBy: [{ revokedAt: "asc" }, { createdAt: "desc" }] }),
    prisma.webhook.findMany({ orderBy: { createdAt: "asc" }, include: { deliveries: { orderBy: { createdAt: "desc" }, take: 5 } } }),
  ]);
  return (
    <>
      <PageHeader crumbs={[{ label: "Configurações", href: "/configuracoes" }]} title="Aplicativos conectados" />
      <Page narrow className="max-w-[960px] space-y-5">
        <section className="card">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
            <div>
              <h2 className="flex items-center gap-1.5 font-semibold text-slate-800">
                <KeyRound className="size-4 text-slate-500" /> Tokens da API
              </h2>
              <p className="text-[12.5px] text-slate-600">
                Outro sistema lê <span className="font-mono">/api/v1/{"{"}{RECURSOS.join("|")}{"}"}</span> com o cabeçalho <span className="font-mono">Authorization: Bearer &lt;token&gt;</span>. Escrita cria contatos e faturas em rascunho.
              </p>
            </div>
            <DialogoComLink
              title="Novo token da API"
              description="O token aparece uma única vez. Guarde num lugar seguro."
              action={criarTokenApi}
              submitLabel="Criar token"
              rotuloLink="Token da API"
              trigger={
                <Button>
                  <Plus /> Novo token
                </Button>
              }
            >
              <Field label="Nome" hint="Para lembrar onde o token é usado">
                <Input name="name" required placeholder="ERP, planilha…" />
              </Field>
              <Field label="Escopo">
                <Select name="scope" defaultValue="READ">
                  <option value="READ">Só leitura</option>
                  <option value="WRITE">Leitura e escrita</option>
                </Select>
              </Field>
            </DialogoComLink>
          </div>
          {tokens.length === 0 ? (
            <EmptyState title="Nenhum token" description="Crie um token para outro sistema ler os dados." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
              <thead className="border-b bg-slate-50/80">
                <tr>
                  <th className="th">Nome</th>
                  <th className="th">Escopo</th>
                  <th className="th">Criado</th>
                  <th className="th">Último uso</th>
                  <th className="th" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {tokens.map((t) => (
                  <tr key={t.id} className={t.revokedAt ? "text-slate-500" : undefined}>
                    <td className="td font-medium">{t.name}</td>
                    <td className="td">{t.scope === "WRITE" ? "Leitura e escrita" : "Só leitura"}</td>
                    <td className="td tabular-nums">
                      {formatDate(t.createdAt)} · {t.createdBy}
                    </td>
                    <td className="td tabular-nums">{t.lastUsedAt ? formatDate(t.lastUsedAt) : "nunca"}</td>
                    <td className="td text-right">
                      {t.revokedAt ? (
                        <Badge>Revogado em {formatDate(t.revokedAt)}</Badge>
                      ) : (
                        <ActionButton action={revogarTokenApi} fields={{ id: t.id }} size="sm" variant="ghost" confirm={`Revogar o token "${t.name}"? Quem usa para de acessar na hora.`}>
                          Revogar
                        </ActionButton>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </section>

        <section className="card">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
            <div>
              <h2 className="flex items-center gap-1.5 font-semibold text-slate-800">
                <IconeWebhook className="size-4 text-slate-500" /> Webhooks
              </h2>
              <p className="text-[12.5px] text-slate-600">
                Avisos por HTTP POST, com o corpo assinado no cabeçalho <span className="font-mono">X-Prumo-Assinatura</span> (HMAC-SHA256 com o segredo). Até 3 tentativas pela rotina automática. Só https para endereço público (rede interna só com <span className="font-mono">WEBHOOK_PERMITIR_PRIVADO=1</span>).
              </p>
            </div>
            <FormDialog
              title="Novo webhook"
              action={salvarWebhook}
              trigger={
                <Button>
                  <Plus /> Novo webhook
                </Button>
              }
            >
              <CamposWebhook />
            </FormDialog>
          </div>
          {ganchos.length === 0 ? (
            <EmptyState title="Nenhum webhook" description="Cadastre a URL de outro sistema para receber avisos." />
          ) : (
            <ul className="divide-y">
              {ganchos.map((g) => {
                const eventos = JSON.parse(g.events || "[]") as string[];
                return (
                  <li key={g.id} className="space-y-2 px-4 py-3 text-[13px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-medium text-slate-800">{g.url}</span>
                      {g.active ? <Badge tone="success">Ativo</Badge> : <Badge>Desligado</Badge>}
                      <span className="ml-auto flex gap-1">
                        <FormDialog title="Editar webhook" action={salvarWebhook} trigger={<Button size="sm" variant="ghost">Editar</Button>}>
                          <input type="hidden" name="id" value={g.id} />
                          <CamposWebhook url={g.url} eventos={eventos} />
                        </FormDialog>
                        <ActionButton action={acaoWebhook} fields={{ id: g.id, op: "alternar" }} size="sm" variant="ghost">
                          {g.active ? "Desligar" : "Ligar"}
                        </ActionButton>
                        <ActionButton action={acaoWebhook} fields={{ id: g.id, op: "excluir" }} size="sm" variant="ghost" confirm="Excluir o webhook e o histórico de entregas?">
                          Excluir
                        </ActionButton>
                      </span>
                    </div>
                    <p className="text-slate-600">Eventos: {eventos.map((e) => EVENTOS[e as keyof typeof EVENTOS] ?? e).join(", ")}</p>
                    <p className="text-slate-600">
                      Segredo: <span className="font-mono text-[12px]">{g.secret}</span>
                    </p>
                    {g.deliveries.length > 0 && (
                      <p className="text-[12px] text-slate-500">
                        Últimas entregas:{" "}
                        {g.deliveries.map((d) => `${formatDate(d.createdAt)} ${d.event} (${ROTULO_ENTREGA[d.status] ?? d.status}${d.lastError ? `: ${d.lastError}` : ""})`).join(" · ")}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </Page>
    </>
  );
}
