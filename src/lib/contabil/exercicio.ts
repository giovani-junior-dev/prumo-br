// Exercício fiscal e fusos horários aceitos nas configurações. Funções puras.
export { fusoValido } from "./datas";

/** Fusos oferecidos na tela; todos mantêm no mesmo dia uma data gravada ao meio-dia UTC. */
export const FUSOS: { id: string; nome: string }[] = [
  { id: "America/Noronha", nome: "Fernando de Noronha (UTC−2)" },
  { id: "America/Sao_Paulo", nome: "Brasília (UTC−3)" },
  { id: "America/Manaus", nome: "Amazonas (UTC−4)" },
  { id: "America/Cuiaba", nome: "Mato Grosso (UTC−4)" },
  { id: "America/Porto_Velho", nome: "Rondônia (UTC−4)" },
  { id: "America/Boa_Vista", nome: "Roraima (UTC−4)" },
  { id: "America/Rio_Branco", nome: "Acre (UTC−5)" },
  { id: "UTC", nome: "UTC" },
  { id: "Europe/Lisbon", nome: "Lisboa" },
];

/** Primeiro dia do exercício que contém `ref`, com início no mês `mesInicio` (1 a 12). */
export function inicioDoExercicio(mesInicio: number, ref: Date): Date {
  const ano = ref.getUTCMonth() + 1 >= mesInicio ? ref.getUTCFullYear() : ref.getUTCFullYear() - 1;
  return new Date(Date.UTC(ano, mesInicio - 1, 1, 12));
}

/** Último dia do exercício que contém `ref`. */
export function fimDoExercicio(mesInicio: number, ref: Date): Date {
  const ini = inicioDoExercicio(mesInicio, ref);
  return new Date(Date.UTC(ini.getUTCFullYear() + 1, ini.getUTCMonth(), 0, 12));
}
