import Link from "next/link";
import type { Metadata } from "next";
import { Plus } from "lucide-react";
import { DocumentList } from "@/components/documentos/lista";
import { PageHeader } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { MenuButton } from "@/components/ui/menus";
import { currentUser, canWrite } from "@/lib/permissoes";
import type { SearchParams } from "@/lib/utils";

export const metadata: Metadata = { title: "Pedidos de compra" };

export default async function Lista({ searchParams }: { searchParams: SearchParams }) {
  const sp = Object.fromEntries(Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] ?? "" : v ?? ""]));
  const user = await currentUser();
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Compras", href: "/compras" }]}
        title="Pedidos de compra"
        actions={
          canWrite(user.role) && (
            <>
              
              <Button asChild>
                <Link href="/compras/pedidos/novo">
                  <Plus /> Novo pedido de compra
                </Link>
              </Button>
            </>
          )
        }
      />
      <DocumentList kind="PURCHASE_ORDER" base="/compras/pedidos" sp={sp} />
    </>
  );
}
