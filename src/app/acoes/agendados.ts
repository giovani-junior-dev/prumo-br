"use server";
// Envio agendado de relatórios: criar, ligar/desligar e excluir. Tudo com AuditLog.
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { acao } from "@/lib/acao";
import { registrar } from "@/lib/auditoria";
import { parseDate } from "@/lib/contabil/datas";
import { FREQUENCIAS_ENVIO } from "@/lib/relatorios/agendamento";
import { canSeeCustom, customizableReports } from "@/lib/servicos/relatorios/personalizados";
import { lim } from "@/lib/limites";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const PATH = "/relatorios/agendados";

const emails = z
  .string().max(...lim("listaEmails", "Destinatários"))
  .min(1, "Informe pelo menos um e-mail.")
  .refine((v) => v.split(/[,;]/).every((e) => z.string().max(...lim("email", "E-mail")).email().safeParse(e.trim()).success), "E-mail inválido na lista de destinatários.")
  .transform((v) =>
    v
      .split(/[,;]/)
      .map((e) => e.trim())
      .join(", "),
  );

/** `alvo` = "slug:<relatório padrão>" ou "custom:<id do personalizado>". */
export const salvarAgendamento = acao("ESCRITA", async (fd, u) => {
  const [tipo, ref] = s(fd, "alvo").split(":");
  let slug: string | null = null;
  let customReportId: string | null = null;
  if (tipo === "slug" && customizableReports().some((r) => r.slug === ref)) slug = ref;
  else if (tipo === "custom") {
    const cr = await prisma.customReport.findUnique({ where: { id: ref } });
    if (!cr || !canSeeCustom(cr, u.id)) return { error: "Relatório personalizado não encontrado." };
    customReportId = cr.id;
  } else return { error: "Escolha o relatório." };
  const data = {
    slug,
    customReportId,
    params: customReportId ? "" : s(fd, "params").replace(/^\?/, ""),
    frequency: z.enum(Object.keys(FREQUENCIAS_ENVIO) as [keyof typeof FREQUENCIAS_ENVIO]).parse(s(fd, "frequencia")),
    nextRunDate: z.date({ invalid_type_error: "Informe a data do primeiro envio." }).parse(parseDate(s(fd, "proxima")) ?? undefined),
    recipients: emails.parse(s(fd, "destinatarios")),
    format: z.enum(["PDF", "CSV"]).parse(s(fd, "formato") || "PDF"),
    createdBy: u.id,
  };
  await prisma.$transaction(async (tx) => {
    const after = await tx.reportSchedule.create({ data });
    await registrar(tx, { entity: "ReportSchedule", entityId: after.id, action: "CREATE", after, summary: `Envio agendado para ${after.recipients}` });
  });
  revalidatePath(PATH);
  return { ok: "Envio agendado." };
});

export const alternarAgendamento = acao("ESCRITA", async (fd) => {
  const id = s(fd, "id");
  const ativo = await prisma.$transaction(async (tx) => {
    const before = await tx.reportSchedule.findUniqueOrThrow({ where: { id } });
    const after = await tx.reportSchedule.update({ where: { id }, data: { active: !before.active } });
    await registrar(tx, { entity: "ReportSchedule", entityId: id, action: "STATUS", before, after });
    return after.active;
  });
  revalidatePath(PATH);
  return { ok: ativo ? "Envio ligado." : "Envio pausado." };
});

export const excluirAgendamento = acao("ESCRITA", async (fd) => {
  const id = s(fd, "id");
  await prisma.$transaction(async (tx) => {
    const before = await tx.reportSchedule.findUniqueOrThrow({ where: { id } });
    await tx.reportSchedule.delete({ where: { id } });
    await registrar(tx, { entity: "ReportSchedule", entityId: id, action: "DELETE", before, summary: "Envio agendado excluído" });
  });
  revalidatePath(PATH);
  return { ok: "Envio excluído." };
});
