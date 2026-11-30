import { formatBRL } from "@/lib/contabil/dinheiro";
import { emReais, formatarMoeda, MOEDA_BASE } from "@/lib/contabil/cambio";

/** Valor na moeda do documento e, quando não é real, o equivalente em reais pela cotação do documento. */
export function ValorEmMoeda({ cents, moeda, taxa, className }: { cents: number; moeda: string; taxa: number; className?: string }) {
  if (moeda === MOEDA_BASE) return <span className={className}>{formatBRL(cents)}</span>;
  return (
    <span className={className}>
      {formatarMoeda(cents, moeda)}
      <span className="block text-[11.5px] font-normal text-slate-500" title={`Cotação ${taxa.toLocaleString("pt-BR", { maximumFractionDigits: 6 })}`}>
        {formatBRL(emReais(cents, taxa))}
      </span>
    </span>
  );
}
