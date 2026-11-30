// setupFiles dos testes de integração: troca a sessão do Auth.js por uma sessão controlada
// pelo teste e neutraliza o cache do Next (revalidatePath só existe dentro do servidor).
// Mockar "@/auth" (e não "@/lib/permissoes") faz currentUser, requireWrite, requireAdmin e
// requireApi rodarem de verdade, com o papel escolhido pelo teste.
import { vi } from "vitest";
import type { Role } from "@/lib/permissoes";

type Sessao = { user: { id: string; name: string; email: string; role: Role } } | null;

const estado = vi.hoisted(() => ({ sessao: null as Sessao }));

vi.mock("@/auth", () => ({
  auth: async () => estado.sessao,
  signIn: async () => undefined,
  signOut: async () => undefined,
  handlers: {},
}));

vi.mock("next/cache", () => ({
  revalidatePath: () => undefined,
  revalidateTag: () => undefined,
}));

/** Entra como o usuário do seed com esse papel; `null` simula visitante sem sessão. */
export async function comoUsuario(role: Role | null) {
  if (!role) {
    estado.sessao = null;
    return null;
  }
  const { prisma } = await import("@/lib/db");
  const u = await prisma.user.findFirstOrThrow({ where: { role } });
  estado.sessao = { user: { id: u.id, name: u.name, email: u.email, role } };
  return estado.sessao.user;
}

/** Monta FormData a partir de um objeto simples. */
export function form(campos: Record<string, string | number | boolean | null | undefined>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(campos)) if (v !== undefined && v !== null) fd.set(k, String(v));
  return fd;
}

/** Executa uma action que termina em redirect() e devolve o destino. */
export async function destinoDoRedirect(p: Promise<unknown>): Promise<string> {
  try {
    const r = await p;
    throw new Error(`Esperava redirect, recebeu ${JSON.stringify(r)}`);
  } catch (e) {
    const digest = (e as { digest?: string }).digest;
    if (!digest?.startsWith("NEXT_REDIRECT")) throw e;
    return digest.split(";")[2];
  }
}
