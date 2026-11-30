import { Suspense } from "react";
import { redirect } from "next/navigation";
import { TopBar } from "@/components/shell/topbar";
import { AvisoPermissao } from "@/components/shell/aviso";
import { carregarFuso } from "@/lib/fuso";
import { precisaInstalar } from "@/lib/servicos/instalacao";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  if (await precisaInstalar()) redirect("/instalar");
  await carregarFuso(); // lê Company.timezone só na primeira vez (a instrumentação já carrega ao subir)
  return (
    <div className="min-h-screen">
      <TopBar />
      <Suspense>
        <AvisoPermissao />
      </Suspense>
      <main>{children}</main>
    </div>
  );
}
