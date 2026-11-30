import type { Metadata } from "next";
import { exigirAdmin } from "@/lib/permissoes";
import { lerConfigNota } from "@/lib/nota/servico";
import { PageHeader, Page, Alert } from "@/components/ui/misc";
import { FormNotaFiscal } from "./form-nota-fiscal";

export const metadata: Metadata = { title: "Nota fiscal" };

export default async function NotaFiscalConfig() {
  await exigirAdmin("/configuracoes");
  const cfg = await lerConfigNota();

  return (
    <>
      <PageHeader crumbs={[{ label: "Configurações", href: "/configuracoes" }]} title="Nota fiscal" />
      <Page narrow className="max-w-[720px] space-y-4">
        <Alert tone="info">
          Emissão de NFS-e Padrão Nacional nas faturas aprovadas por Focus NFe ou Asaas. Sem provedor ativo, nenhum botão aparece nas faturas.
        </Alert>

        <FormNotaFiscal cfg={cfg} />
      </Page>
    </>
  );
}
