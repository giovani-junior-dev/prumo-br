// Temas de documento [V17]: cor, fonte, layout, logo, coluna de imposto, observações, rodapé e
// instruções de pagamento. Um tema é o padrão; documento sem tema usa o padrão. Os campos de modelo
// que ficavam na empresa (cor, rodapé, instruções, coluna de imposto) viram o primeiro tema padrão.
import { z } from "zod";
import { prisma, type Tx } from "@/lib/db";
import { registrar } from "@/lib/auditoria";
import { LIMITES, caber, lim } from "@/lib/limites";

export const LAYOUTS = ["CLASSICO", "MODERNO", "COMPACTO"] as const;
export const ROTULO_LAYOUT: Record<(typeof LAYOUTS)[number], string> = { CLASSICO: "Clássico", MODERNO: "Moderno", COMPACTO: "Compacto" };
export const FONTES = ["HELVETICA", "TIMES", "COURIER"] as const;
export const ROTULO_FONTE: Record<(typeof FONTES)[number], string> = { HELVETICA: "Sem serifa (Helvetica)", TIMES: "Com serifa (Times)", COURIER: "Monoespaçada (Courier)" };
/** Fonte equivalente na página pública. */
export const FONTE_CSS: Record<string, string> = { HELVETICA: "Helvetica, Arial, sans-serif", TIMES: "'Times New Roman', Times, serif", COURIER: "'Courier New', Courier, monospace" };

/** Tema padrão; se não houver nenhum, cria a partir dos campos de modelo da empresa. */
export async function garantirTemaPadrao(tx: Tx = prisma) {
  const padrao = await tx.documentTheme.findFirst({ where: { isDefault: true } });
  if (padrao) return padrao;
  const primeiro = await tx.documentTheme.findFirst({ orderBy: { createdAt: "asc" } });
  if (primeiro) return tx.documentTheme.update({ where: { id: primeiro.id }, data: { isDefault: true } });
  const c = await tx.company.findFirst();
  return tx.documentTheme.create({
    data: { name: "Padrão", isDefault: true, color: c?.invoiceColor ?? "#0f766e", footer: c?.invoiceFooter ?? "", paymentInfo: c?.paymentInfo ?? "", showTaxColumn: c?.showTaxColumn ?? true },
  });
}

/** Tema do documento: o escolhido, ou o padrão. */
export async function temaDoDocumento(themeId: string | null | undefined, tx: Tx = prisma) {
  if (themeId) {
    const t = await tx.documentTheme.findUnique({ where: { id: themeId } });
    if (t) return t;
  }
  return garantirTemaPadrao(tx);
}

export async function definirTemaPadrao(id: string) {
  await prisma.$transaction(async (tx) => {
    await tx.documentTheme.findUniqueOrThrow({ where: { id } });
    await tx.documentTheme.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
    await tx.documentTheme.update({ where: { id }, data: { isDefault: true } });
    await registrar(tx, { entity: "DocumentTheme", entityId: id, action: "UPDATE", summary: "Tema definido como padrão" });
  });
}

export async function duplicarTema(id: string) {
  const { id: _id, createdAt: _c, isDefault: _d, name, ...resto } = await prisma.documentTheme.findUniqueOrThrow({ where: { id } });
  return prisma.$transaction(async (tx) => {
    const t = await tx.documentTheme.create({ data: { ...resto, name: caber(`${name} (cópia)`, LIMITES.nomeCurto), isDefault: false } });
    await registrar(tx, { entity: "DocumentTheme", entityId: t.id, action: "CREATE", after: t, summary: `Cópia de ${name}` });
    return t;
  });
}

export const temaSchema = z.object({
  id: z.string().max(...lim("id", "Tema")).optional(),
  name: z.string().trim().min(2, "Dê um nome ao tema.").max(...lim("nomeCurto", "Nome")),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Cor inválida."),
  font: z.enum(FONTES),
  layout: z.enum(LAYOUTS),
  showLogo: z.boolean(),
  showTaxColumn: z.boolean(),
  terms: z.string().max(...lim("temaTermos", "Termos")),
  footer: z.string().max(...lim("temaRodape", "Rodapé")),
  paymentInfo: z.string().max(...lim("temaPagamento", "Dados de pagamento")),
});

/** Cria ou altera um tema. O primeiro tema criado vira o padrão. */
export async function salvarTema(input: z.input<typeof temaSchema>) {
  const { id, ...data } = temaSchema.parse(input);
  return prisma.$transaction(async (tx) => {
    if (id) {
      const before = await tx.documentTheme.findUniqueOrThrow({ where: { id } });
      const t = await tx.documentTheme.update({ where: { id }, data });
      await registrar(tx, { entity: "DocumentTheme", entityId: id, action: "UPDATE", before, after: t });
      return t;
    }
    const t = await tx.documentTheme.create({ data: { ...data, isDefault: (await tx.documentTheme.count()) === 0 } });
    await registrar(tx, { entity: "DocumentTheme", entityId: t.id, action: "CREATE", after: t });
    return t;
  });
}

/** Exclui um tema que não é o padrão; os documentos dele passam a usar o padrão. */
export async function excluirTema(id: string) {
  await prisma.$transaction(async (tx) => {
    const t = await tx.documentTheme.findUniqueOrThrow({ where: { id } });
    if (t.isDefault) throw new Error("Defina outro tema como padrão antes de excluir este.");
    await tx.document.updateMany({ where: { themeId: id }, data: { themeId: null } });
    await tx.documentTheme.delete({ where: { id } });
    await registrar(tx, { entity: "DocumentTheme", entityId: id, action: "DELETE", before: t });
  });
}
