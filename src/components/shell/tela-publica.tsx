import Link from "next/link";
import { Logo } from "./logo";

/** Moldura das telas sem login (convite, redefinição de senha). */
export function TelaPublica({ titulo, subtitulo, children }: { titulo: string; subtitulo?: string; children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-slate-50 p-6">
      <Link href="/login" className="rounded-lg bg-brand-900 px-3 py-2 text-white" aria-label="Ir para o login">
        <Logo />
      </Link>
      <section className="card w-full max-w-sm p-6">
        <h1 className="text-lg font-semibold text-slate-900">{titulo}</h1>
        {subtitulo && <p className="mt-1 text-[13px] text-slate-600">{subtitulo}</p>}
        <div className="mt-5">{children}</div>
      </section>
    </main>
  );
}
