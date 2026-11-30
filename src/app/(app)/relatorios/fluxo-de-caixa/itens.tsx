// Itens das ações sugeridas do fluxo de caixa (spec 14, R27).
import Link from "next/link";
import { formatBRL } from "@/lib/contabil/dinheiro";
import type { ProjectionItem } from "@/lib/contabil/fluxo-projecao";

/** Página do documento. Lançamento manual e previsão não têm página (o id deles não é de conta nem de fatura). */
export const hrefDoDocumento = (i: ProjectionItem) => `${i.type === "INVOICE" ? "/vendas/faturas" : "/compras/contas"}/${i.id}`;

/** Item das ações sugeridas. O lançamento manual recorrente repete o id: a chave usa também a posição. */
export function itemSugerido(item: ProjectionItem, k: number) {
  const rotulo = `${item.label} · ${item.contactName}`;
  return (
    <li key={`${item.id}-${k}`} className="flex justify-between gap-2">
      {item.source === "DOCUMENT" ? (
        <Link href={hrefDoDocumento(item)} className="link truncate">
          {rotulo}
        </Link>
      ) : (
        <span className="truncate">{rotulo}</span>
      )}
      <span className="tabular-nums">{formatBRL(item.amount)}</span>
    </li>
  );
}
