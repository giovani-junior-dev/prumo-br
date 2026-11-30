import Link from "next/link";
import { ActionForm, Submit } from "@/components/ui/form";
import { Field, Input, Select } from "@/components/ui/input";
import { salvarProjeto } from "@/app/acoes/projetos";
import { toInput } from "@/lib/contabil/datas";
import { BILLING_LABEL, BILLING_MODES } from "@/lib/contabil/projetos";

export interface ProjetoFormValues {
  id?: string;
  name: string;
  contactId: string;
  estimate: number;
  deadline: Date | null;
  billingMode: string;
  fixedPrice: number;
}

const reais = (cents: number) => (cents ? (cents / 100).toFixed(2).replace(".", ",") : "");

/** Formulário de projeto: novo (com status inicial) ou edição (status muda pelos botões do projeto). */
export function ProjetoForm({
  contacts,
  values,
  cancelHref,
  users = [],
}: {
  contacts: { id: string; name: string }[];
  values?: ProjetoFormValues;
  cancelHref: string;
  users?: { id: string; name: string }[];
}) {
  const editing = !!values?.id;
  return (
    <ActionForm action={salvarProjeto} className="card max-w-xl space-y-3 p-5">
      {editing && <input type="hidden" name="id" value={values!.id} />}
      <Field label="Cliente">
        <Select name="contactId" required defaultValue={values?.contactId ?? ""}>
          <option value="">Escolha…</option>
          {contacts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Nome do projeto">
        <Input name="name" required defaultValue={values?.name} />
      </Field>
      <div className="grid grid-cols-3 gap-2">
        <Field label="Estimativa (R$)">
          <Input name="estimate" placeholder="0,00" defaultValue={reais(values?.estimate ?? 0)} />
        </Field>
        <Field label="Prazo">
          <Input type="date" name="deadline" defaultValue={toInput(values?.deadline)} />
        </Field>
        {!editing && (
          <Field label="Status">
            <Select name="status" defaultValue="IN_PROGRESS">
              <option value="DRAFT">Rascunho</option>
              <option value="IN_PROGRESS">Em andamento</option>
            </Select>
          </Field>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Modo de cobrança">
          <Select name="billingMode" defaultValue={values?.billingMode ?? "HOURLY"}>
            {BILLING_MODES.map((m) => (
              <option key={m} value={m}>
                {BILLING_LABEL[m]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Valor fechado (R$)" hint="Só para projeto de valor fechado">
          <Input name="fixedPrice" placeholder="0,00" defaultValue={reais(values?.fixedPrice ?? 0)} />
        </Field>
      </div>
      {!editing && users.length > 0 && (
        <fieldset>
          <legend className="field-label">Equipe</legend>
          <div className="grid grid-cols-2 gap-1">
            {users.map((u) => (
              <label key={u.id} className="flex items-center gap-2 text-[13px] text-slate-700">
                <input type="checkbox" name="members" value={u.id} className="size-4 rounded border-slate-300" />
                {u.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <div className="flex items-center gap-2 border-t pt-4">
        <Link href={cancelHref} className="mr-auto text-[13px] text-slate-600 hover:underline">
          Cancelar
        </Link>
        <Submit>{editing ? "Salvar alterações" : "Criar projeto"}</Submit>
      </div>
    </ActionForm>
  );
}
