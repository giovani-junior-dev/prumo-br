"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { acao } from "@/lib/acao";
import { parseBRL } from "@/lib/contabil/dinheiro";
import { parseDate, today } from "@/lib/contabil/datas";
import { invoiceProject, deleteProject, duplicateProject, linkBillLines, markProjectBilled } from "@/lib/servicos/projetos";
import { CHARGE_TYPES, parseHoras, podeMudarStatus, type EscolhaFatura } from "@/lib/contabil/projetos";
import { requireHoras } from "@/lib/servicos/horas";
import { convidar } from "@/lib/servicos/usuarios";
import { enderecoDoSistema, estadoEndereco } from "@/lib/servicos/servidor";
import { envioAtivo } from "@/lib/email";
import { lim } from "@/lib/limites";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const lista = (fd: FormData, k: string) => fd.getAll(k).map(String).filter(Boolean);

export const salvarProjeto = acao("ESCRITA", async (fd) => {
  let id = s(fd, "id");
  const data = {
    name: z.string().max(...lim("nome", "Nome")).min(2, "Informe o nome do projeto.").parse(s(fd, "name")),
    contactId: z.string().max(...lim("id", "Cliente")).min(1, "Escolha o cliente.").parse(s(fd, "contactId")),
    estimate: parseBRL(s(fd, "estimate")) ?? 0,
    deadline: parseDate(s(fd, "deadline")),
    billingMode: z.enum(["HOURLY", "FIXED"]).parse(s(fd, "billingMode") || "HOURLY"),
    fixedPrice: parseBRL(s(fd, "fixedPrice")) ?? 0,
  };
  if (data.billingMode === "FIXED" && data.fixedPrice <= 0) return { error: "Informe o valor fechado do projeto." };
  // Na edição o status não muda por aqui: segue o caminho de statusProjeto.
  if (id) await prisma.project.update({ where: { id }, data });
  else {
    const members = [...new Set(lista(fd, "members"))];
    const status = z.enum(["DRAFT", "IN_PROGRESS"]).parse(s(fd, "status") || "IN_PROGRESS");
    id = (await prisma.project.create({ data: { ...data, status, members: { create: members.map((userId) => ({ userId })) } } })).id;
  }
  revalidatePath("/projetos");
  redirect(`/projetos/${id}`);
});

export const statusProjeto = acao("ESCRITA", async (fd) => {
  const status = z.enum(["DRAFT", "IN_PROGRESS", "CLOSED"]).parse(s(fd, "status"));
  const p = await prisma.project.findUniqueOrThrow({ where: { id: s(fd, "id") } });
  if (!podeMudarStatus(p.status, status)) return { error: "Essa mudança de status não é permitida. O projeto vai de rascunho a em andamento e a encerrado, um passo por vez." };
  await prisma.project.update({ where: { id: p.id }, data: { status } });
  revalidatePath("/projetos", "layout");
  return { ok: "Status atualizado." };
});

/** Copia o projeto com tarefas, estimativas e equipe, sem horas, despesas ou faturas. */
export const duplicarProjeto = acao("ESCRITA", async (fd) => {
  const id = await duplicateProject(s(fd, "id"));
  revalidatePath("/projetos");
  redirect(`/projetos/${id}`);
});

/** Exclui só projeto sem horas, despesas e documentos; os outros devem ser encerrados. */
export const excluirProjeto = acao("ESCRITA", async (fd) => {
  await deleteProject(s(fd, "id"));
  revalidatePath("/projetos");
  redirect("/projetos");
});

/** Põe um usuário existente na equipe; usuário novo entra pelo convite (spec 03). */
export const adicionarMembro = acao("ESCRITA", async (fd) => {
  const projectId = s(fd, "projectId");
  const userId = z.string().max(...lim("id", "Usuário")).min(1, "Escolha o usuário.").parse(s(fd, "userId"));
  await prisma.projectMember.upsert({ where: { projectId_userId: { projectId, userId } }, create: { projectId, userId }, update: {} });
  revalidatePath(`/projetos/${projectId}`);
  return { ok: "Usuário adicionado à equipe." };
});

/** Convida usuário novo (convite da spec 03) já para a equipe do projeto. Só ADMIN. */
export const convidarParaEquipe = acao("ADMIN", async (fd) => {
  const projectId = z.string().max(...lim("id", "Projeto")).min(1, "Projeto não informado.").parse(s(fd, "projectId"));
  const [link, ligado, endereco] = await Promise.all([
    convidar({ name: s(fd, "name"), email: s(fd, "email"), role: s(fd, "role") }, await enderecoDoSistema(), projectId),
    envioAtivo(),
    estadoEndereco(),
  ]);
  revalidatePath(`/projetos/${projectId}`);
  let ok = ligado
    ? "Convite na caixa de saída: sai por e-mail em instantes. Ao criar a senha, a pessoa entra na equipe. O link vale 7 dias."
    : "Convite criado. O envio de e-mail está desligado: copie o link e mande para a pessoa. Ao criar a senha, ela entra na equipe.";
  if (endereco.aviso) ok += " O endereço do sistema não foi confirmado: o link pode não abrir de fora desta máquina. Confirme em Configurações › Servidor.";
  return { ok, link };
});

export const removerMembro = acao("ESCRITA", async (fd) => {
  const projectId = s(fd, "projectId");
  await prisma.projectMember.deleteMany({ where: { projectId, userId: s(fd, "userId") } });
  revalidatePath(`/projetos/${projectId}`);
  return { ok: "Usuário removido da equipe." };
});

/** Despesa estimada do projeto (descrição e valor). */
export const adicionarEstimativa = acao("ESCRITA", async (fd) => {
  const amount = parseBRL(s(fd, "amount"));
  if (amount === null || amount <= 0) return { error: "Informe o valor estimado." };
  const description = z.string().max(...lim("descricao", "Descrição")).min(2, "Descreva a despesa estimada.").parse(s(fd, "description"));
  const e = await prisma.projectEstimate.create({ data: { projectId: s(fd, "projectId"), description, amount } });
  revalidatePath(`/projetos/${e.projectId}`);
  return { ok: "Despesa estimada incluída." };
});

export const excluirEstimativa = acao("ESCRITA", async (fd) => {
  const e = await prisma.projectEstimate.delete({ where: { id: s(fd, "id") } });
  revalidatePath(`/projetos/${e.projectId}`);
  return { ok: "Despesa estimada excluída." };
});

/** Vincula ao projeto as linhas de contas a pagar escolhidas na busca. */
export const vincularContas = acao("ESCRITA", async (fd) => {
  const projectId = s(fd, "projectId");
  const n = await linkBillLines(projectId, lista(fd, "lineId"));
  revalidatePath(`/projetos/${projectId}`, "layout");
  return { ok: n === 1 ? "1 linha vinculada ao projeto." : `${n} linhas vinculadas ao projeto.` };
});

/** Cria a tarefa ou, com `id`, edita nome, cobrança, valores e estimativa. */
export const salvarTarefa = acao("ESCRITA", async (fd) => {
  const chargeType = z.enum(CHARGE_TYPES).parse(s(fd, "chargeType") || "HOURLY");
  const rate = parseBRL(s(fd, "rate")) ?? (chargeType === "HOURLY" ? null : 0);
  if (rate === null || rate < 0) return { error: "Informe o valor por hora." };
  const fixedAmount = chargeType === "FIXED" ? parseBRL(s(fd, "fixedAmount")) : 0;
  if (fixedAmount === null || fixedAmount < 0 || (chargeType === "FIXED" && fixedAmount === 0)) return { error: "Informe o valor fechado da tarefa." };
  const data = {
    name: z.string().max(...lim("nome", "Nome")).min(2, "Informe o nome da tarefa.").parse(s(fd, "name")),
    rate,
    estimatedMinutes: Math.round((Number(s(fd, "hours").replace(",", ".")) || 0) * 60),
    chargeType,
    fixedAmount,
  };
  const id = s(fd, "id");
  const task = id ? await prisma.projectTask.update({ where: { id }, data }) : await prisma.projectTask.create({ data: { ...data, projectId: s(fd, "projectId") } });
  revalidatePath(`/projetos/${task.projectId}`);
  return { ok: id ? "Tarefa atualizada." : "Tarefa criada." };
});

/** Exclui tarefa sem horas lançadas. Com horas, a tarefa só pode ser arquivada. */
export const excluirTarefaProjeto = acao("ESCRITA", async (fd) => {
  const t = await prisma.projectTask.findUniqueOrThrow({ where: { id: s(fd, "id") }, include: { _count: { select: { entries: true } } } });
  if (t._count.entries > 0) return { error: "A tarefa tem horas lançadas e não pode ser excluída. Arquive-a." };
  await prisma.projectTask.delete({ where: { id: t.id } });
  revalidatePath(`/projetos/${t.projectId}`);
  return { ok: "Tarefa excluída." };
});

/** Arquiva ou restaura: tarefa arquivada some do lançamento de horas, mas as horas ficam. */
export const arquivarTarefaProjeto = acao("ESCRITA", async (fd) => {
  const t = await prisma.projectTask.findUniqueOrThrow({ where: { id: s(fd, "id") } });
  await prisma.projectTask.update({ where: { id: t.id }, data: { archived: !t.archived } });
  revalidatePath(`/projetos/${t.projectId}`);
  return { ok: t.archived ? "Tarefa restaurada." : "Tarefa arquivada." };
});

/** Apontamento de horas: aceita "1:30", "1,5" ou "90m". Membro da equipe lança mesmo sem papel de escrita. */
export const lancarHoras = acao("TODOS", async (fd) => {
  const minutes = parseHoras(s(fd, "duration"));
  if (!minutes || minutes <= 0) return { error: "Informe a duração (ex.: 1:30 ou 1,5)." };
  const date = parseDate(s(fd, "date")) ?? today();
  const { user: u, task } = await requireHoras(z.string().max(...lim("id", "Tarefa")).min(1, "Escolha a tarefa.").parse(s(fd, "taskId")));
  if (task.archived) return { error: "A tarefa está arquivada. Restaure-a para lançar horas." };
  await prisma.timeEntry.create({ data: { taskId: task.id, userId: u.id, date, minutes, description: s(fd, "description") } });
  revalidatePath("/projetos", "layout");
  return { ok: "Horas lançadas." };
});

/** Marca como faturado o que foi cobrado fora do sistema, sem gerar fatura. */
export const marcarFaturado = acao("ESCRITA", async (fd) => {
  const projectId = s(fd, "projectId");
  const n = await markProjectBilled(projectId, { apontamentos: lista(fd, "apontamento"), tarefas: lista(fd, "tarefaFixa"), despesas: lista(fd, "despesa") });
  revalidatePath(`/projetos/${projectId}`, "layout");
  return { ok: n === 1 ? "1 item marcado como faturado." : `${n} itens marcados como faturados.` };
});

/** Escolha do assistente de faturamento; sem `horas`, vale o padrão (por tarefa, despesas separadas). */
function escolhaDoForm(fd: FormData): EscolhaFatura | undefined {
  if (!s(fd, "horas")) return undefined;
  const fixoTipo = s(fd, "fixoTipo");
  const fixoValor = s(fd, "fixoValor");
  return {
    horas: z.enum(["TAREFA", "DETALHADO", "AGRUPADO", "NENHUM"]).parse(s(fd, "horas")),
    despesas: z.enum(["SEPARADAS", "AGRUPADAS", "NENHUMA"]).parse(s(fd, "despesas") || "NENHUMA"),
    // "selecao" diz que as listas vieram do assistente: lista vazia é "nenhuma", não "todas".
    tarefas: s(fd, "selecao") === "1" || fd.has("tarefa") ? lista(fd, "tarefa") : undefined,
    despesasIds: s(fd, "selecao") === "1" || fd.has("despesa") ? lista(fd, "despesa") : undefined,
    ate: parseDate(s(fd, "ate")) ?? undefined,
    fixo:
      fixoTipo === "PERCENTUAL"
        ? { tipo: "PERCENTUAL", valor: Number(fixoValor.replace(",", ".")) || 0 }
        : fixoTipo === "VALOR"
          ? { tipo: "VALOR", valor: parseBRL(fixoValor) ?? 0 }
          : undefined,
  };
}

/** Gera fatura em rascunho com o que foi escolhido no assistente (ou o padrão: horas por tarefa e despesas). */
export const faturarProjeto = acao("ESCRITA", async (fd, u) => {
  const id = await invoiceProject(s(fd, "id"), u.name, escolhaDoForm(fd));
  revalidatePath("/", "layout");
  redirect(`/vendas/faturas/${id}`);
});
