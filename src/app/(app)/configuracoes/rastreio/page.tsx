import { Plus } from "lucide-react";
import { exigirAdmin } from "@/lib/permissoes";
import { MAX_CATEGORIAS_ATIVAS, todasCategorias } from "@/lib/servicos/rastreio";
import { PageHeader, Page, EmptyState } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ActionButton, ActionForm, FormDialog, Submit } from "@/components/ui/form";
import { Field, Input } from "@/components/ui/input";
import { alternarCategoriaAcao, alternarOpcaoAcao, salvarCategoria, salvarOpcao } from "@/app/acoes/rastreio";
import { LIMITES } from "@/lib/limites";

export const metadata = { title: "Categorias de rastreio" };

export default async function Rastreio() {
  const user = await exigirAdmin("/configuracoes");
  const admin = user.role === "ADMIN";
  const categorias = await todasCategorias();
  const ativas = categorias.filter((c) => c.active).length;
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Configurações", href: "/configuracoes" }]}
        title="Categorias de rastreio"
        sub={`Centro de custo, região, filial ou o que a empresa quiser acompanhar nos relatórios. Até ${MAX_CATEGORIAS_ATIVAS} categorias ativas.`}
        actions={
          admin &&
          ativas < MAX_CATEGORIAS_ATIVAS && (
            <FormDialog
              title="Nova categoria"
              action={salvarCategoria}
              trigger={
                <Button>
                  <Plus /> Nova categoria
                </Button>
              }
            >
              <Field label="Nome">
                <Input name="name" placeholder="Ex.: Região" required maxLength={LIMITES.nomeRastreio} />
              </Field>
            </FormDialog>
          )
        }
      />
      <Page narrow className="max-w-[900px] space-y-4">
        {categorias.length === 0 && (
          <div className="card">
            <EmptyState title="Nenhuma categoria" description="Crie uma categoria (por exemplo, Região) e as opções dela (Sul, Sudeste...). Elas aparecem como colunas no editor de documentos e no lançamento manual." />
          </div>
        )}
        {categorias.map((c) => (
          <Card key={c.id} className={c.active ? undefined : "opacity-75"}>
            <CardHeader
              title={
                <span className="flex items-center gap-2">
                  {c.name}
                  {c.active ? <Badge tone="success">Ativa · coluna {c.position}</Badge> : <Badge tone="muted">Arquivada</Badge>}
                </span>
              }
              actions={
                admin && (
                  <>
                    <FormDialog title={`Renomear ${c.name}`} action={salvarCategoria} trigger={<Button size="sm" variant="ghost">Renomear</Button>}>
                      <input type="hidden" name="id" value={c.id} />
                      <Field label="Nome">
                        <Input name="name" defaultValue={c.name} required maxLength={LIMITES.nomeRastreio} />
                      </Field>
                    </FormDialog>
                    <ActionButton action={alternarCategoriaAcao} fields={{ id: c.id }} size="sm" variant="ghost" confirm={c.active ? `Arquivar a categoria ${c.name}? Ela some do editor; os lançamentos antigos continuam com a opção.` : undefined}>
                      {c.active ? "Arquivar" : "Ativar"}
                    </ActionButton>
                  </>
                )
              }
            />
            <CardBody>
              {c.options.length === 0 ? (
                <p className="text-[12.5px] text-slate-500">Nenhuma opção ainda.</p>
              ) : (
                <ul className="divide-y rounded-md border text-[13px]">
                  {c.options.map((o) => (
                    <li key={o.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
                      <span className={o.active ? "text-slate-800" : "text-slate-400 line-through"}>{o.name}</span>
                      {admin && (
                        <span className="flex items-center gap-1">
                          <FormDialog title={`Renomear ${o.name}`} action={salvarOpcao} trigger={<Button size="sm" variant="ghost">Renomear</Button>}>
                            <input type="hidden" name="id" value={o.id} />
                            <Field label="Nome">
                              <Input name="name" defaultValue={o.name} required maxLength={LIMITES.nomeRastreio} />
                            </Field>
                          </FormDialog>
                          <ActionButton action={alternarOpcaoAcao} fields={{ id: o.id }} size="sm" variant="ghost">
                            {o.active ? "Arquivar" : "Reativar"}
                          </ActionButton>
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {admin && (
                <ActionForm action={salvarOpcao} resetOnOk className="mt-3 flex gap-2">
                  <input type="hidden" name="categoryId" value={c.id} />
                  <Input name="name" placeholder={`Nova opção de ${c.name}`} maxLength={LIMITES.nomeRastreio} aria-label={`Nova opção de ${c.name}`} className="max-w-xs" />
                  <Submit variant="outline">Adicionar opção</Submit>
                </ActionForm>
              )}
            </CardBody>
          </Card>
        ))}
      </Page>
    </>
  );
}
