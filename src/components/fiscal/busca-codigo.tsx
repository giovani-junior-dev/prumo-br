"use client";
// Campo de código fiscal com busca nas tabelas da calculadora (dados abertos), com debounce de 300 ms.
// A digitação é livre: sem resposta, o campo segue como texto comum.
import { useEffect, useState } from "react";
import { Field, Input } from "@/components/ui/input";

type Tipo = "ncm" | "nbs" | "cst" | "classtrib";

export function BuscaCodigo({ tipo, name, label, placeholder, defaultValue = "", hint, className }: { tipo: Tipo; name: string; label: string; placeholder?: string; defaultValue?: string; hint?: string; className?: string }) {
  const [valor, setValor] = useState(defaultValue);
  const [descricao, setDescricao] = useState<string | null>(null);

  useEffect(() => {
    if (!valor) {
      setDescricao(null);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/fiscal/dados-abertos/${tipo}?q=${encodeURIComponent(valor)}&data=${new Date().toISOString().slice(0, 10)}`);
        if (!r.ok) {
          setDescricao(null);
          return;
        }
        const j = (await r.json()) as { itens?: { codigo: string; descricao: string }[] };
        const achado = j.itens?.find((i) => i.codigo === valor);
        setDescricao(achado ? achado.descricao : null);
      } catch {
        setDescricao(null);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [tipo, valor]);

  return (
    <Field label={label} hint={descricao ?? hint} className={className}>
      <Input name={name} value={valor} onChange={(e) => setValor(e.target.value)} placeholder={placeholder} inputMode="numeric" />
    </Field>
  );
}
