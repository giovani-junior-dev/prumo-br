// Quem lança horas e onde: membros da equipe do projeto, além de ADMIN e FINANCEIRO.
import { prisma, type Tx } from "@/lib/db";
import { canWrite, currentUser, SemPermissao, type CurrentUser } from "@/lib/permissoes";
import { diasDaSemana, resumoPorPessoa } from "@/lib/contabil/projetos";

export async function isMember(userId: string, projectId: string, tx: Tx = prisma): Promise<boolean> {
  return !!(await tx.projectMember.findUnique({ where: { projectId_userId: { projectId, userId } } }));
}

/** Usuário logado que pode lançar horas na tarefa; devolve também a tarefa. */
export async function requireHoras(taskId: string, tx: Tx = prisma): Promise<{ user: CurrentUser; task: { id: string; projectId: string; archived: boolean } }> {
  const user = await currentUser();
  const task = await tx.projectTask.findUniqueOrThrow({ where: { id: taskId }, select: { id: true, projectId: true, archived: true } });
  if (!canWrite(user.role) && !(await isMember(user.id, task.projectId, tx))) throw new SemPermissao("Só a equipe do projeto lança horas nele.");
  return { user, task };
}

/** Projetos em que o usuário pode lançar horas: todos para quem escreve, os da equipe para os demais. */
export function projetosDoUsuario(user: CurrentUser) {
  return canWrite(user.role) ? {} : { members: { some: { userId: user.id } } };
}

/** Tarefas em que o usuário lançou horas na semana da data (para montar ou copiar linhas da planilha). */
export async function tarefasDaSemana(userId: string, dia: Date): Promise<string[]> {
  const dias = diasDaSemana(dia);
  const rows = await prisma.timeEntry.findMany({ where: { userId, date: { gte: dias[0], lte: dias[6] } }, select: { taskId: true }, distinct: ["taskId"] });
  return rows.map((r) => r.taskId);
}

/** Horas por pessoa no período, com custo. Faturável = tarefa que não é "não faturável". */
export async function horasPorPessoa(from: Date, to: Date, projectId?: string) {
  const entries = await prisma.timeEntry.findMany({
    where: { date: { gte: from, lte: to }, ...(projectId ? { task: { projectId } } : {}) },
    include: { user: true, task: { select: { chargeType: true } } },
  });
  return resumoPorPessoa(entries.map((e) => ({ userId: e.userId, userName: e.user.name, minutes: e.minutes, faturavel: e.task.chargeType !== "NON_BILLABLE", costRate: e.user.costRate })));
}
