// Autenticação da API REST (/api/v1) por token: "Authorization: Bearer <token>".
// O token só existe no cliente; o banco guarda o sha256 (ApiToken.tokenHash).
import { prisma } from "@/lib/db";
import { hashToken } from "@/lib/tokens";
import { lerBearer } from "@/lib/webhooks";

export type Escopo = "READ" | "WRITE";

const erro = (status: 401 | 403, mensagem: string) =>
  Response.json({ erro: mensagem }, { status, headers: status === 401 ? { "WWW-Authenticate": 'Bearer realm="prumo"' } : undefined });

/** Token válido com o escopo pedido, ou a resposta pronta: 401 sem token, desconhecido ou revogado; 403 sem escopo. */
export async function autenticarApi(req: Request, escopo: Escopo) {
  const token = lerBearer(req.headers.get("authorization"));
  if (!token) return erro(401, "Informe o token: Authorization: Bearer <token>.");
  const t = await prisma.apiToken.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!t || t.revokedAt) return erro(401, "Token inválido ou revogado.");
  if (escopo === "WRITE" && t.scope !== "WRITE") return erro(403, "Este token só tem permissão de leitura.");
  await prisma.apiToken.update({ where: { id: t.id }, data: { lastUsedAt: new Date() } });
  return t;
}
