import { requireApi } from "@/lib/permissoes";
import { prisma } from "@/lib/db";
import { comUsuario } from "@/lib/contexto";
import { registrar } from "@/lib/auditoria";
import { formatDate, parseDate } from "@/lib/contabil/datas";
import { gerarZipContabil } from "@/lib/exportacao-contabil";
import { contentDisposition } from "@/lib/exportar";

/** ZIP com os CSVs contábeis do período (?de=aaaa-mm-dd&ate=aaaa-mm-dd). Só ADMIN; fica na auditoria. */
export async function GET(req: Request) {
  const user = await requireApi(["ADMIN"]);
  if (user instanceof Response) return user;
  const url = new URL(req.url);
  const de = parseDate(url.searchParams.get("de"));
  const ate = parseDate(url.searchParams.get("ate"));
  if (!de || !ate || de > ate) return new Response("Informe o período: data inicial até data final.", { status: 400 });
  const bytes = await gerarZipContabil(de, ate);
  await comUsuario(user, () =>
    prisma.$transaction((tx) =>
      registrar(tx, { entity: "Exportacao", entityId: "contabil", action: "CREATE", summary: `Exportação contábil de ${formatDate(de)} a ${formatDate(ate)}` }),
    ),
  );
  const nome = `contabil-${de.toISOString().slice(0, 10)}-a-${ate.toISOString().slice(0, 10)}.zip`;
  return new Response(new Uint8Array(bytes), {
    headers: { "Content-Type": "application/zip", "Content-Disposition": contentDisposition("attachment", nome), "Cache-Control": "private, no-store" },
  });
}
