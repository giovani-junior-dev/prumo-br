import type { Metadata } from "next";
import Link from "next/link";
import { prisma } from "@/lib/db";
import { exigirAdmin } from "@/lib/permissoes";
import { ROTULO_MODELO } from "@/lib/email/modelos";
import { PageHeader, Page, Alert, EmptyState } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { ActionButton, ActionForm, Submit } from "@/components/ui/form";
import { Input, Select } from "@/components/ui/input";
import { excluirRegraLembrete, salvarRegraLembrete } from "@/app/acoes/vendas";
import { envioAtivo } from "@/lib/email";
import { estadoEndereco } from "@/lib/servicos/servidor";

export const metadata: Metadata = { title: "Lembretes de cobrança" };

const MODELOS = ["REMINDER_1", "REMINDER_2", "REMINDER_3"] as const;
const quando = (d: number) => (d === 0 ? "No dia do vencimento" : d < 0 ? `${-d} dia(s) antes do vencimento` : `${d} dia(s) depois do vencimento`);

function CamposRegra({ r }: { r?: { id: string; days: number; templateKey: string; active: boolean } }) {
  return (
    <>
      {r && <input type="hidden" name="id" value={r.id} />}
      <label>
        <span className="field-label">Dias (negativo = antes do vencimento)</span>
        <Input name="days" type="number" min={-60} max={180} defaultValue={r?.days ?? 7} className="w-[120px]" />
      </label>
      <label>
        <span className="field-label">Modelo de e-mail</span>
        <Select name="templateKey" defaultValue={r?.templateKey ?? "REMINDER_1"} className="w-[220px]">
          {MODELOS.map((m) => (
            <option key={m} value={m}>
              {ROTULO_MODELO[m]}
            </option>
          ))}
        </Select>
      </label>
      <label className="flex h-8 items-center gap-2 self-end text-[13px]">
        <input type="checkbox" name="active" defaultChecked={r?.active ?? true} className="size-4 accent-brand-700" /> Ativa
      </label>
    </>
  );
}

// T5 e T4 (spec configuracao-servidor): avisos honestos de envio desligado e de endereço não confirmado.
const AVISO_ENVIO = "O envio de e-mail está desligado: os lembretes ficam na caixa de saída até o servidor de envio ser configurado.";
const AVISO_ENDERECO = "O endereço do sistema não foi confirmado: o link pode não abrir de fora desta máquina. Confirme em Configurações › Servidor.";

export default async function Lembretes() {
  await exigirAdmin("/configuracoes");
  const [regras, enviados, ligado, endereco] = await Promise.all([
    prisma.reminderRule.findMany({ orderBy: { days: "asc" } }),
    prisma.reminderLog.groupBy({ by: ["ruleId"], _count: { _all: true } }),
    envioAtivo(),
    estadoEndereco(),
  ]);
  return (
    <>
      <PageHeader crumbs={[{ label: "Configurações", href: "/configuracoes" }]} title="Lembretes de cobrança" />
      <Page narrow className="max-w-[860px] space-y-4">
        {!ligado && <Alert tone="warning">{AVISO_ENVIO}</Alert>}
        {endereco.aviso && <Alert tone="warning">{AVISO_ENDERECO}</Alert>}
        <Alert tone="info">
          A rotina diária manda o lembrete das faturas aprovadas com saldo no dia da regra (ou até 3 dias depois, se o servidor ficou parado), uma vez por fatura e regra. Ficam de fora os contatos sem e-mail, os que não recebem e-mails e os marcados como “Sem lembretes de cobrança”. O texto vem dos{" "}
          <Link href="/configuracoes/email" className="link">
            modelos de e-mail
          </Link>
          .
        </Alert>
        {regras.length === 0 ? (
          <EmptyState title="Nenhuma regra" description="Crie a primeira regra abaixo." />
        ) : (
          <ul className="card divide-y">
            {regras.map((r) => (
              <li key={r.id} className="space-y-2 px-4 py-3">
                <p className="flex flex-wrap items-center gap-2 text-[13px]">
                  <span className="font-medium text-slate-800">{quando(r.days)}</span>
                  <span className="text-slate-500">· {ROTULO_MODELO[r.templateKey as (typeof MODELOS)[number]] ?? r.templateKey}</span>
                  {r.active ? <Badge tone="success">Ativa</Badge> : <Badge tone="neutral">Inativa</Badge>}
                  <span className="text-slate-500">· {enviados.find((e) => e.ruleId === r.id)?._count._all ?? 0} enviado(s)</span>
                </p>
                <div className="flex flex-wrap items-end gap-3">
                  <ActionForm action={salvarRegraLembrete} className="flex flex-wrap items-end gap-3">
                    <CamposRegra r={r} />
                    <Submit variant="outline" size="sm">
                      Salvar
                    </Submit>
                  </ActionForm>
                  <ActionButton action={excluirRegraLembrete} fields={{ id: r.id }} size="sm" variant="ghost" confirm="Excluir esta regra?">
                    Excluir
                  </ActionButton>
                </div>
              </li>
            ))}
          </ul>
        )}
        <section className="card p-4">
          <h2 className="mb-2 text-[14px] font-semibold text-slate-800">Nova regra</h2>
          <ActionForm action={salvarRegraLembrete} resetOnOk className="flex flex-wrap items-end gap-3">
            <CamposRegra />
            <Submit size="sm">Adicionar</Submit>
          </ActionForm>
        </section>
      </Page>
    </>
  );
}
