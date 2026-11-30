import { redirect } from "next/navigation";
import { auth } from "@/auth";

export type Role = "ADMIN" | "FINANCEIRO" | "LEITURA";

export const ROLE_LABEL: Record<Role, string> = {
  ADMIN: "Administrador",
  FINANCEIRO: "Financeiro",
  LEITURA: "Somente leitura",
};

export interface CurrentUser {
  id: string;
  name: string;
  email: string;
  role: Role;
}

export class SemPermissao extends Error {}

/** Usuário da sessão do Auth.js, ou null sem login. */
async function sessionUser(): Promise<CurrentUser | null> {
  const s = await auth();
  const u = s?.user as { id?: string; name?: string; email?: string; role?: string } | undefined;
  if (!u?.id) return null;
  return { id: u.id, name: u.name ?? "", email: u.email ?? "", role: (u.role as Role) ?? "LEITURA" };
}

export async function currentUser(): Promise<CurrentUser> {
  const u = await sessionUser();
  if (!u) redirect("/login");
  return u;
}

export function canWrite(role: Role): boolean {
  return role === "ADMIN" || role === "FINANCEIRO";
}

/** Para ações que gravam dados: admin e financeiro. */
export async function requireWrite(): Promise<CurrentUser> {
  const u = await currentUser();
  if (!canWrite(u.role)) throw new SemPermissao("Seu perfil é somente leitura.");
  return u;
}

/** Para configurações e usuários: só admin. */
export async function requireAdmin(): Promise<CurrentUser> {
  const u = await currentUser();
  if (u.role !== "ADMIN") throw new SemPermissao("Só administradores podem alterar isso.");
  return u;
}

export const ALL_ROLES: Role[] = ["ADMIN", "FINANCEIRO", "LEITURA"];
export const WRITE_ROLES: Role[] = ["ADMIN", "FINANCEIRO"];

/**
 * Para rotas de API: devolve o usuário, ou a resposta de erro pronta (401 sem sessão, 403 sem papel).
 * Leitura (exportações, PDF) aceita os 3 papéis; rota que grava usa WRITE_ROLES.
 */
export async function requireApi(roles: Role[] = ALL_ROLES): Promise<CurrentUser | Response> {
  const u = await sessionUser();
  if (!u) return new Response("Não autorizado", { status: 401 });
  if (!roles.includes(u.role)) return new Response("Seu perfil não tem acesso a esta operação.", { status: 403 });
  return u;
}

export type Aviso = "somente-leitura" | "so-administrador";

function comAviso(to: string, aviso: Aviso): never {
  redirect(`${to}${to.includes("?") ? "&" : "?"}aviso=${aviso}`);
}

/** Para páginas de criar e editar: quem não grava volta para `voltarPara` com aviso. */
export async function exigirEscrita(voltarPara: string): Promise<CurrentUser> {
  const u = await currentUser();
  if (!canWrite(u.role)) comAviso(voltarPara, "somente-leitura");
  return u;
}

/** Para páginas de configuração: só administrador. */
export async function exigirAdmin(voltarPara: string): Promise<CurrentUser> {
  const u = await currentUser();
  if (u.role !== "ADMIN") comAviso(voltarPara, "so-administrador");
  return u;
}
