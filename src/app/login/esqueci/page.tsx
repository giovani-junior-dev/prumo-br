import Link from "next/link";
import type { Metadata } from "next";
import { envioAtivo } from "@/lib/email";
import { TelaPublica } from "@/components/shell/tela-publica";
import { FormEsqueci } from "./form";

// Página dinâmica (spec configuracao-servidor): o aviso depende do estado do envio no momento.
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Esqueci a senha" };

// T1 (spec configuracao-servidor): com o envio desligado, não há formulário — o aviso é honesto.
const AVISO_ENVIO = "O envio de e-mail não está configurado. Peça ao administrador para redefinir a sua senha.";

export default async function Esqueci() {
  const ligado = await envioAtivo();
  return (
    <TelaPublica titulo="Esqueci a senha" subtitulo="Informe o seu e-mail de acesso. Se ele estiver cadastrado, enviaremos um link para criar uma nova senha.">
      {ligado ? (
        <FormEsqueci />
      ) : (
        <p className="rounded-md bg-amber-50 px-4 py-3 text-[13px] text-amber-800">{AVISO_ENVIO}</p>
      )}
      <Link href="/login" className="mt-4 block text-[13px] text-slate-600 hover:underline">
        Voltar para o login
      </Link>
    </TelaPublica>
  );
}
