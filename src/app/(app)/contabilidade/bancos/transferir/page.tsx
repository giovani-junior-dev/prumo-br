import type { Metadata } from "next";
import { ArrowLeftRight } from "lucide-react";
import { exigirEscrita } from "@/lib/permissoes";
import { bankAccountsForSelect } from "@/lib/consultas";
import { toInput, today } from "@/lib/contabil/datas";
import { PageHeader, Page } from "@/components/ui/misc";
import { ActionForm, Submit } from "@/components/ui/form";
import { Field, Input, Select } from "@/components/ui/input";
import { transferir } from "@/app/acoes/banco";
import { param, type SearchParams } from "@/lib/utils";

export const metadata: Metadata = { title: "Transferir entre contas" };

export default async function Transferir({ searchParams }: { searchParams: SearchParams }) {
  await exigirEscrita("/contabilidade/bancos");
  const sp = await searchParams;
  const banks = await bankAccountsForSelect();
  const de = param(sp, "de") || banks[0]?.id;
  const para = banks.find((b) => b.id !== de)?.id;
  return (
    <>
      <PageHeader crumbs={[{ label: "Contas bancárias", href: "/contabilidade/bancos" }]} title="Transferir entre contas" />
      <Page narrow>
        <ActionForm action={transferir} className="card max-w-xl space-y-3 p-5">
          <p className="text-[12.5px] text-slate-600">O valor sai de uma conta e entra na outra no razão. Na conciliação de cada banco, a transferência aparece para casar com a linha do extrato.</p>
          {banks.length < 2 ? (
            <p className="text-[13px] text-amber-700">É preciso ter pelo menos duas contas bancárias ativas.</p>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="De (sai da conta)">
                  <Select name="fromBankId" defaultValue={de}>
                    {banks.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Para (entra na conta)">
                  <Select name="toBankId" defaultValue={para}>
                    {banks.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Data">
                  <Input type="date" name="date" defaultValue={toInput(today())} required />
                </Field>
                <Field label="Valor (R$)">
                  <Input name="amount" placeholder="0,00" className="text-right" required />
                </Field>
              </div>
              <Field label="Referência">
                <Input name="reference" placeholder="Ex.: TED 123, aplicação, resgate" />
              </Field>
              <Submit>
                <ArrowLeftRight /> Transferir
              </Submit>
            </>
          )}
        </ActionForm>
      </Page>
    </>
  );
}
