// Envio agendado de relatórios [X22]: frequências e a próxima data de execução. Função pura.
import { addDays, addMonths } from "@/lib/contabil/datas";

export const FREQUENCIAS_ENVIO = { DIARIO: "Diário", SEMANAL: "Semanal", MENSAL: "Mensal", TRIMESTRAL: "Trimestral" } as const;
export type FrequenciaEnvio = keyof typeof FREQUENCIAS_ENVIO;

/**
 * Próxima data depois de `agora`, contando a partir de `base` pela frequência. Envio atrasado
 * (servidor desligado) não se acumula: pula direto para a primeira data futura. Mês curto usa o último dia.
 */
export function proximaExecucao(base: Date, frequencia: string, agora: Date): Date {
  const passo = (k: number) => {
    if (frequencia === "DIARIO") return addDays(base, k);
    if (frequencia === "SEMANAL") return addDays(base, 7 * k);
    return addMonths(base, (frequencia === "TRIMESTRAL" ? 3 : 1) * k);
  };
  for (let k = 1; k < 10_000; k++) {
    const d = passo(k);
    if (d > agora) return d;
  }
  throw new Error("Frequência inválida.");
}
