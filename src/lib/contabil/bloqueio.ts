// Datas de bloqueio: até lockDate só ADMIN lança; até hardLockDate ninguém lança. Função pura.
import { formatDate } from "./datas";

export class PeriodoBloqueado extends Error {}

export interface DatasDeBloqueio {
  lockDate?: Date | null;
  hardLockDate?: Date | null;
}

/** Dia (UTC) da data, para comparar sem depender da hora. */
const dia = (d: Date) => d.toISOString().slice(0, 10);

/** Recusa (lança PeriodoBloqueado) quando a data cai num período bloqueado para o papel. */
export function checarBloqueio(data: Date, datas: DatasDeBloqueio, role: string): void {
  if (datas.hardLockDate && dia(data) <= dia(datas.hardLockDate)) throw new PeriodoBloqueado(`Período bloqueado até ${formatDate(datas.hardLockDate)}.`);
  if (role !== "ADMIN" && datas.lockDate && dia(data) <= dia(datas.lockDate)) throw new PeriodoBloqueado(`Período bloqueado até ${formatDate(datas.lockDate)}.`);
}
