import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Logo } from "@/components/shell/logo";
import { prisma } from "@/lib/db";
import { precisaInstalar } from "@/lib/servicos/instalacao";
import { LoginForm } from "./form";

export const dynamic = "force-dynamic";

const AVISOS: Record<string, string> = {
  "conta-criada": "Conta criada. Entre com o seu e-mail e a senha que você escolheu.",
  "senha-redefinida": "Senha redefinida. Entre com a nova senha.",
  "senha-trocada": "Senha trocada. Entre de novo com a nova senha.",
  "sessoes-encerradas": "Você saiu de todos os aparelhos. Entre de novo.",
};

export const metadata: Metadata = { title: "Entrar" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ callbackUrl?: string; aviso?: string }> }) {
  if (await precisaInstalar()) redirect("/instalar");
  const company = await prisma.company.findFirst({ select: { demo: true } });
  const demo = company?.demo === true;
  const sp = await searchParams;
  let next = "/";
  try {
    if (sp.callbackUrl) next = new URL(sp.callbackUrl, "http://x").pathname || "/";
  } catch {}
  return (
    <main className="grid min-h-screen lg:grid-cols-[1fr_520px]">
      <section className="relative hidden overflow-hidden bg-brand-900 p-12 text-white lg:flex lg:flex-col">
        <Logo className="text-white" />
        <div className="mt-auto max-w-lg">
          <h1 className="text-3xl font-semibold leading-tight">As contas da empresa em ordem, do extrato ao balanço.</h1>
          <p className="mt-4 text-white/75">Faturas, contas a pagar, conciliação bancária e relatórios contábeis num só lugar, com partidas dobradas em cada lançamento.</p>
          <div className="mt-10 grid grid-cols-3 gap-4 text-sm">
            {[
              ["Conciliação", "extrato x sistema"],
              ["DRE e Balanço", "direto do razão"],
              ["Fluxo de caixa", "30, 60 e 90 dias"],
            ].map(([a, b]) => (
              <div key={a} className="rounded-lg bg-white/10 p-3">
                <p className="font-semibold">{a}</p>
                <p className="text-white/65">{b}</p>
              </div>
            ))}
          </div>
        </div>
        <div className="pointer-events-none absolute -right-24 -top-24 size-96 rounded-full bg-brand-500/20 blur-3xl" />
      </section>
      <section className="flex items-center justify-center bg-white p-8">
        <div className="w-full max-w-sm">
          <h2 className="text-xl font-semibold text-slate-900">Entrar</h2>
          <p className="mt-1 text-slate-500">Use seu e-mail e senha de acesso.</p>
          {sp.aviso && AVISOS[sp.aviso] && <p className="mt-4 rounded-md bg-emerald-50 px-3 py-2 text-[12.5px] text-emerald-800 ring-1 ring-emerald-200">{AVISOS[sp.aviso]}</p>}
          <LoginForm next={next} demo={demo} />
          <Link href="/login/esqueci" className="mt-3 block text-[13px] text-brand-700 hover:underline">
            Esqueci a senha
          </Link>
          {demo && (
            <div className="mt-8 rounded-md border border-dashed border-slate-300 bg-slate-50 p-3 text-[12.5px] text-slate-600">
              <p className="font-medium text-slate-700">Acesso de demonstração</p>
              <p className="mt-1">admin@aurora.example · admin123</p>
              <p>financeiro@aurora.example · financeiro123</p>
              <p>leitura@aurora.example · leitura123</p>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
