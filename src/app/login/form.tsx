"use client";
import { ActionForm, Submit } from "@/components/ui/form";
import { Input, Field } from "@/components/ui/input";
import { entrar } from "@/app/acoes/auth";

export function LoginForm({ next, demo = false }: { next: string; demo?: boolean }) {
  return (
    <ActionForm action={entrar} className="mt-6 space-y-4">
      <input type="hidden" name="next" value={next} />
      <Field label="E-mail">
        <Input name="email" type="email" autoComplete="username" required defaultValue={demo ? "admin@aurora.example" : ""} className="h-10" />
      </Field>
      <Field label="Senha">
        <Input name="password" type="password" autoComplete="current-password" required defaultValue={demo ? "admin123" : ""} className="h-10" />
      </Field>
      <Submit size="lg" className="w-full">
        Entrar
      </Submit>
    </ActionForm>
  );
}
