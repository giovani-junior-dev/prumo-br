import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { ALL_ROLES, requireApi } from "@/lib/permissoes";
import { prisma } from "@/lib/db";
import { TYPE_LABEL } from "@/lib/rotulos";
import { formatDate, today } from "@/lib/contabil/datas";
import { paraWinAnsi } from "@/lib/pdf-texto";

/** PDF do plano de contas ativo, agrupado por tipo (spec 08, C18). */
export async function GET() {
  const user = await requireApi(ALL_ROLES);
  if (user instanceof Response) return user;
  const [contas, empresa] = await Promise.all([prisma.account.findMany({ where: { archived: false }, include: { taxRate: true }, orderBy: { code: "asc" } }), prisma.company.findFirst()]);
  const doc = await PDFDocument.create();
  const fonte = await doc.embedFont(StandardFonts.Helvetica);
  const negrito = await doc.embedFont(StandardFonts.HelveticaBold);
  const [L, A] = [595, 842];
  let page = doc.addPage([L, A]);
  let y = A - 50;
  const linha = (texto: string, x: number, size = 9, f = fonte, cor = rgb(0.1, 0.1, 0.1)) => page.drawText(paraWinAnsi(texto), { x, y, size, font: f, color: cor });
  const quebra = (alt: number) => {
    if (y - alt < 40) {
      page = doc.addPage([L, A]);
      y = A - 50;
    }
  };
  linha(`Plano de contas · ${empresa?.name ?? ""}`, 40, 14, negrito);
  y -= 16;
  linha(`Emitido em ${formatDate(today())} · ${contas.length} contas ativas`, 40, 9, fonte, rgb(0.4, 0.4, 0.4));
  y -= 22;
  for (const [tipo, rotulo] of Object.entries(TYPE_LABEL)) {
    const grupo = contas.filter((c) => c.type === tipo);
    if (!grupo.length) continue;
    quebra(40);
    linha(rotulo, 40, 11, negrito);
    y -= 15;
    for (const c of grupo) {
      quebra(14);
      linha(c.code, 48);
      linha(c.name.slice(0, 60), 110);
      linha((c.taxRate?.name ?? "").slice(0, 28), 420);
      y -= 13;
    }
    y -= 8;
  }
  const bytes = await doc.save();
  return new Response(Buffer.from(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": 'inline; filename="plano-de-contas.pdf"' } });
}
