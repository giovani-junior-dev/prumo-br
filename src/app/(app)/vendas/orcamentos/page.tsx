import Link from "next/link";
import type { Metadata } from "next";
import { Plus } from "lucide-react";
import { DocumentList } from "@/components/documentos/lista";
import { PageHeader } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { MenuButton } from "@/components/ui/menus";
import { currentUser, canWrite } from "@/lib/permissoes";
import type { SearchParams } from "@/lib/utils";

export const metadata: Metadata = { title: "Orçamentos" };

export default async function Lista({ searchParams }: { searchParams: SearchParams }) {
  const sp = Object.fromEntries(Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] ?? "" : v ?? ""]));
  const user = await currentUser();
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Vendas", href: "/vendas" }]}
        title="Orçamentos"
        actions={
          canWrite(user.role) && (
            <>
              
              <Button asChild>
                <Link href="/vendas/orcamentos/novo">
                  <Plus /> Novo orçamento
                </Link>
              </Button>
            </>
          )
        }
      />
      <DocumentList kind="QUOTE" base="/vendas/orcamentos" sp={sp} />
    </>
  );
}
