"use client";
// Endereço do sistema no assistente (spec configuracao-servidor): preenche com a origem do
// navegador quando não há nada salvo; mostra T4 enquanto o endereço não estiver confirmado.
import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/misc";
import { ActionForm, Submit } from "@/components/ui/form";
import { Field, Input } from "@/components/ui/input";
import { salvarEnderecoSistema } from "@/app/acoes/servidor";

export function FormEndereco({ appUrl, aviso }: { appUrl: string; aviso: boolean }) {
  const [valor, setValor] = useState(appUrl);
  useEffect(() => {
    if (!appUrl) setValor(window.location.origin);
  }, [appUrl]);
  return (
    <>
      {aviso && (
        <Alert tone="warning" className="mb-3">
          O endereço do sistema não foi confirmado: o link pode não abrir de fora desta máquina. Confirme em Configurações › Servidor.
        </Alert>
      )}
      <ActionForm action={salvarEnderecoSistema} className="grid gap-3">
        <Field label="Endereço do sistema" hint="Só a origem (https://...), usado nos links dos e-mails.">
          <Input name="appUrl" type="url" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="https://financeiro.suaempresa.com.br" required />
        </Field>
        <div>
          <Submit>Confirmar endereço</Submit>
        </div>
      </ActionForm>
    </>
  );
}
