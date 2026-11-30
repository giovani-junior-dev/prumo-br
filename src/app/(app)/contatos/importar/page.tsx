import type { Metadata } from "next";
import { exigirEscrita } from "@/lib/permissoes";
import { CAMPOS_CONTATO } from "@/lib/servicos/importar-contatos";
import { PageHeader, Page } from "@/components/ui/misc";
import { Importador } from "@/components/importar/importador";
import { confirmarContatos, previaContatos } from "@/app/acoes/contatos";

export const metadata: Metadata = { title: "Importar contatos" };

export default async function ImportarContatos() {
  await exigirEscrita("/contatos");
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Contatos", href: "/contatos" }]}
        title="Importar contatos"
        sub="Contato com o mesmo CPF/CNPJ (ou, sem documento, o mesmo nome) é atualizado, não duplicado. Linhas com erro ficam de fora; as demais são gravadas ao confirmar."
      />
      <Page narrow>
        <Importador
          titulo="Arquivo de contatos"
          campos={[...CAMPOS_CONTATO.map((c) => ({ chave: c.chave, rotulo: c.rotulo, obrigatorio: c.obrigatorio, tipo: c.tipo })), { chave: "situacao", rotulo: "Situação", soPrevia: true }]}
          nomeModelo="modelo-contatos.csv"
          previa={previaContatos}
          confirmar={confirmarContatos}
          parcial
        />
      </Page>
    </>
  );
}
