import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Logo } from "@/components/shell/logo";
import { precisaInstalar } from "@/lib/servicos/instalacao";
import { InstalarForm } from "./form";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Primeiro acesso" };

export default async function InstalarPage() {
  if (!(await precisaInstalar())) redirect("/login");
  const pedirCodigo = process.env.PRUMO_DESKTOP !== "1";

  return (
    <main className="grid min-h-screen lg:grid-cols-[1fr_640px]">
      <section className="relative hidden overflow-hidden bg-brand-900 p-12 text-white lg:flex lg:flex-col">
        <Logo className="text-white" />
        <div className="mt-auto max-w-lg">
          <h1 className="text-3xl font-semibold leading-tight">As contas da empresa em ordem, do extrato ao balanço.</h1>
          <p className="mt-4 text-white/75">Configure sua empresa e crie o primeiro acesso de administrador para começar a usar o Prummo.</p>
        </div>
        <div className="pointer-events-none absolute -right-24 -top-24 size-96 rounded-full bg-brand-500/20 blur-3xl" />
      </section>
      <section className="flex items-center justify-center bg-white p-8">
        <div className="w-full max-w-xl">
          <h2 className="text-xl font-semibold text-slate-900">Primeiro acesso</h2>
          <p className="mt-1 text-slate-500">Preencha os dados iniciais da empresa e do administrador.</p>
          <InstalarForm pedirCodigo={pedirCodigo} />
        </div>
      </section>
    </main>
  );
}
