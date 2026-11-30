"use client";
import { concluirInstalacao, type InstalacaoState } from "@/app/acoes/instalacao";
import { FormAcao, Submit, useAcaoSemReset } from "@/components/ui/form";
import { Field, Input, Select } from "@/components/ui/input";
import { FUSOS } from "@/lib/contabil/exercicio";
import { LIMITES } from "@/lib/limites";

const MESES = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
];

function ErroCampo({ msg }: { msg?: string }) {
  if (!msg) return null;
  return <span className="mt-1 block text-[12px] text-rose-700">{msg}</span>;
}

export function InstalarForm({ pedirCodigo }: { pedirCodigo: boolean }) {
  const { state, onSubmit, pending } = useAcaoSemReset<InstalacaoState>(concluirInstalacao, undefined);
  const f = state?.fields ?? {};

  return (
    <FormAcao onSubmit={onSubmit} pending={pending} className="mt-6 space-y-6">
      {pedirCodigo && (
        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-slate-800">1. Código de instalação</h3>
          <Field label="Código de instalação" hint="Exibido no terminal ou nos logs do servidor ao iniciar.">
            <Input
              name="codigo"
              type="text"
              required
              placeholder="XXXX-XXXX-XXXX"
              autoComplete="off"
              className="h-10 font-mono uppercase tracking-wider"
            />
            <ErroCampo msg={f.codigo} />
          </Field>
        </section>
      )}

      <section className="space-y-3 border-t pt-5">
        <h3 className="text-sm font-semibold text-slate-800">{pedirCodigo ? "2." : "1."} Sua empresa</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Nome fantasia">
            <Input name="name" type="text" required className="h-9" />
            <ErroCampo msg={f.name} />
          </Field>
          <Field label="Razão social">
            <Input name="legalName" type="text" required className="h-9" />
            <ErroCampo msg={f.legalName} />
          </Field>
          <Field label="CNPJ">
            <Input name="cnpj" type="text" required placeholder="00.000.000/0000-00" className="h-9" />
            <ErroCampo msg={f.cnpj} />
          </Field>
          <Field label="E-mail">
            <Input name="email" type="email" required className="h-9" />
            <ErroCampo msg={f.email} />
          </Field>
          <Field label="Telefone">
            <Input name="phone" type="tel" required className="h-9" />
            <ErroCampo msg={f.phone} />
          </Field>
          <Field label="CEP">
            <Input name="zip" type="text" required placeholder="00000-000" className="h-9" />
            <ErroCampo msg={f.zip} />
          </Field>
          <Field label="Endereço" className="sm:col-span-2">
            <Input name="address" type="text" required className="h-9" />
            <ErroCampo msg={f.address} />
          </Field>
          <Field label="Cidade">
            <Input name="city" type="text" required className="h-9" />
            <ErroCampo msg={f.city} />
          </Field>
          <Field label="UF">
            <Input name="state" type="text" required placeholder="SP" maxLength={LIMITES.uf} className="h-9 uppercase" />
            <ErroCampo msg={f.state} />
          </Field>
          <Field label="Fuso horário">
            <Select name="timezone" defaultValue="America/Sao_Paulo" className="h-9">
              {FUSOS.map((fuso) => (
                <option key={fuso.id} value={fuso.id}>
                  {fuso.nome}
                </option>
              ))}
            </Select>
            <ErroCampo msg={f.timezone} />
          </Field>
          <Field label="Início do ano fiscal">
            <Select name="fiscalYearStart" defaultValue="1" className="h-9">
              {MESES.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </Select>
            <ErroCampo msg={f.fiscalYearStart} />
          </Field>
        </div>
      </section>

      <section className="space-y-3 border-t pt-5">
        <h3 className="text-sm font-semibold text-slate-800">{pedirCodigo ? "3." : "2."} Administrador</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Nome">
            <Input name="adminNome" type="text" required maxLength={LIMITES.nome} className="h-9" />
            <ErroCampo msg={f.adminNome} />
          </Field>
          <Field label="E-mail">
            <Input name="adminEmail" type="email" required autoComplete="username" maxLength={LIMITES.email} className="h-9" />
            <ErroCampo msg={f.adminEmail} />
          </Field>
          <Field label="Senha">
            <Input name="adminSenha" type="password" required autoComplete="new-password" maxLength={LIMITES.senha} className="h-9" />
            <ErroCampo msg={f.adminSenha} />
          </Field>
          <Field label="Confirmar senha">
            <Input name="adminConfirmarSenha" type="password" required autoComplete="new-password" maxLength={LIMITES.senha} className="h-9" />
            <ErroCampo msg={f.adminConfirmarSenha} />
          </Field>
        </div>
      </section>

      {state?.error && (
        <p role="status" className="rounded-md bg-rose-50 px-3 py-2 text-[12.5px] text-rose-700 ring-1 ring-rose-200">
          {state.error}
        </p>
      )}

      <Submit size="lg" className="w-full">
        Concluir instalação
      </Submit>
    </FormAcao>
  );
}
