import { ALL_ROLES, requireApi, WRITE_ROLES } from "@/lib/permissoes";
import { comUsuario } from "@/lib/contexto";
import { abreNoNavegador, apagarAnexo, lerAnexo } from "@/lib/anexos";
import { contentDisposition } from "@/lib/exportar";
import { PeriodoBloqueado } from "@/lib/contabil/bloqueio";
import { prisma } from "@/lib/db";

const lerDono = async (id: string) => (await prisma.attachment.findUnique({ where: { id }, select: { ownerType: true } }))?.ownerType;

type Ctx = { params: Promise<{ id: string }> };

/** Abre (imagem e PDF) ou baixa o anexo. Os 3 papéis leem. */
export async function GET(_: Request, { params }: Ctx) {
  const user = await requireApi(ALL_ROLES);
  if (user instanceof Response) return user;
  const r = await lerAnexo((await params).id);
  if (!r) return new Response("Anexo não encontrado", { status: 404 });
  const { anexo, bytes } = r;
  // B2: SVG sempre attachment (não roda no navegador); o logo em <img> continua aparecendo.
  const tipo = anexo.mime === "image/svg+xml" ? "attachment" : abreNoNavegador(anexo.mime) ? "inline" : "attachment";
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": anexo.mime,
      "Content-Length": String(bytes.byteLength),
      "Content-Disposition": contentDisposition(tipo, anexo.fileName),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      // SVG (logo) aberto direto no navegador não roda script.
      ...(anexo.mime === "image/svg+xml" ? { "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox" } : {}),
    },
  });
}

/** Exclui o anexo e o arquivo. Só quem grava. */
export async function DELETE(_: Request, { params }: Ctx) {
  const user = await requireApi(WRITE_ROLES);
  if (user instanceof Response) return user;
  const id = (await params).id;
  if (user.role !== "ADMIN" && (await lerDono(id)) === "COMPANY") return new Response("Só administradores trocam o logo da empresa.", { status: 403 });
  let ok: boolean;
  try {
    ok = await comUsuario(user, () => apagarAnexo(id));
  } catch (e) {
    if (e instanceof PeriodoBloqueado) return new Response(e.message, { status: 409 });
    throw e;
  }
  return ok ? new Response(null, { status: 204 }) : new Response("Anexo não encontrado", { status: 404 });
}
