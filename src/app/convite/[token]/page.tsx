import Link from "next/link";
import type { Metadata } from "next";
import { tokenValido } from "@/lib/servicos/usuarios";
import { ROLE_LABEL, type Role } from "@/lib/permissoes";
import { TelaPublica } from "@/components/shell/tela-publica";
import { FormSenha } from "@/components/shell/form-senha";
import { aceitarConvite } from "@/app/acoes/usuarios";

export const metadata: Metadata = { title: "Aceitar convite" };
export const dynamic = "force-dynamic";

export default async function Convite({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await tokenValido(token, "INVITE");
  if (!t)
    return (
      <TelaPublica titulo="Convite indisponível" subtitulo="Este convite é inválido, já foi usado ou expirou. Peça um novo ao administrador.">
        <Link href="/login" className="text-[13px] font-medium text-brand-700 hover:underline">
          Ir para o login
        </Link>
      </TelaPublica>
    );
  return (
    <TelaPublica titulo={`Bem-vindo, ${t.name}`} subtitulo={`Crie a sua senha para entrar como ${ROLE_LABEL[t.role as Role] ?? t.role} com o e-mail ${t.email}.`}>
      <FormSenha action={aceitarConvite} token={token} botao="Criar senha e entrar" />
    </TelaPublica>
  );
}
