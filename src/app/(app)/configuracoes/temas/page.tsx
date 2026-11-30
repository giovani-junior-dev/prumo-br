import type { Metadata } from "next";
import { Eye, Plus } from "lucide-react";
import { prisma } from "@/lib/db";
import { exigirAdmin } from "@/lib/permissoes";
import { formatDate, today } from "@/lib/contabil/datas";
import { FONTES, garantirTemaPadrao, LAYOUTS, ROTULO_FONTE, ROTULO_LAYOUT } from "@/lib/documentos/temas";
import { PageHeader, Page } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ActionButton, FormDialog } from "@/components/ui/form";
import { Input, Select, Textarea } from "@/components/ui/input";
import { duplicarTemaAcao, excluirTemaAcao, padraoTemaAcao, salvarTemaAcao } from "@/app/acoes/vendas";
import { LIMITES } from "@/lib/limites";

export const metadata: Metadata = { title: "Temas de documento" };

type Tema = Awaited<ReturnType<typeof garantirTemaPadrao>>;

function CamposTema({ t }: { t?: Tema }) {
  return (
    <>
      {t && <input type="hidden" name="id" value={t.id} />}
      <label className="block">
        <span className="field-label">Nome</span>
        <Input name="name" defaultValue={t?.name ?? ""} required maxLength={LIMITES.nomeCurto} />
      </label>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block">
          <span className="field-label">Cor</span>
          <Input type="color" name="color" defaultValue={t?.color ?? "#0f766e"} className="h-9 p-1" />
        </label>
        <label className="block">
          <span className="field-label">Layout</span>
          <Select name="layout" defaultValue={t?.layout ?? "CLASSICO"}>
            {LAYOUTS.map((l) => (
              <option key={l} value={l}>
                {ROTULO_LAYOUT[l]}
              </option>
            ))}
          </Select>
        </label>
        <label className="block">
          <span className="field-label">Fonte</span>
          <Select name="font" defaultValue={t?.font ?? "HELVETICA"}>
            {FONTES.map((f) => (
              <option key={f} value={f}>
                {ROTULO_FONTE[f]}
              </option>
            ))}
          </Select>
        </label>
      </div>
      <div className="flex flex-wrap gap-4 text-[13px] text-slate-700">
        <label className="flex items-center gap-2">
          <input type="checkbox" name="showLogo" defaultChecked={t?.showLogo ?? true} className="size-4 accent-brand-700" /> Mostrar o logo da empresa
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="showTaxColumn" defaultChecked={t?.showTaxColumn ?? true} className="size-4 accent-brand-700" /> Coluna de imposto nas linhas
        </label>
      </div>
      <label className="block">
        <span className="field-label">Observações padrão</span>
        <Textarea name="terms" defaultValue={t?.terms ?? ""} rows={2} maxLength={LIMITES.temaTermos} placeholder="Usadas quando o documento não tem observações próprias" />
      </label>
      <label className="block">
        <span className="field-label">Instruções de pagamento</span>
        <Textarea name="paymentInfo" defaultValue={t?.paymentInfo ?? ""} rows={2} maxLength={LIMITES.temaPagamento} />
      </label>
      <label className="block">
        <span className="field-label">Rodapé</span>
        <Textarea name="footer" defaultValue={t?.footer ?? ""} rows={2} maxLength={LIMITES.temaRodape} />
      </label>
    </>
  );
}

export default async function Temas() {
  await exigirAdmin("/configuracoes");
  await garantirTemaPadrao();
  const [temas, usos] = await Promise.all([
    prisma.documentTheme.findMany({ orderBy: [{ isDefault: "desc" }, { name: "asc" }] }),
    prisma.document.groupBy({ by: ["themeId"], _count: { _all: true }, where: { themeId: { not: null } } }),
  ]);
  const usoDe = (id: string) => usos.find((u) => u.themeId === id)?._count._all ?? 0;
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Configurações", href: "/configuracoes" }]}
        title="Temas de documento"
        actions={
          <FormDialog
            trigger={
              <Button>
                <Plus /> Novo tema
              </Button>
            }
            title="Novo tema"
            action={salvarTemaAcao}
            wide
          >
            <CamposTema />
          </FormDialog>
        }
      />
      <Page narrow className="max-w-[900px] space-y-3">
        <p className="text-[13px] text-slate-600">
          O tema define a aparência do PDF e da página pública de faturas, notas de crédito e orçamentos. Documento sem tema escolhido usa o padrão. A prévia usa dados de exemplo e a data de hoje ({formatDate(today())}).
        </p>
        <ul className="card divide-y">
          {temas.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <span className="size-8 shrink-0 rounded-md border" style={{ background: t.color }} aria-hidden />
              <div className="min-w-[200px] flex-1">
                <p className="font-medium text-slate-800">
                  {t.name} {t.isDefault && <Badge tone="success">Padrão</Badge>}
                </p>
                <p className="text-[12.5px] text-slate-500">
                  {ROTULO_LAYOUT[t.layout as keyof typeof ROTULO_LAYOUT] ?? t.layout} · {ROTULO_FONTE[t.font as keyof typeof ROTULO_FONTE] ?? t.font} · {t.showLogo ? "com logo" : "sem logo"} · {usoDe(t.id)} documento(s)
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Button asChild variant="ghost" size="sm">
                  <a href={`/api/temas/${t.id}/pdf`} target="_blank" rel="noreferrer">
                    <Eye /> Prévia
                  </a>
                </Button>
                <FormDialog
                  trigger={
                    <Button variant="outline" size="sm">
                      Editar
                    </Button>
                  }
                  title={`Editar ${t.name}`}
                  action={salvarTemaAcao}
                  wide
                >
                  <CamposTema t={t} />
                </FormDialog>
                <ActionButton action={duplicarTemaAcao} fields={{ id: t.id }} size="sm">
                  Duplicar
                </ActionButton>
                {!t.isDefault && (
                  <>
                    <ActionButton action={padraoTemaAcao} fields={{ id: t.id }} size="sm">
                      Definir como padrão
                    </ActionButton>
                    <ActionButton action={excluirTemaAcao} fields={{ id: t.id }} size="sm" variant="ghost" confirm="Excluir este tema? Os documentos dele passam a usar o padrão.">
                      Excluir
                    </ActionButton>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      </Page>
    </>
  );
}
