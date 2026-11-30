import type { Metadata } from "next";
import { exigirEscrita } from "@/lib/permissoes";
import { bankAccountsForSelect } from "@/lib/consultas";
import { PageHeader, Page } from "@/components/ui/misc";
import { ActionForm, Submit } from "@/components/ui/form";
import { Field, Select } from "@/components/ui/input";
import { CamposTransacao } from "@/components/banco/campos-transacao";
import { novaTransacao } from "@/app/acoes/banco";
import { param, type SearchParams } from "@/lib/utils";

export const metadata: Metadata = { title: "Pagamento ou recebimento avulso" };

/** Atalho do menu + (spec 12, N03): a mesma "Nova transação" da conta bancária, com a conta escolhida aqui. */
export default async function Avulso({ searchParams }: { searchParams: SearchParams }) {
  await exigirEscrita("/contabilidade/bancos");
  const sp = await searchParams;
  const recebimento = param(sp, "tipo") === "recebimento";
  const banks = await bankAccountsForSelect();
  return (
    <>
      <PageHeader crumbs={[{ label: "Contas bancárias", href: "/contabilidade/bancos" }]} title={recebimento ? "Recebimento avulso" : "Pagamento avulso"} />
      <Page narrow>
        <ActionForm action={novaTransacao} resetOnOk className="card max-w-xl space-y-3 p-5">
          <p className="text-[12.5px] text-slate-600">Recebimento ou pagamento sem fatura, lançado direto na conta bancária.</p>
          {banks.length === 0 ? (
            <p className="text-[13px] text-amber-700">Cadastre uma conta bancária antes.</p>
          ) : (
            <>
              <Field label="Conta bancária">
                <Select name="bankId" defaultValue={param(sp, "banco") || banks[0].id}>
                  {banks.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <CamposTransacao tipo={recebimento ? "in" : "out"} />
              <Submit>Lançar</Submit>
            </>
          )}
        </ActionForm>
      </Page>
    </>
  );
}
