import { prisma } from "@/lib/db";
import { toInput, today } from "@/lib/contabil/datas";
import { Field, Input, Select } from "@/components/ui/input";

/** Campos do pagamento ou recebimento avulso (action novaTransacao): na conta bancária e na tela do menu +. */
export async function CamposTransacao({ tipo = "out" }: { tipo?: "in" | "out" }) {
  const [accounts, contacts] = await Promise.all([
    prisma.account.findMany({ where: { archived: false, systemKey: null, type: { not: "BANK" } }, orderBy: { code: "asc" } }),
    prisma.contact.findMany({ where: { archived: false }, orderBy: { name: "asc" } }),
  ]);
  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Tipo">
          <Select name="direction" defaultValue={tipo}>
            <option value="out">Pagamento (saída)</option>
            <option value="in">Recebimento (entrada)</option>
          </Select>
        </Field>
        <Field label="Data">
          <Input type="date" name="date" defaultValue={toInput(today())} />
        </Field>
        <Field label="Valor (R$)">
          <Input name="amount" placeholder="0,00" className="text-right" />
        </Field>
        <Field label="Contato">
          <Select name="contactId">
            <option value="">—</option>
            {contacts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label="Conta">
        <Select name="accountId" required>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.code} · {a.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Descrição">
        <Input name="description" />
      </Field>
    </>
  );
}
