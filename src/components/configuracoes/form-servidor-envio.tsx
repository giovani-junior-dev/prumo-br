"use client";
// Cartão "Servidor de envio" (spec configuracao-servidor): provedor e credenciais, usado em
// Configurações › E-mail e no assistente /configuracoes/servidor. A chave e o endereço SMTP nunca
// voltam para a tela: o formulário mostra só o estado "salvo" ou "não salvo".
import { useState, useTransition } from "react";
import { Alert } from "@/components/ui/misc";
import { ActionForm, Submit } from "@/components/ui/form";
import { Field, Input, Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { buscarCaixasMailflare, salvarServidorEnvio } from "@/app/acoes/servidor";

type Cfg = {
  provedor: "DESLIGADO" | "SMTP" | "RESEND" | "BREVO" | "MAILFLARE";
  smtpSalvo: boolean;
  apiUrl: string;
  caixaId: string;
  caixaEndereco: string;
  remetente: string;
  chaveSalva: boolean;
  origem: "env" | "tela";
  ligado: boolean;
  provedores: { valor: string; rotulo: string }[];
};

const SEM_CHAVE: Record<string, string> = { RESEND: "Resend", BREVO: "Brevo", MAILFLARE: "Mailflare" };

export function FormServidorEnvio({ cfg }: { cfg: Cfg }) {
  const [provedor, setProvedor] = useState<string>(cfg.provedor);
  // O reset automático do form após a server action devolve o select do DOM à opção padrão sem o
  // React reaplicar o valor controlado; remonta o select para ressincronizar com o estado escolhido.
  const [montagem, setMontagem] = useState(0);
  const [caixas, setCaixas] = useState<{ id: string; endereco: string }[]>([]);
  const [erroBusca, setErroBusca] = useState<string>();
  const [buscando, iniciarBusca] = useTransition();
  const bloqueado = cfg.origem === "env";

  const buscar = (form: HTMLFormElement | null) => {
    if (!form) return;
    const fd = new FormData();
    for (const k of ["apiUrl", "apiChave"]) fd.set(k, (form.elements.namedItem(k) as HTMLInputElement | null)?.value.trim() ?? "");
    iniciarBusca(async () => {
      const r = await buscarCaixasMailflare(undefined, fd);
      setErroBusca(r && "error" in r ? r.error : undefined);
      setCaixas(r && "caixas" in r ? r.caixas : []);
    });
  };
  const escolher = (form: HTMLFormElement | null, id: string) => {
    const caixa = caixas.find((c) => c.id === id);
    if (!form || !caixa) return;
    (form.elements.namedItem("apiCaixaId") as HTMLInputElement).value = caixa.id;
    (form.elements.namedItem("apiCaixaEndereco") as HTMLInputElement).value = caixa.endereco;
  };
  const dica = <span className="mt-1 block text-[11px] text-muted-foreground">Deixe em branco para manter o salvo</span>;
  return (
    <>
      {bloqueado && (
        <Alert tone="info" className="mb-3">
          O SMTP_URL do arquivo .env está em uso e vale mais que a configuração desta tela.
        </Alert>
      )}
      {!cfg.ligado && (
        <Alert tone="warning" className="mb-3">
          Envio desligado: as mensagens ficam na caixa de saída. Configure o servidor de envio abaixo.
        </Alert>
      )}
      <ActionForm action={salvarServidorEnvio} onOk={() => setMontagem((n) => n + 1)} className="grid gap-3 sm:grid-cols-2">
        <Field label="Servidor de envio">
          <Select key={montagem} name="provedor" value={provedor} onChange={(e) => setProvedor(e.target.value)} disabled={bloqueado}>
            {cfg.provedores.map((p) => (
              <option key={p.valor} value={p.valor}>
                {p.rotulo}
              </option>
            ))}
          </Select>
        </Field>
        {provedor === "SMTP" && (
          <Field label="Endereço SMTP" hint={bloqueado ? undefined : "Deixe em branco para manter o salvo"}>
            <Input name="smtpUrl" type="password" placeholder={cfg.smtpSalvo ? "salvo no banco" : "smtp://usuario:senha@servidor:587"} disabled={bloqueado} />
            {cfg.smtpSalvo && <Badge tone="muted">salvo</Badge>}
          </Field>
        )}
        {provedor === "MAILFLARE" && (
          <Field label="URL da API">
            <Input name="apiUrl" type="url" defaultValue={cfg.apiUrl} placeholder="https://api.suaempresa.com.br" disabled={bloqueado} />
          </Field>
        )}
        {provedor === "MAILFLARE" && (
          <>
            <Field label="Caixa de envio">
              <Input name="apiCaixaEndereco" type="email" defaultValue={cfg.caixaEndereco} disabled={bloqueado} />
            </Field>
            <Field label="ID da caixa" hint="No Mailflare: Caixas › a caixa › ID">
              <Input name="apiCaixaId" defaultValue={cfg.caixaId} placeholder="mbx_..." disabled={bloqueado} />
            </Field>
          </>
        )}
        {provedor in SEM_CHAVE && (
          <Field label={`Chave da API do ${SEM_CHAVE[provedor]}`} hint={bloqueado ? undefined : "Deixe em branco para manter a salva"}>
            <Input name="apiChave" type="password" disabled={bloqueado} />
            {cfg.chaveSalva && <Badge tone="muted">salva</Badge>}
          </Field>
        )}
        {provedor === "MAILFLARE" && !bloqueado && (
          <div className="flex flex-col items-start gap-2 sm:col-span-2">
            <Button type="button" variant="outline" disabled={buscando} onClick={(e) => buscar(e.currentTarget.form)}>
              Buscar caixas
            </Button>
            {erroBusca && <span className="text-[11.5px] text-rose-700">{erroBusca}</span>}
            {caixas.length > 0 && (
              <Select aria-label="Escolha a caixa" defaultValue="" onChange={(e) => escolher(e.currentTarget.form, e.target.value)}>
                <option value="" disabled>
                  Escolha a caixa
                </option>
                {caixas.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.endereco}
                  </option>
                ))}
              </Select>
            )}
          </div>
        )}
        <div className="sm:col-span-2">
          <Submit disabled={bloqueado}>Salvar servidor de envio</Submit>
        </div>
      </ActionForm>
      {cfg.ligado && (
        <p className="mt-3 text-[12.5px] text-slate-600">
          Os e-mails saem de: <strong className="font-medium text-slate-900">{cfg.remetente}</strong>
        </p>
      )}
    </>
  );
}
