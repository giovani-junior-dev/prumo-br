// Sessão conferida no banco a cada uso (spec 14, R3). O JWT de 12 h só diz quem entrou e com qual
// versão da sessão; papel, nome e e-mail vêm do banco. Usuário apagado ou desativado, ou com
// sessionVersion diferente (trocou a senha, mudou de papel), perde a sessão na hora.
import { prisma } from "@/lib/db";

const NOVA_TENTATIVA_MS = 100;

const lerUsuario = (id: string) =>
  prisma.user.findUnique({ where: { id }, select: { active: true, role: true, name: true, email: true, sessionVersion: true } });

/**
 * O token com os dados atuais do usuário, ou null quando a sessão não vale mais. Erro do banco (ex.:
 * SQLITE_BUSY) ganha uma nova tentativa curta; se continuar, a sessão é recusada (falha fechado, F5).
 */
export async function conferirSessao<T extends Record<string, unknown>>(token: T): Promise<(T & { role: string; name: string; email: string }) | null> {
  if (typeof token.uid !== "string") return null;
  let u: Awaited<ReturnType<typeof lerUsuario>>;
  try {
    u = await lerUsuario(token.uid).catch(async () => {
      await new Promise((r) => setTimeout(r, NOVA_TENTATIVA_MS));
      return lerUsuario(token.uid as string);
    });
  } catch (e) {
    console.error("Sessão recusada: o banco não respondeu à conferência.", e);
    return null;
  }
  if (!u?.active || u.sessionVersion !== token.sv) return null;
  return { ...token, role: u.role, name: u.name, email: u.email };
}
