"use client";
import { useState } from "react";
import { Check, Copy } from "lucide-react";

/** Código de barras Intercalado 2 de 5 em SVG (larguras em módulos, barra e espaço alternados). */
function Barras({ larguras }: { larguras: number[] }) {
  const total = larguras.reduce((a, n) => a + n, 0);
  let x = 0;
  const rects = larguras.map((n, i) => {
    const r = i % 2 === 0 ? <rect key={i} x={x} y={0} width={n} height={50} fill="#000" /> : null;
    x += n;
    return r;
  });
  return (
    <svg viewBox={`0 0 ${total} 50`} preserveAspectRatio="none" className="h-12 w-full max-w-[420px]" role="img" aria-label="Código de barras do boleto">
      {rects}
    </svg>
  );
}

/** Bloco do boleto na página pública (spec 13, Z2): linha digitável com botão de copiar e o código de barras. */
export function BoletoPublico({ linha, barras, cor, valor, vencimento, banco }: { linha: string; barras: number[]; cor: string; valor: string; vencimento: string; banco: string }) {
  const [copiado, setCopiado] = useState(false);
  return (
    <section className="mx-6 mb-5 space-y-2 rounded-md border px-4 py-4">
      <p className="font-semibold" style={{ color: cor }}>
        Pague {valor} com boleto
      </p>
      <p className="text-[12.5px] text-slate-600">
        {banco} · vencimento {vencimento}. Use a linha digitável no aplicativo do banco ou leia o código de barras.
      </p>
      <p className="break-all rounded-md border bg-slate-50 p-2 font-mono text-[12.5px] text-slate-800" aria-label="Linha digitável">
        {linha}
      </p>
      <Barras larguras={barras} />
      <button
        type="button"
        onClick={async () => {
          await navigator.clipboard.writeText(linha.replace(/\D/g, ""));
          setCopiado(true);
          setTimeout(() => setCopiado(false), 2500);
        }}
        className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-medium text-white"
        style={{ background: cor }}
      >
        {copiado ? <Check className="size-4" /> : <Copy className="size-4" />} {copiado ? "Copiada" : "Copiar linha digitável"}
      </button>
    </section>
  );
}
