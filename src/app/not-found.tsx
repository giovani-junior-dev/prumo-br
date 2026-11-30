import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-lg px-6 py-24 text-center">
      <p className="text-sm font-semibold text-brand-700">404</p>
      <h1 className="mt-1 text-xl font-semibold text-slate-900">Página não encontrada</h1>
      <Link href="/" className="link mt-6 inline-block">
        Voltar ao início
      </Link>
    </div>
  );
}
