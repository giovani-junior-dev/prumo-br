"use client";
import { ActionForm, Submit } from "@/components/ui/form";
import { Field, Input } from "@/components/ui/input";
import { esqueciSenha } from "@/app/acoes/usuarios";

export function FormEsqueci() {
  return (
    <ActionForm action={esqueciSenha} className="space-y-4" resetOnOk>
      <Field label="E-mail">
        <Input name="email" type="email" autoComplete="username" required className="h-10" />
      </Field>
      <Submit size="lg" className="w-full">
        Enviar link
      </Submit>
    </ActionForm>
  );
}
