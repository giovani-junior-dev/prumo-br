import Link from "next/link";
import type { Metadata } from "next";
import { tokenValido } from "@/lib/servicos/usuarios";
import { TelaPublica } from "@/components/shell/tela-publica";
import { FormSenha } from "@/components/shell/form-senha";
import { redefinirSenha } from "@/app/acoes/usuarios";

export const metadata: Metadata = { title: "Redefinir senha" };
export const dynamic = "force-dynamic";

export default async function RedefinirSenha({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await tokenValido(token, "RESET");
  if (!t)
    return (
      <TelaPublica titulo="Link indisponível" subtitulo="Este link é inválido, já foi usado ou expirou.">
        <Link href="/login/esqueci" className="text-[13px] font-medium text-brand-700 hover:underline">
          Pedir um novo link
        </Link>
      </TelaPublica>
    );
  return (
    <TelaPublica titulo="Nova senha" subtitulo={`Crie uma nova senha para ${t.email}.`}>
      <FormSenha action={redefinirSenha} token={token} botao="Salvar nova senha" />
    </TelaPublica>
  );
}
