"use client";
import { useState } from "react";
import { Importador, type CampoImportador } from "@/components/importar/importador";
import { confirmarImportacaoLancamentos, previaImportacaoLancamentos } from "@/app/acoes/lancamentos";

const CAMPOS: CampoImportador[] = [
  { chave: "data", rotulo: "Data", obrigatorio: true, tipo: "data" },
  { chave: "numero", rotulo: "Número", obrigatorio: true },
  { chave: "historico", rotulo: "Histórico", obrigatorio: true },
  { chave: "conta", rotulo: "Conta (código)", obrigatorio: true },
  { chave: "debito", rotulo: "Débito", tipo: "dinheiro" },
  { chave: "credito", rotulo: "Crédito", tipo: "dinheiro" },
  { chave: "contato", rotulo: "Contato" },
  { chave: "rastreio", rotulo: "Rastreio" },
];

/** Importador de lançamentos com a escolha de gravar como rascunho ou lançado. */
export function ImportarLancamentos() {
  const [modo, setModo] = useState<"rascunho" | "lancado">("rascunho");
  return (
    <div className="space-y-3">
      <fieldset className="card flex flex-wrap items-center gap-4 px-5 py-3 text-[13px]">
        <legend className="sr-only">Gravar como</legend>
        <span className="font-medium text-slate-700">Gravar como:</span>
        <label className="flex items-center gap-1.5">
          <input type="radio" name="modo" checked={modo === "rascunho"} onChange={() => setModo("rascunho")} className="accent-brand-700" /> Rascunho
        </label>
        <label className="flex items-center gap-1.5">
          <input type="radio" name="modo" checked={modo === "lancado"} onChange={() => setModo("lancado")} className="accent-brand-700" /> Lançado
        </label>
      </fieldset>
      <Importador
        titulo="Lançamentos manuais"
        campos={CAMPOS}
        nomeModelo="lancamentos.csv"
        previa={previaImportacaoLancamentos}
        confirmar={(prev, fd) => {
          fd.set("modo", modo);
          return confirmarImportacaoLancamentos(prev, fd);
        }}
      />
    </div>
  );
}
