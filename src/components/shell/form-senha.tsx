"use client";
import { ActionForm, Submit, type Act } from "@/components/ui/form";
import { Field, Input } from "@/components/ui/input";
import { SENHA_MINIMA } from "@/lib/senha";
import { LIMITES } from "@/lib/limites";

/** Nova senha com confirmação, para o convite e a redefinição. */
export function FormSenha({ action, token, botao }: { action: Act; token: string; botao: string }) {
  return (
    <ActionForm action={action} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <Field label="Nova senha" hint={`Mínimo de ${SENHA_MINIMA} caracteres`}>
        <Input name="password" type="password" autoComplete="new-password" required minLength={SENHA_MINIMA} maxLength={LIMITES.senha} className="h-10" />
      </Field>
      <Field label="Repita a senha">
        <Input name="confirm" type="password" autoComplete="new-password" required minLength={SENHA_MINIMA} maxLength={LIMITES.senha} className="h-10" />
      </Field>
      <Submit size="lg" className="w-full">
        {botao}
      </Submit>
    </ActionForm>
  );
}
