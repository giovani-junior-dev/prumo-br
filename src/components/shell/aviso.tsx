"use client";
import { useSearchParams } from "next/navigation";

const TEXTOS: Record<string, string> = {
  "somente-leitura": "Seu perfil é somente leitura. Essa tela é para quem pode criar ou alterar registros.",
  "so-administrador": "Só administradores abrem essa configuração.",
  "sem-despesas": "Seu usuário não pode lançar despesas. O administrador libera em Configurações > Despesas.",
};

/** Aviso mostrado quando uma tela de escrita mandou o usuário de volta (?aviso=...). */
export function AvisoPermissao() {
  const aviso = useSearchParams().get("aviso");
  const texto = aviso ? TEXTOS[aviso] : undefined;
  if (!texto) return null;
  return (
    <div role="status" className="border-b border-amber-200 bg-amber-50 px-6 py-2 text-center text-[13px] text-amber-900">
      {texto}
    </div>
  );
}
