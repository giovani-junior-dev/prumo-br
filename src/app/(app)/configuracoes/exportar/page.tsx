import { Download } from "lucide-react";
import { prisma } from "@/lib/db";
import { exigirAdmin } from "@/lib/permissoes";
import { toInput, today } from "@/lib/contabil/datas";
import { inicioDoExercicio } from "@/lib/contabil/exercicio";
import { ARQUIVOS_EXPORTACAO } from "@/lib/exportacao-contabil";
import { PageHeader, Page } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";

export const metadata = { title: "Exportar dados contábeis" };

export default async function Exportar() {
  await exigirAdmin("/configuracoes");
  const c = await prisma.company.findFirstOrThrow();
  const hoje = today();
  return (
    <>
      <PageHeader crumbs={[{ label: "Configurações", href: "/configuracoes" }]} title="Exportar dados contábeis" />
      <Page narrow className="max-w-[720px]">
        <form method="get" action="/api/exportar/contabil" className="card space-y-4 p-5">
          <p className="text-[13px] text-slate-600">
            Gera um arquivo ZIP com planilhas CSV (separador ponto e vírgula, abre direto no Excel) para enviar ao contador. Plano de contas, contatos e produtos saem completos; lançamentos, documentos e pagamentos, pelo período escolhido. Cada exportação fica registrada na auditoria.
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="De">
              <Input type="date" name="de" defaultValue={toInput(inicioDoExercicio(c.fiscalYearStart, hoje))} required className="w-44" />
            </Field>
            <Field label="Até">
              <Input type="date" name="ate" defaultValue={toInput(hoje)} required className="w-44" />
            </Field>
            <Button type="submit">
              <Download /> Baixar ZIP
            </Button>
          </div>
          <div className="border-t pt-3">
            <p className="text-[12.5px] font-medium text-slate-700">Arquivos</p>
            <p className="text-[12.5px] text-slate-600">{ARQUIVOS_EXPORTACAO.join(" · ")}</p>
          </div>
        </form>
      </Page>
    </>
  );
}
