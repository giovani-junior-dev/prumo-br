import Link from "next/link";
import { prisma } from "@/lib/db";
import { ActionForm, Submit } from "@/components/ui/form";
import { Field, Input, Select } from "@/components/ui/input";
import { salvarContato } from "@/app/acoes/cadastros";
import { TIPOS_CHAVE_PIX, TIPOS_CONTA_BANCARIA } from "@/lib/contabil/contatos";
import { toInput } from "@/lib/contabil/datas";

export async function ContactForm({ id }: { id?: string }) {
  const c = id ? await prisma.contact.findUnique({ where: { id } }) : null;
  const groups = await prisma.contactGroup.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } });
  const v = (k: keyof NonNullable<typeof c>) => (c ? String(c[k] ?? "") : "");
  return (
    <ActionForm action={salvarContato} className="max-w-4xl space-y-4">
      <input type="hidden" name="id" value={c?.id ?? ""} />
      <div className="card space-y-3 p-5">
        <h2 className="font-semibold text-slate-800">Contato</h2>
        <div className="grid gap-3 md:grid-cols-[1fr_220px]">
          <Field label="Nome ou razão social">
            <Input name="name" defaultValue={v("name")} required />
          </Field>
          <Field label="CPF/CNPJ">
            <Input name="document" defaultValue={v("document")} placeholder="00.000.000/0000-00" />
          </Field>
        </div>
        <div className="flex flex-wrap gap-5">
          <label className="flex items-center gap-2 text-[13px]">
            <input type="checkbox" name="isCustomer" defaultChecked={c ? c.isCustomer : true} className="size-4 accent-brand-700" /> Cliente
          </label>
          <label className="flex items-center gap-2 text-[13px]">
            <input type="checkbox" name="isSupplier" defaultChecked={c?.isSupplier} className="size-4 accent-brand-700" /> Fornecedor
          </label>
          <label className="flex items-center gap-2 text-[13px]">
            <input type="checkbox" name="receivesEmail" defaultChecked={c ? c.receivesEmail : true} className="size-4 accent-brand-700" /> Recebe e-mails
          </label>
          <label className="flex items-center gap-2 text-[13px]">
            <input type="checkbox" name="remindersOff" defaultChecked={c ? c.remindersOff : false} className="size-4 accent-brand-700" /> Sem lembretes de cobrança
          </label>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Pessoa principal — nome">
            <Input name="personFirstName" defaultValue={v("personFirstName")} />
          </Field>
          <Field label="Sobrenome">
            <Input name="personLastName" defaultValue={v("personLastName")} />
          </Field>
          <Field label="E-mail">
            <Input name="email" type="email" defaultValue={v("email")} />
          </Field>
          <Field label="Telefone">
            <Input name="phone" defaultValue={v("phone")} />
          </Field>
          <Field label="Celular">
            <Input name="mobile" defaultValue={v("mobile")} />
          </Field>
          <Field label="Fax">
            <Input name="fax" defaultValue={v("fax")} />
          </Field>
          <Field label="Município (código IBGE)" hint="7 dígitos; usado pelo cálculo da reforma tributária.">
            <Input name="municipioIbge" defaultValue={v("municipioIbge")} inputMode="numeric" />
          </Field>
          <Field label="Site">
            <Input name="website" defaultValue={v("website")} />
          </Field>
          <Field label="Grupo">
            <Select name="groupId" defaultValue={c?.groupId ?? ""}>
              <option value="">Sem grupo</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
              <option value="novo">Novo grupo (digite ao lado)</option>
            </Select>
          </Field>
          <Field label="Nome do novo grupo" hint="Só quando escolher “Novo grupo”">
            <Input name="novoGrupo" />
          </Field>
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {(["billing", "delivery"] as const).map((k) => (
          <div key={k} className="card space-y-3 p-5">
            <h2 className="font-semibold text-slate-800">{k === "billing" ? "Endereço de cobrança" : "Endereço de entrega"}</h2>
            <Field label="A/C">
              <Input name={`${k}Attn`} defaultValue={v(`${k}Attn`)} />
            </Field>
            <Field label="Logradouro e número">
              <Input name={`${k}Street`} defaultValue={v(`${k}Street`)} />
            </Field>
            <div className="grid grid-cols-[1fr_70px_110px] gap-2">
              <Field label="Cidade">
                <Input name={`${k}City`} defaultValue={v(`${k}City`)} />
              </Field>
              <Field label="UF">
                <Input name={`${k}State`} defaultValue={v(`${k}State`)} />
              </Field>
              <Field label="CEP">
                <Input name={`${k}Zip`} defaultValue={v(`${k}Zip`)} />
              </Field>
            </div>
          </div>
        ))}
      </div>
      <div className="card grid gap-3 p-5 md:grid-cols-3">
        <h2 className="font-semibold text-slate-800 md:col-span-3">Financeiro</h2>
        <Field label="Prazo de pagamento (dias)" hint="Em branco usa o padrão da empresa">
          <Input name="paymentTerms" type="number" min={0} max={365} defaultValue={c?.paymentTerms ?? ""} />
        </Field>
        <Field label="Limite de crédito (R$)">
          <Input name="creditLimit" defaultValue={c?.creditLimit ? (c.creditLimit / 100).toFixed(2).replace(".", ",") : ""} />
        </Field>
      </div>
      <div className="card grid gap-3 p-5 md:grid-cols-4">
        <h2 className="font-semibold text-slate-800 md:col-span-4">Dados bancários e Pix</h2>
        <Field label="Banco (código)" hint="3 dígitos, ex.: 001, 341">
          <Input name="bankCode" defaultValue={v("bankCode")} inputMode="numeric" />
        </Field>
        <Field label="Agência">
          <Input name="bankAgency" defaultValue={v("bankAgency")} />
        </Field>
        <Field label="Conta">
          <Input name="bankAccount" defaultValue={v("bankAccount")} />
        </Field>
        <Field label="Tipo de conta">
          <Select name="bankAccountType" defaultValue={v("bankAccountType")}>
            <option value="">—</option>
            {Object.entries(TIPOS_CONTA_BANCARIA).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Tipo da chave Pix">
          <Select name="pixKeyType" defaultValue={v("pixKeyType")}>
            <option value="">—</option>
            {Object.entries(TIPOS_CHAVE_PIX).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Chave Pix" className="md:col-span-3" hint="Telefone com +55 e DDD; chave aleatória no formato 8-4-4-4-12">
          <Input name="pixKey" defaultValue={v("pixKey")} />
        </Field>
        <label className="flex items-center gap-2 text-[13px] md:col-span-2">
          <input type="checkbox" name="directDebitAuthorized" defaultChecked={c?.directDebitAuthorized} className="size-4 accent-brand-700" /> Autorizou débito automático
        </label>
        <Field label="Data da autorização" hint="Em branco usa hoje">
          <Input name="directDebitDate" type="date" defaultValue={toInput(c?.directDebitDate)} />
        </Field>
      </div>
      <div className="flex items-center gap-2">
        <Link href={c ? `/contatos/${c.id}` : "/contatos"} className="mr-auto text-[13px] text-slate-600 hover:underline">
          Cancelar
        </Link>
        <Submit>Salvar contato</Submit>
      </div>
    </ActionForm>
  );
}
