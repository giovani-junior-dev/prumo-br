"use client";
import { useState } from "react";
import { Input, Select } from "@/components/ui/input";
import { normalizarTexto } from "@/lib/contabil/regras-bancarias";
import { LIMITES } from "@/lib/limites";

/** Busca por texto numa lista de registros e devolve "Tipo:id" no campo `registro`. */
export function BuscaRegistro({ registros }: { registros: { valor: string; rotulo: string }[] }) {
  const [q, setQ] = useState("");
  const alvo = normalizarTexto(q);
  const achados = (alvo ? registros.filter((r) => normalizarTexto(r.rotulo).includes(alvo)) : registros).slice(0, 50);
  return (
    <div className="space-y-2">
      <Input value={q} onChange={(e) => setQ(e.target.value)} maxLength={LIMITES.busca} placeholder="Buscar por número, contato ou nome" aria-label="Buscar registro" />
      <Select name="registro" required size={8} className="h-auto" aria-label="Registro">
        {achados.map((r) => (
          <option key={r.valor} value={r.valor}>
            {r.rotulo}
          </option>
        ))}
      </Select>
      <p className="text-[12px] text-slate-500">{achados.length ? `${achados.length} registro(s)${achados.length === 50 ? " (refine a busca)" : ""}` : "Nenhum registro encontrado."}</p>
    </div>
  );
}
