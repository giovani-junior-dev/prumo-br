// Formulário de despesa (spec 07): nova e edição. Quem grava escolhe o solicitante (lançar em nome de
// outro); cartão corporativo pede a conta do cartão; faturável pode ir para um cliente sem projeto.
import Link from "next/link";
import { prisma } from "@/lib/db";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { toInput, today } from "@/lib/contabil/datas";
import { ActionForm, Submit } from "@/components/ui/form";
import { Field, Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { salvarDespesa } from "@/app/acoes/despesas";

export interface DespesaForm {
  id?: string;
  userId: string;
  kind: string;
  payee: string;
  description: string;
  date: Date;
  amount: number;
  km: number | null;
  accountId: string | null;
  reimbursable: boolean;
  cardAccountId: string | null;
  projectId: string | null;
  billable: boolean;
  contactId: string | null;
}

export async function FormularioDespesa({ despesa, usuarioId }: { despesa?: DespesaForm; usuarioId: string }) {
  const [accounts, projects, company, usuarios, cartoes, clientes] = await Promise.all([
    prisma.account.findMany({ where: { showInExpenses: true, archived: false }, orderBy: { code: "asc" } }),
    prisma.project.findMany({ where: { status: { in: ["IN_PROGRESS", "DRAFT"] } }, orderBy: { name: "asc" } }),
    prisma.company.findFirstOrThrow(),
    prisma.user.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.account.findMany({ where: { archived: false, type: { in: ["CURRENT_LIABILITY", "BANK"] }, systemKey: null }, orderBy: { code: "asc" } }),
    prisma.contact.findMany({ where: { archived: false, isCustomer: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  const d = despesa;
  const kind = d?.kind ?? "RECEIPT";
  const cartaoPadrao = d?.cardAccountId ?? cartoes.find((c) => c.code === "2.1.05")?.id;
  return (
    <ActionForm action={salvarDespesa} className="card max-w-2xl space-y-3 p-5">
      {d?.id && <input type="hidden" name="id" value={d.id} />}
      <div className="flex flex-wrap gap-5 text-[13px]">
        <label className="flex items-center gap-2">
          <input type="radio" name="kind" value="RECEIPT" defaultChecked={kind === "RECEIPT"} className="accent-brand-700" /> Recibo
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="kind" value="MILEAGE" defaultChecked={kind === "MILEAGE"} className="accent-brand-700" /> Quilometragem ({formatBRL(company.mileageRate)}/km)
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="kind" value="CARD" defaultChecked={kind === "CARD"} className="accent-brand-700" /> Cartão corporativo
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Solicitante">
          <Select name="userId" defaultValue={d?.userId ?? usuarioId}>
            {usuarios.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
                {u.id === usuarioId ? " (você)" : ""}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Data">
          <Input type="date" name="date" defaultValue={toInput(d?.date ?? today())} required />
        </Field>
        <Field label="Onde foi o gasto (recibo ou cartão)">
          <Input name="payee" placeholder="Estabelecimento" defaultValue={kind === "MILEAGE" ? "" : d?.payee} />
        </Field>
        <Field label="Descrição">
          <Input name="description" placeholder="Motivo" defaultValue={d?.description} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Valor (R$)">
            <Input name="amount" placeholder="0,00" className="text-right" defaultValue={d && kind !== "MILEAGE" ? (d.amount / 100).toFixed(2).replace(".", ",") : ""} />
          </Field>
          <Field label="Quilômetros">
            <Input name="km" placeholder="0" className="text-right" defaultValue={d?.km ? String(d.km).replace(".", ",") : ""} />
          </Field>
        </div>
        <Field label="Conta de despesa">
          <Select name="accountId" defaultValue={d?.accountId ?? accounts.find((a) => a.code === "6.1.05")?.id}>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.code} · {a.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Conta do cartão (cartão corporativo)">
          <Select name="cardAccountId" defaultValue={cartaoPadrao}>
            {cartoes.map((a) => (
              <option key={a.id} value={a.id}>
                {a.code} · {a.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Projeto">
          <Select name="projectId" defaultValue={d?.projectId ?? ""}>
            <option value="">Nenhum</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Cliente (faturável sem projeto)">
          <Select name="contactId" defaultValue={d?.contactId ?? ""}>
            <option value="">Do projeto, se houver</option>
            {clientes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <div className="flex flex-wrap gap-5 text-[13px]">
        <label className="flex items-center gap-2">
          <input type="checkbox" name="reimbursable" defaultChecked={d ? d.reimbursable : true} className="size-4 accent-brand-700" /> Reembolsável (pago com dinheiro próprio)
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="billable" defaultChecked={d?.billable} className="size-4 accent-brand-700" /> Faturável ao cliente
        </label>
      </div>
      <p className="text-[12px] text-slate-500">Cartão corporativo: ao aprovar, lança contra a conta do cartão e não entra em reembolso.</p>
      <div className="flex flex-wrap items-center gap-2 border-t pt-4">
        <Link href={d?.id ? `/compras/despesas/${d.id}` : "/compras/despesas"} className="mr-auto text-[13px] text-slate-600 hover:underline">
          Cancelar
        </Link>
        <Button type="submit" name="intent" value="draft" variant="outline">
          Salvar rascunho
        </Button>
        <Submit name="intent" value="submit">
          Enviar para aprovação
        </Submit>
      </div>
    </ActionForm>
  );
}
