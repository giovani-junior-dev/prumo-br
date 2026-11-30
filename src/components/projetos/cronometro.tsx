import { prisma } from "@/lib/db";
import type { CurrentUser } from "@/lib/permissoes";
import { projetosDoUsuario } from "@/lib/servicos/horas";
import { CronometroCliente } from "./cronometro-cliente";

/** Cronômetro no topo: carrega o que está rodando e as tarefas em que o usuário lança horas. */
export async function Cronometro({ user }: { user: CurrentUser }) {
  const [timer, tasks] = await Promise.all([
    prisma.timer.findUnique({ where: { userId: user.id }, include: { task: { include: { project: true } } } }),
    prisma.projectTask.findMany({
      where: { archived: false, project: { status: { not: "CLOSED" }, ...projetosDoUsuario(user) } },
      include: { project: true },
      orderBy: [{ project: { name: "asc" } }, { name: "asc" }],
    }),
  ]);
  if (!timer && tasks.length === 0) return null;
  return (
    <CronometroCliente
      rodando={timer ? { startedAt: timer.startedAt.toISOString(), label: `${timer.task.project.name} · ${timer.task.name}` } : null}
      tarefas={tasks.map((t) => ({ id: t.id, label: `${t.project.name} · ${t.name}` }))}
    />
  );
}
