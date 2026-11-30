import Link from "next/link";
import type { Metadata } from "next";
import { Plus } from "lucide-react";
import { DocumentList } from "@/components/documentos/lista";
import { PageHeader } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { MenuButton } from "@/components/ui/menus";
import { currentUser, canWrite } from "@/lib/permissoes";
import type { SearchParams } from "@/lib/utils";

export const metadata: Metadata = { title: "Contas a pagar" };

export default async function Lista({ searchParams }: { searchParams: SearchParams }) {
  const sp = Object.fromEntries(Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] ?? "" : v ?? ""]));
  const user = await currentUser();
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Compras", href: "/compras" }]}
        title="Contas a pagar"
        actions={
          canWrite(user.role) && (
            <>
              <MenuButton
                label="Mais"
                items={[
                  { label: "Importar contas a pagar", href: "/compras/contas/importar" },
                  { label: "Conta a partir da NF-e (XML)", href: "/compras/contas/nfe" },
                  { label: "Pagamentos em lote", href: "/compras/pagamentos-em-lote" },
                  { label: "Pedidos de compra", href: "/compras/pedidos" },
                  { label: "Contas a pagar por vencimento", href: "/relatorios/contas-a-pagar" },
                ]}
              />
              <Button asChild>
                <Link href="/compras/contas/nova">
                  <Plus /> Nova conta a pagar
                </Link>
              </Button>
            </>
          )
        }
      />
      <DocumentList kind="BILL" base="/compras/contas" sp={sp} />
    </>
  );
}
