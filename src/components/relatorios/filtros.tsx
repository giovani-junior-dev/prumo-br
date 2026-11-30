import { Select } from "@/components/ui/input";

/** Seletor de regime (competência ou caixa). Sem escolha na URL, mostra o padrão da empresa. */
export function BasisFilter({ value, padrao = "ACCRUAL" }: { value?: string; padrao?: "ACCRUAL" | "CASH" }) {
  return (
    <label>
      <span className="field-label">Regime</span>
      <Select name="regime" defaultValue={value || (padrao === "CASH" ? "caixa" : "competencia")} className="w-40">
        <option value="competencia">Competência</option>
        <option value="caixa">Caixa</option>
      </Select>
    </label>
  );
}

/** Quantos períodos entram na comparação. */
export function PeriodsFilter({ value }: { value?: string }) {
  return (
    <label>
      <span className="field-label">Períodos</span>
      <Select name="periodos" defaultValue={value ?? "1"} className="w-24">
        {[1, 2, 3, 4, 5, 6, 12].map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </Select>
    </label>
  );
}
