"use client";
import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Campo com o endereço público e botão "Copiar link". */
export function CopiarLink({ url }: { url: string }) {
  const [copiado, setCopiado] = useState(false);
  return (
    <div className="flex min-w-[280px] flex-1 items-center gap-2">
      <input readOnly value={url} className="h-8 flex-1 rounded-md border bg-slate-50 px-2 font-mono text-[12px] text-slate-700" aria-label="Link público" onFocus={(e) => e.target.select()} />
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={async () => {
          await navigator.clipboard.writeText(url);
          setCopiado(true);
          setTimeout(() => setCopiado(false), 2500);
        }}
      >
        {copiado ? <Check /> : <Copy />} {copiado ? "Copiado" : "Copiar link"}
      </Button>
    </div>
  );
}
