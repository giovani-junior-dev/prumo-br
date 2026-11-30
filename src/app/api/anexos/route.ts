import { requireApi, WRITE_ROLES } from "@/lib/permissoes";
import { comUsuario } from "@/lib/contexto";
import { AnexoInvalido, LIMITE_ANEXO, TIPOS_DE_DONO, salvarAnexo } from "@/lib/anexos";
import { conferirLimites, lerBytesComTeto } from "@/lib/limites";

/** Anexo de até 10 MB mais a folga do multipart (fronteiras e os outros campos). */
const TETO_ENVIO_ANEXO = LIMITE_ANEXO + 64 * 1024;
const MSG_ANEXO_GRANDE = "Arquivo maior que 10 MB.";

/** Envia um anexo (multipart: ownerType, ownerId, arquivo). Só quem grava. */
export async function POST(req: Request) {
  const user = await requireApi(WRITE_ROLES);
  if (user instanceof Response) return user;
  // Spec 14 (S1): recusa pelo Content-Length antes de ler; sem o cabeçalho, lê só até o teto
  const bytes = await lerBytesComTeto(req, TETO_ENVIO_ANEXO);
  if (!bytes) return new Response(MSG_ANEXO_GRANDE, { status: 413 });
  const fd = await new Response(bytes, { headers: { "content-type": req.headers.get("content-type") ?? "" } }).formData();
  try {
    conferirLimites(fd); // spec 14 (R39): ownerType, ownerId e pasta; o arquivo tem teto próprio
  } catch (e) {
    return new Response((e as Error).message, { status: 400 });
  }
  const arquivo = fd.get("arquivo");
  const ownerType = String(fd.get("ownerType") ?? "").trim();
  if (!(arquivo instanceof File) || arquivo.size === 0) return new Response("Escolha um arquivo.", { status: 400 });
  if (!ownerType) return new Response("Informe a que registro o anexo pertence.", { status: 400 });
  if (!(TIPOS_DE_DONO as readonly string[]).includes(ownerType)) return new Response("Tipo de anexo inválido.", { status: 400 });
  if (ownerType === "COMPANY" && user.role !== "ADMIN") return new Response("Só administradores trocam o logo da empresa.", { status: 403 });
  try {
    const bytes = new Uint8Array(await arquivo.arrayBuffer());
    const a = await comUsuario(user, () =>
      salvarAnexo({ ownerType, ownerId: String(fd.get("ownerId") ?? "") || null, fileName: arquivo.name, bytes, folder: String(fd.get("folder") ?? "") }),
    );
    return Response.json(a, { status: 201 });
  } catch (e) {
    if (e instanceof AnexoInvalido) return new Response(e.message, { status: e.status });
    throw e;
  }
}
