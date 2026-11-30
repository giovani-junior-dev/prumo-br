"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import * as P from "@radix-ui/react-popover";
import { Columns3, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { salvarColunas } from "@/app/acoes/listas";

/** Menu de colunas visíveis da lista; a escolha fica salva na preferência do usuário. */
export function Colunas({ lista, opcoes, visiveis }: { lista: string; opcoes: { chave: string; rotulo: string }[]; visiveis: string[] }) {
  const router = useRouter();
  const [marcadas, setMarcadas] = useState(visiveis);
  const [erro, setErro] = useState("");
  const [salvando, start] = useTransition();

  function alternar(chave: string) {
    const nova = marcadas.includes(chave) ? marcadas.filter((c) => c !== chave) : opcoes.map((o) => o.chave).filter((c) => c === chave || marcadas.includes(c));
    setMarcadas(nova);
    start(async () => {
      const fd = new FormData();
      fd.set("lista", lista);
      nova.forEach((c) => fd.append("colunas", c));
      const r = await salvarColunas(undefined, fd);
      setErro(r?.error ?? "");
      router.refresh();
    });
  }

  return (
    <P.Root>
      <P.Trigger asChild>
        <Button size="sm" variant="ghost">
          {salvando ? <Loader2 className="animate-spin" /> : <Columns3 />} Colunas
        </Button>
      </P.Trigger>
      <P.Portal>
        <P.Content align="end" sideOffset={4} className="z-50 w-56 rounded-md border bg-white p-2 text-[13px] shadow-lg">
          <p className="px-1 pb-1 text-[11.5px] font-semibold uppercase text-slate-500">Colunas visíveis</p>
          {opcoes.map((o) => (
            <label key={o.chave} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 hover:bg-slate-50">
              <input type="checkbox" className="size-4 accent-brand-700" checked={marcadas.includes(o.chave)} onChange={() => alternar(o.chave)} />
              {o.rotulo}
            </label>
          ))}
          {erro && <p className="px-1 pt-1 text-[12px] text-rose-700">{erro}</p>}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
