// Envio agendado de relatórios [X22]: a rotina `relatorios:agendados` gera o arquivo (PDF ou CSV),
// guarda como anexo, enfileira o e-mail com o modelo REPORT e avança a próxima data.
// Idempotente: depois de rodar, a próxima data fica no futuro e uma nova rodada no mesmo dia não reenvia.
import type { Rotina } from "@/lib/agenda";
import { prisma } from "@/lib/db";
import { salvarAnexo } from "@/lib/anexos";
import { enfileirar, montarEmail } from "@/lib/email";
import { reportToCsv, reportToPdf } from "@/lib/exportar";
import { proximaExecucao } from "@/lib/relatorios/agendamento";
import { buildReport, type Report } from "@/lib/servicos/relatorios";
import { buildCustomReport, paramsOf } from "./personalizados";
import { lerLogo } from "@/lib/logo";

type Agendamento = Awaited<ReturnType<typeof prisma.reportSchedule.findFirstOrThrow>>;

async function relatorioDo(a: Agendamento): Promise<{ report: Report; href: string }> {
  if (a.customReportId) return { report: await buildCustomReport(a.customReportId), href: `/relatorios/personalizados/${a.customReportId}` };
  const report = a.slug ? await buildReport(a.slug, paramsOf(a.params)) : null;
  if (!report) throw new Error(`Relatório "${a.slug}" não existe.`);
  return { report, href: `/relatorios/${a.slug}${a.params ? `?${a.params}` : ""}` };
}

async function enviarUm(a: Agendamento, agora: Date) {
  const { report, href } = await relatorioDo(a);
  const company = await prisma.company.findFirst();
  const dia = agora.toISOString().slice(0, 10);
  const pdf = a.format !== "CSV";
  const bytes = pdf ? await reportToPdf(report, company?.legalName ?? "", report.logo ? await lerLogo() : null) : new TextEncoder().encode(reportToCsv(report));
  const anexo = await salvarAnexo({ ownerType: "ReportSchedule", ownerId: a.id, fileName: `${a.slug ?? "personalizado"}-${dia}.${pdf ? "pdf" : "csv"}`, bytes });
  const email = await montarEmail("REPORT", { contato: "equipe", link: href, numero: report.title });
  await prisma.$transaction(async (tx) => {
    await enfileirar({ to: a.recipients, subject: `${email.subject} · ${report.title}`, html: email.html, text: email.text, attachments: [anexo.id], relatedType: "ReportSchedule", relatedId: a.id }, tx);
    await tx.reportSchedule.update({ where: { id: a.id }, data: { lastRunAt: agora, nextRunDate: proximaExecucao(a.nextRunDate, a.frequency, agora) } });
  });
}

/** Envia os agendamentos vencidos. Um erro não impede os outros; a mensagem lista as falhas. */
export async function gerarAgendados(agora: Date): Promise<string> {
  const vencidos = await prisma.reportSchedule.findMany({ where: { active: true, nextRunDate: { lte: agora } }, orderBy: { nextRunDate: "asc" } });
  let ok = 0;
  const falhas: string[] = [];
  for (const a of vencidos) {
    try {
      await enviarUm(a, agora);
      ok++;
    } catch (e) {
      falhas.push(`${a.slug ?? a.customReportId}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const msg = `${ok} ${ok === 1 ? "relatório enfileirado" : "relatórios enfileirados"}.`;
  if (falhas.length) throw new Error(`${msg} Falhas: ${falhas.join("; ")}`);
  return msg;
}

export const rotinaRelatoriosAgendados: Rotina = {
  chave: "relatorios:agendados",
  titulo: "Enviar relatórios agendados",
  rodar: gerarAgendados,
};
