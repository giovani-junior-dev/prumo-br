import { Field, Input, Select } from "@/components/ui/input";
import { CHARGE_LABEL, CHARGE_TYPES } from "@/lib/contabil/projetos";

const reais = (cents: number) => (cents ? (cents / 100).toFixed(2).replace(".", ",") : "");

/** Campos da tarefa do projeto, iguais em "Nova tarefa" e "Editar tarefa". */
export function TarefaCampos({ t }: { t?: { name: string; rate: number; estimatedMinutes: number; chargeType: string; fixedAmount: number } }) {
  return (
    <>
      <Field label="Nome">
        <Input name="name" defaultValue={t?.name} required />
      </Field>
      <Field label="Cobrança" hint="Por hora: horas × valor. Valor fechado: um valor pela tarefa inteira. Não faturável: horas internas.">
        <Select name="chargeType" defaultValue={t?.chargeType ?? "HOURLY"}>
          {CHARGE_TYPES.map((c) => (
            <option key={c} value={c}>
              {CHARGE_LABEL[c]}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid grid-cols-3 gap-2">
        <Field label="Valor por hora (R$)">
          <Input name="rate" placeholder="0,00" defaultValue={t ? (t.rate / 100).toFixed(2).replace(".", ",") : ""} />
        </Field>
        <Field label="Valor fechado (R$)">
          <Input name="fixedAmount" placeholder="0,00" defaultValue={reais(t?.fixedAmount ?? 0)} />
        </Field>
        <Field label="Horas estimadas">
          <Input name="hours" placeholder="0" defaultValue={t?.estimatedMinutes ? String(t.estimatedMinutes / 60).replace(".", ",") : ""} />
        </Field>
      </div>
    </>
  );
}
