import { prisma } from "@/lib/db";
import { exigirAdmin } from "@/lib/permissoes";
import { PageHeader, Page, Alert } from "@/components/ui/misc";
import { ActionForm, Submit } from "@/components/ui/form";
import { Field, Input } from "@/components/ui/input";
import { salvarEmpresa } from "@/app/acoes/config";
import { Anexos } from "@/components/anexos/anexos";
import { DONO_LOGO, logoAtual } from "@/lib/logo";

export const metadata = { title: "Dados da empresa" };

export default async function Empresa() {
  const user = await exigirAdmin("/configuracoes");
  const [c, logo] = await Promise.all([prisma.company.findFirstOrThrow(), logoAtual()]);
  const admin = user.role === "ADMIN";
  return (
    <>
      <PageHeader crumbs={[{ label: "Configurações", href: "/configuracoes" }]} title="Dados da empresa" />
      <Page narrow className="max-w-[820px] space-y-3">
        {!admin && <Alert tone="warning">Só administradores podem alterar estes dados.</Alert>}
        <ActionForm action={salvarEmpresa} className="card space-y-3 p-5">
          <fieldset disabled={!admin} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Nome fantasia">
                <Input name="name" defaultValue={c.name} />
              </Field>
              <Field label="Razão social">
                <Input name="legalName" defaultValue={c.legalName} />
              </Field>
              <Field label="CNPJ">
                <Input name="cnpj" defaultValue={c.cnpj} />
              </Field>
              <Field label="E-mail financeiro">
                <Input name="email" type="email" defaultValue={c.email} />
              </Field>
              <Field label="Telefone">
                <Input name="phone" defaultValue={c.phone} />
              </Field>
            </div>
            <Field label="Endereço">
              <Input name="address" defaultValue={c.address} />
            </Field>
            <Field label="Município (código IBGE)" hint="7 dígitos; usado pelo cálculo da reforma tributária.">
              <Input name="municipioIbge" defaultValue={c.municipioIbge} inputMode="numeric" />
            </Field>
            <div className="grid grid-cols-[1fr_80px_140px] gap-3">
              <Field label="Cidade">
                <Input name="city" defaultValue={c.city} />
              </Field>
              <Field label="UF">
                <Input name="state" defaultValue={c.state} />
              </Field>
              <Field label="CEP">
                <Input name="zip" defaultValue={c.zip} />
              </Field>
            </div>
            <p className="text-[12px] text-slate-500">Moeda base: Real brasileiro (BRL). Exercício fiscal, datas de bloqueio e fuso ficam em Configurações financeiras.</p>
            {admin && (
              <div className="flex justify-end border-t pt-3">
                <Submit>Salvar</Submit>
              </div>
            )}
          </fieldset>
        </ActionForm>
        <div className="card flex items-center gap-4 p-5">
          <div className="flex h-16 w-40 shrink-0 items-center justify-center rounded border bg-slate-50">
            {logo ? <img src={`/api/anexos/${logo.id}`} alt="Logo atual da empresa" className="max-h-14 max-w-36 object-contain" /> : <span className="text-[12px] text-slate-500">Sem logo</span>}
          </div>
          <p className="text-[12.5px] text-slate-600">
            O logo aparece no PDF das faturas e no cabeçalho do sistema. Envie PNG, JPG ou SVG de até 1 MB; vale o último enviado. O SVG aparece no sistema, mas não entra no PDF.
          </p>
        </div>
        <Anexos ownerType={DONO_LOGO.ownerType} ownerId={DONO_LOGO.ownerId} write={admin} aceitos=".png,.jpg,.jpeg,.svg" titulo="Logo" />
      </Page>
    </>
  );
}
