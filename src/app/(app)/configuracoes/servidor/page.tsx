import Link from "next/link";
import { PageHeader, Page, Alert } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ActionForm, Submit } from "@/components/ui/form";
import { exigirAdmin } from "@/lib/permissoes";
import { caminhoDaChave } from "@/lib/cofre";
import { PROVEDORES, ROTULO_PROVEDOR } from "@/lib/email/enviador";
import { estadoEndereco, estadoEnvio, lerConfigTela } from "@/lib/servicos/servidor";
import { FormServidorEnvio } from "@/components/configuracoes/form-servidor-envio";
import { FormEndereco } from "@/components/configuracoes/form-endereco";
import { testarEnvio } from "@/app/acoes/email";

export const metadata = { title: "Configure o servidor" };

/** Assistente pós-instalação: endereço, envio de e-mail e backup (spec configuracao-servidor, comportamento 4). */
export default async function AssistenteServidor({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  await exigirAdmin("/configuracoes");
  const [cfg, envio, endereco] = await Promise.all([lerConfigTela(), estadoEnvio(), estadoEndereco()]);
  const aviso = endereco.aviso;
  return (
    <>
      <PageHeader crumbs={[{ label: "Configurações", href: "/configuracoes" }]} title="Configure o servidor" />
      <Page narrow className="max-w-[820px] space-y-4">
        {sp["primeiro-acesso"] === "1" && (
          <Alert tone="info">
            Instalação concluída. Confirme o endereço do sistema e configure o envio de e-mail antes dos primeiros lançamentos.
          </Alert>
        )}

        <Card>
          <CardHeader title="Endereço do sistema" subtitle="usado nos links dos e-mails enviados pelo sistema" />
          <CardBody>
            <FormEndereco appUrl={cfg.appUrl} aviso={aviso} />
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Envio de e-mail" subtitle="SMTP, Resend, Brevo ou Mailflare; desligado, as mensagens ficam na caixa de saída" />
          <CardBody>
            <FormServidorEnvio
              cfg={{
                provedor: cfg.provedor,
                smtpSalvo: cfg.smtpSalvo,
                apiUrl: cfg.apiUrl,
                caixaId: cfg.caixaId,
                caixaEndereco: cfg.caixaEndereco,
                remetente: cfg.remetente,
                chaveSalva: cfg.chaveSalva,
                origem: envio.origem,
                ligado: envio.ligado,
                provedores: PROVEDORES.map((p) => ({ valor: p, rotulo: ROTULO_PROVEDOR[p] })),
              }}
            />
            <ActionForm action={testarEnvio} className="mt-4 flex flex-col items-start gap-2">
              <Submit variant="outline" disabled={!envio.ligado}>
                Testar envio
              </Submit>
              {!envio.ligado && <span className="text-[12px] text-slate-500">Configure o servidor de envio para poder testar.</span>}
            </ActionForm>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Backup" subtitle="a chave dos dados e os backups" />
          <CardBody>
            <p className="text-[13px] text-slate-600">
              A chave dos dados fica em <span className="font-mono text-[12px]">{caminhoDaChave()}</span>. Guarde uma cópia deste arquivo fora do servidor: sem ele, o backup não abre.
            </p>
          </CardBody>
        </Card>

        <p className="text-right text-[13px]">
          <Link href="/configuracoes?primeiro-acesso=1" className="text-brand-700 hover:underline">
            Pular por agora
          </Link>
        </p>
      </Page>
    </>
  );
}
