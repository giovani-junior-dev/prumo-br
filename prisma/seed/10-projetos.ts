// Spec 10: dados de demonstração de projetos e horas (equipe, estimativas, valor fechado,
// horas não faturáveis, custo por hora e apontamentos da semana para a planilha).
import { prisma } from "../../src/lib/db";
import { addDays, startOfWeek, today } from "../../src/lib/contabil/datas";

const R = (reais: number) => Math.round(reais * 100);

export async function seedProjetos() {
  const hoje = today();
  const seg = startOfWeek(hoje);
  const admin = await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } });
  const fin = await prisma.user.findFirstOrThrow({ where: { role: "FINANCEIRO" } });
  const leitura = await prisma.user.findFirstOrThrow({ where: { role: "LEITURA" } });
  const projeto = (name: string) => prisma.project.findFirstOrThrow({ where: { name }, include: { tasks: true } });

  // Custo por hora da equipe
  await prisma.user.update({ where: { id: admin.id }, data: { costRate: R(95) } });
  await prisma.user.update({ where: { id: fin.id }, data: { costRate: R(62) } });

  // Equipe: a pessoa de somente leitura lança horas no evento
  const rito = await projeto("Evento de lançamento de marca");
  const abreu = await projeto("Adequação fiscal 2026");
  await prisma.projectMember.createMany({
    data: [
      { projectId: rito.id, userId: fin.id },
      { projectId: rito.id, userId: leitura.id },
      { projectId: abreu.id, userId: admin.id },
      { projectId: abreu.id, userId: fin.id },
    ],
  });

  // Despesas estimadas
  await prisma.projectEstimate.createMany({
    data: [
      { projectId: rito.id, description: "Locação do espaço", amount: R(2500) },
      { projectId: rito.id, description: "Brindes e impressos", amount: R(800) },
      { projectId: abreu.id, description: "Certidões e taxas", amount: R(350) },
    ],
  });

  // Projeto de valor fechado com uma tarefa de valor fechado e uma não faturável
  const site = await projeto("Novo site institucional");
  await prisma.project.update({ where: { id: site.id }, data: { billingMode: "FIXED", fixedPrice: R(16000) } });
  await prisma.projectTask.create({ data: { projectId: site.id, name: "Configuração da hospedagem", rate: 0, chargeType: "FIXED", fixedAmount: R(1200) } });
  const interna = await prisma.projectTask.create({ data: { projectId: abreu.id, name: "Reuniões internas", rate: 0, chargeType: "NON_BILLABLE" } });

  // Apontamentos da semana passada e desta semana (planilha, horas por pessoa, relatórios)
  const design = site.tasks.find((t) => t.name === "Design de interface")!;
  const revisao = abreu.tasks.find((t) => t.name === "Revisão de processos")!;
  const pecas = rito.tasks.find((t) => t.name === "Produção de peças")!;
  const entradas: [string, string, number, number, string][] = [
    [design.id, admin.id, -7, 240, "Wireframes"],
    [design.id, admin.id, -6, 180, "Protótipo navegável"],
    [revisao.id, fin.id, -5, 120, "Fluxo de notas fiscais"],
    [interna.id, admin.id, -4, 60, "Alinhamento semanal"],
    [design.id, admin.id, 0, 150, "Ajustes do layout"],
    [revisao.id, fin.id, 0, 90, "Fechamento mensal"],
    [interna.id, admin.id, 1, 45, "Alinhamento semanal"],
    [pecas.id, leitura.id, 1, 120, "Revisão de convites"],
  ];
  for (const [taskId, userId, off, minutes, description] of entradas) {
    const date = addDays(seg, off);
    if (date.getTime() > hoje.getTime()) continue;
    await prisma.timeEntry.create({ data: { taskId, userId, date, minutes, description } });
  }

  // Uma linha de conta a pagar vinculada ao evento (realizado × estimado)
  const linha = await prisma.documentLine.findFirst({ where: { projectId: null, document: { type: "BILL", status: { in: ["AUTHORISED", "PAID"] } } }, orderBy: { lineAmount: "asc" } });
  if (linha) await prisma.documentLine.update({ where: { id: linha.id }, data: { projectId: rito.id } });
}
