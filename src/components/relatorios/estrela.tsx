"use client";
import { Star } from "lucide-react";
import { alternarFavorito } from "@/app/acoes/relatorios";
import { FormAcao, useAcaoSemReset } from "@/components/ui/form";
import { cn } from "@/lib/utils";

export function FavoriteStar({ slug, on }: { slug: string; on: boolean }) {
  const { onSubmit, pending } = useAcaoSemReset(alternarFavorito, undefined);
  return (
    <FormAcao onSubmit={onSubmit} pending={pending} className="inline-flex">
      <input type="hidden" name="slug" value={slug} />
      <button className="rounded p-1 hover:bg-slate-100" aria-label={on ? "Remover dos favoritos" : "Adicionar aos favoritos"} title={on ? "Remover dos favoritos" : "Adicionar aos favoritos"}>
        <Star className={cn("size-4", on ? "fill-brand-600 text-brand-600" : "text-slate-400")} />
      </button>
    </FormAcao>
  );
}
