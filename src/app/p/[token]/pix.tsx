"use client";
import { useState } from "react";
import { Check, Copy } from "lucide-react";

/** Bloco Pix da página pública: QR Code e "Pix copia e cola" com botão de copiar. */
export function PixCopiaECola({ payload, qr, cor, valor }: { payload: string; qr: string; cor: string; valor: string }) {
  const [copiado, setCopiado] = useState(false);
  return (
    <section className="mx-6 mb-5 flex flex-wrap items-center gap-5 rounded-md border px-4 py-4">
      <img src={qr} alt="QR Code Pix" width={150} height={150} className="rounded" />
      <div className="min-w-[220px] flex-1 space-y-2">
        <p className="font-semibold" style={{ color: cor }}>
          Pague {valor} com Pix
        </p>
        <p className="text-[12.5px] text-slate-600">Aponte a câmera do aplicativo do banco para o QR Code ou copie o código abaixo.</p>
        <textarea readOnly value={payload} rows={3} className="w-full resize-none rounded-md border bg-slate-50 p-2 font-mono text-[11px] text-slate-700" aria-label="Pix copia e cola" />
        <button
          type="button"
          onClick={async () => {
            await navigator.clipboard.writeText(payload);
            setCopiado(true);
            setTimeout(() => setCopiado(false), 2500);
          }}
          className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-medium text-white"
          style={{ background: cor }}
        >
          {copiado ? <Check className="size-4" /> : <Copy className="size-4" />} {copiado ? "Copiado" : "Copiar código Pix"}
        </button>
      </div>
    </section>
  );
}
