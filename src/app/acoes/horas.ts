"use server";
// Cronômetro e planilha semanal de horas.
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { acao } from "@/lib/acao";
import { registrar } from "@/lib/auditoria";
import { formatDate, parseDate, today } from "@/lib/contabil/datas";
import { parseBRL } from "@/lib/contabil/dinheiro";
import { diasDaSemana, minutosCronometro, parseHoras, PASSOS_CRONOMETRO, planejarCelula } from "@/lib/contabil/projetos";
import { requireHoras } from "@/lib/servicos/horas";
import { lim } from "@/lib/limites";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

/** Inicia o cronômetro do usuário na tarefa. Um por usuário. */
export const iniciarCronometro = acao("TODOS", async (fd) => {
  const { user, task } = await requireHoras(z.string().max(...lim("id", "Tarefa")).min(1, "Escolha a tarefa.").parse(s(fd, "taskId")));
  if (task.archived) return { error: "A tarefa está arquivada. Restaure-a para lançar horas." };
  if (await prisma.timer.findUnique({ where: { userId: user.id } })) return { error: "Já há um cronômetro rodando. Pare-o antes de iniciar outro." };
  await prisma.timer.create({ data: { userId: user.id, taskId: task.id, startedAt: new Date(), description: s(fd, "description") } });
  revalidatePath("/", "layout");
  return { ok: "Cronômetro iniciado." };
});

/** Para o cronômetro e grava o apontamento de hoje, arredondado para cima no passo da empresa. */
export const pararCronometro = acao("TODOS", async (_fd, user) => {
  const timer = await prisma.timer.findUnique({ where: { userId: user.id } });
  if (!timer) return { error: "Nenhum cronômetro rodando." };
  await requireHoras(timer.taskId);
  const company = await prisma.company.findFirst();
  const minutes = minutosCronometro(timer.startedAt, new Date(), company?.timerRounding ?? 1);
  await prisma.$transaction([
    prisma.timeEntry.create({ data: { taskId: timer.taskId, userId: user.id, date: today(), minutes, description: timer.description } }),
    prisma.timer.delete({ where: { userId: user.id } }),
  ]);
  revalidatePath("/", "layout");
  return { ok: `Apontamento de ${minutes} min gravado.` };
});

/** Descarta o cronômetro sem gravar horas. */
export const descartarCronometro = acao("TODOS", async (_fd, user) => {
  await prisma.timer.deleteMany({ where: { userId: user.id } });
  revalidatePath("/", "layout");
  return { ok: "Cronômetro descartado." };
});

/** Passo de arredondamento do cronômetro (1, 6 ou 15 minutos). Só ADMIN. */
export const salvarArredondamento = acao("ADMIN", async (fd) => {
  const passo = Number(s(fd, "passo"));
  if (!(PASSOS_CRONOMETRO as readonly number[]).includes(passo)) return { error: "Escolha 1, 6 ou 15 minutos." };
  await prisma.company.updateMany({ data: { timerRounding: passo } });
  revalidatePath("/projetos/horas");
  return { ok: `O cronômetro arredonda para cima em ${passo} min.` };
});

/**
 * Planilha semanal: cada célula `c_<tarefa>_<0..6>` (segunda a domingo) vale um apontamento do usuário no dia.
 * Valida tudo antes de gravar; célula zerada apaga; apontamento faturado não muda.
 */
export const salvarPlanilha = acao("TODOS", async (fd, user) => {
  const semana = parseDate(s(fd, "semana"));
  if (!semana) return { error: "Semana inválida." };
  const dias = diasDaSemana(semana);
  const celulas: { taskId: string; dia: number; minutes: number }[] = [];
  for (const [k, v] of fd.entries()) {
    const m = /^c_(.+)_([0-6])$/.exec(k);
    if (!m) continue;
    const minutes = parseHoras(String(v));
    if (minutes === null) return { error: `Valor inválido: "${String(v)}". Use h:mm, como 1:30.` };
    if (minutes > 24 * 60) return { error: "Um dia não passa de 24 horas." };
    celulas.push({ taskId: m[1], dia: Number(m[2]), minutes });
  }
  const n = await prisma.$transaction(async (tx) => {
    for (const taskId of new Set(celulas.map((c) => c.taskId))) {
      const { task } = await requireHoras(taskId, tx);
      if (task.archived && celulas.some((c) => c.taskId === taskId && c.minutes > 0)) {
        const temHoras = await tx.timeEntry.count({ where: { taskId, userId: user.id, date: { gte: dias[0], lte: dias[6] } } });
        if (!temHoras) throw new Error("Uma das tarefas está arquivada. Restaure-a para lançar horas.");
      }
    }
    let mudancas = 0;
    for (const c of celulas) {
      const date = dias[c.dia];
      const existentes = await tx.timeEntry.findMany({ where: { taskId: c.taskId, userId: user.id, date }, orderBy: { id: "asc" } });
      const plano = planejarCelula(existentes, c.minutes);
      if (plano.op === "nada") continue;
      if (plano.op === "bloqueada") throw new Error(`O apontamento de ${formatDate(date)} já foi faturado e não pode ser alterado.`);
      if (plano.op === "criar") await tx.timeEntry.create({ data: { taskId: c.taskId, userId: user.id, date, minutes: plano.minutes } });
      if (plano.op === "alterar") await tx.timeEntry.update({ where: { id: plano.id }, data: { minutes: plano.minutes } });
      if (plano.op === "apagar") await tx.timeEntry.deleteMany({ where: { id: { in: plano.ids } } });
      if (plano.op === "substituir") {
        await tx.timeEntry.deleteMany({ where: { id: { in: plano.ids } } });
        await tx.timeEntry.create({ data: { taskId: c.taskId, userId: user.id, date, minutes: plano.minutes, description: existentes[0].description } });
      }
      mudancas++;
    }
    return mudancas;
  });
  revalidatePath("/projetos", "layout");
  return { ok: n ? `Planilha salva (${n} ${n === 1 ? "célula alterada" : "células alteradas"}).` : "Nada mudou." };
});

/** Custo por hora do usuário (o que a empresa paga por hora dele). Só ADMIN; vazio apaga. */
export const salvarCustoHora = acao("ADMIN", async (fd) => {
  const raw = s(fd, "costRate");
  const costRate = raw ? parseBRL(raw) : null;
  if (raw && (costRate === null || costRate < 0)) return { error: "Informe um custo por hora válido." };
  const userId = z.string().max(...lim("id", "Usuário")).min(1).parse(s(fd, "userId"));
  await prisma.$transaction(async (tx) => {
    const before = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { costRate: true } });
    await tx.user.update({ where: { id: userId }, data: { costRate } });
    await registrar(tx, { entity: "User", entityId: userId, action: "UPDATE", before: { costRate: before.costRate }, after: { costRate } });
  });
  revalidatePath("/configuracoes/usuarios");
  revalidatePath("/projetos", "layout");
  return { ok: costRate === null ? "Custo por hora removido." : "Custo por hora salvo." };
});
