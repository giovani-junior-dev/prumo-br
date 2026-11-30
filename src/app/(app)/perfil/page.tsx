import { prisma } from "@/lib/db";
import { currentUser, ROLE_LABEL, type Role } from "@/lib/permissoes";
import { SENHA_MINIMA } from "@/lib/senha";
import { formatDate } from "@/lib/contabil/datas";
import { PageHeader, Page } from "@/components/ui/misc";
import { ActionForm, Submit } from "@/components/ui/form";
import { Field, Input } from "@/components/ui/input";
import { salvarPerfil, trocarSenha, sairDeTodosOsAparelhos } from "@/app/acoes/usuarios";
import { LIMITES } from "@/lib/limites";

export const metadata = { title: "Meu perfil" };

export default async function Perfil() {
  const me = await currentUser();
  const u = await prisma.user.findUniqueOrThrow({ where: { id: me.id } });
  return (
    <>
      <PageHeader title="Meu perfil" />
      <Page narrow className="max-w-[640px] space-y-4">
        <ActionForm action={salvarPerfil} className="card space-y-3 p-5">
          <h2 className="font-semibold text-slate-800">Dados de acesso</h2>
          <Field label="Nome">
            <Input name="name" defaultValue={u.name} required />
          </Field>
          <Field label="E-mail" hint="É o e-mail de login">
            <Input name="email" type="email" defaultValue={u.email} required />
          </Field>
          <Field label="Senha atual" hint="Só para trocar o e-mail">
            <Input name="current" type="password" autoComplete="current-password" />
          </Field>
          <p className="text-[12.5px] text-slate-600">
            Papel: <b>{ROLE_LABEL[u.role as Role] ?? u.role}</b> · desde {formatDate(u.createdAt)}. Só um administrador muda o papel.
          </p>
          <div className="flex justify-end border-t pt-3">
            <Submit>Salvar</Submit>
          </div>
        </ActionForm>
        <ActionForm action={trocarSenha} className="card space-y-3 p-5" resetOnOk>
          <h2 className="font-semibold text-slate-800">Trocar senha</h2>
          <Field label="Senha atual">
            <Input name="current" type="password" autoComplete="current-password" required />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Nova senha" hint={`Mínimo de ${SENHA_MINIMA} caracteres`}>
              <Input name="password" type="password" autoComplete="new-password" required minLength={SENHA_MINIMA} maxLength={LIMITES.senha} />
            </Field>
            <Field label="Repita a nova senha">
              <Input name="confirm" type="password" autoComplete="new-password" required minLength={SENHA_MINIMA} maxLength={LIMITES.senha} />
            </Field>
          </div>
          <div className="flex justify-end border-t pt-3">
            <Submit>Trocar senha</Submit>
          </div>
        </ActionForm>
        <ActionForm action={sairDeTodosOsAparelhos} className="card space-y-3 p-5">
          <h2 className="font-semibold text-slate-800">Sair de todos os aparelhos</h2>
          <p className="text-[12.5px] text-slate-600">Encerra a sua sessão em todos os navegadores, inclusive este.</p>
          <div className="flex justify-end border-t pt-3">
            <Submit>Sair de todos os aparelhos</Submit>
          </div>
        </ActionForm>
      </Page>
    </>
  );
}
