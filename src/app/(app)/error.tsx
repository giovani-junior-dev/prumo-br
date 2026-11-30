"use client";
import { Button } from "@/components/ui/button";

export default function Erro({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <div className="mx-auto max-w-lg px-6 py-16 text-center">
      <h1 className="text-lg font-semibold text-slate-900">Algo deu errado</h1>
      <p className="mt-2 text-slate-600">{error.message || "Não foi possível carregar esta página."}</p>
      <Button className="mt-6" onClick={reset}>
        Tentar de novo
      </Button>
    </div>
  );
}
