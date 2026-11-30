import Link from "next/link";
import type { Metadata } from "next";
import { Plus } from "lucide-react";
import { DocumentList } from "@/components/documentos/lista";
import { PageHeader } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { MenuButton } from "@/components/ui/menus";
import { currentUser, canWrite } from "@/lib/permissoes";
import type { SearchParams } from "@/lib/utils";

export const metadata: Metadata = { title: "Faturas" };

export default async function Lista({ searchParams }: { searchParams: SearchParams }) {
  const sp = Object.fromEntries(Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] ?? "" : v ?? ""]));
  const user = await currentUser();
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Vendas", href: "/vendas" }]}
        title="Faturas"
        actions={
          canWrite(user.role) && (
            <>
              <MenuButton label="Mais" items={[{ label: "Nova nota de crédito", href: "/vendas/faturas/nova?tipo=nota" }, { label: "Importar faturas", href: "/vendas/faturas/importar" }, { label: "Extratos de clientes", href: "/vendas/extratos" }, { label: "Faturas recorrentes", href: "/vendas/faturas?aba=recorrentes" }, { label: "Contas a receber por vencimento", href: "/relatorios/contas-a-receber" }]} />
              <Button asChild>
                <Link href="/vendas/faturas/nova">
                  <Plus /> Nova fatura
                </Link>
              </Button>
            </>
          )
        }
      />
      <DocumentList kind="INVOICE" base="/vendas/faturas" sp={sp} />
    </>
  );
}
