"use server";
// Relatórios personalizados: salvar como modelo, editar layout, publicar, arquivar e excluir. Tudo com AuditLog.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma, type Tx } from "@/lib/db";
import { acao } from "@/lib/acao";
import { registrar } from "@/lib/auditoria";
import { SemPermissao } from "@/lib/permissoes";
import { parseLayout } from "@/lib/relatorios/layout";
import { canSeeCustom, customizableReports } from "@/lib/servicos/relatorios/personalizados";
import { lim } from "@/lib/limites";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const PATH = "/relatorios/personalizados";

/** Filtros guardados como query string, sem o formato de exportação. */
function cleanParams(raw: string): string {
  const q = new URLSearchParams(raw.replace(/^\?/, ""));
  q.delete("formato");
  return q.toString();
}

/** Salva um relatório padrão (com os filtros atuais) como modelo e abre o editor. */
export const criarPersonalizado = acao("ESCRITA", async (fd, u) => {
  const slug = s(fd, "slug");
  const meta = customizableReports().find((r) => r.slug === slug);
  if (!meta) return { error: "Este relatório não pode ser personalizado." };
  const cr = await prisma.$transaction(async (tx) => {
    const after = await tx.customReport.create({ data: { baseSlug: slug, name: s(fd, "nome") || meta.title, params: cleanParams(s(fd, "params")), createdBy: u.id } });
    await registrar(tx, { entity: "CustomReport", entityId: after.id, action: "CREATE", after, summary: `Relatório personalizado ${after.name}` });
    return after;
  });
  revalidatePath(PATH);
  redirect(`${PATH}/${cr.id}`);
});

async function editable(tx: Tx, id: string, userId: string) {
  const cr = await tx.customReport.findUniqueOrThrow({ where: { id } });
  if (!canSeeCustom(cr, userId)) throw new SemPermissao("Este rascunho é de outro usuário.");
  return cr;
}

export const salvarPersonalizado = acao("ESCRITA", async (fd, u) => {
  const name = z.string().max(...lim("nome", "Nome")).min(2, "Informe o nome do relatório.").parse(s(fd, "nome"));
  const layout = JSON.stringify(parseLayout(s(fd, "layout")));
  const id = await prisma.$transaction(async (tx) => {
    const before = await editable(tx, s(fd, "id"), u.id);
    const after = await tx.customReport.update({ where: { id: before.id }, data: { name, params: cleanParams(s(fd, "params")), layout } });
    await registrar(tx, { entity: "CustomReport", entityId: before.id, action: "UPDATE", before, after });
    return before.id;
  });
  revalidatePath(PATH);
  revalidatePath(`${PATH}/${id}`);
  return { ok: "Relatório salvo." };
});

const STATUS_MSG: Record<string, string> = { DRAFT: "Voltou para rascunho.", PUBLISHED: "Relatório publicado.", ARCHIVED: "Relatório arquivado." };

export const statusPersonalizado = acao("ESCRITA", async (fd, u) => {
  const status = z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).parse(s(fd, "status"));
  const id = await prisma.$transaction(async (tx) => {
    const before = await editable(tx, s(fd, "id"), u.id);
    const after = await tx.customReport.update({ where: { id: before.id }, data: { status } });
    await registrar(tx, { entity: "CustomReport", entityId: before.id, action: "STATUS", before, after });
    return before.id;
  });
  revalidatePath(PATH);
  revalidatePath(`${PATH}/${id}`);
  return { ok: STATUS_MSG[status] };
});

export const excluirPersonalizado = acao("ESCRITA", async (fd, u) => {
  await prisma.$transaction(async (tx) => {
    const before = await editable(tx, s(fd, "id"), u.id);
    await tx.customReport.delete({ where: { id: before.id } });
    await registrar(tx, { entity: "CustomReport", entityId: before.id, action: "DELETE", before, summary: `Relatório personalizado ${before.name} excluído` });
  });
  revalidatePath(PATH);
  redirect(PATH);
});
