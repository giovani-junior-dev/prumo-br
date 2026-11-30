// Contexto do usuário da requisição: quem está gravando, sem passar o usuário em toda função.
// As actions entram no contexto por acao(papel, fn) (src/lib/acao.ts); fora dele (seed, rotinas
// automáticas, scripts) o usuário é o "Sistema".
import { AsyncLocalStorage } from "node:async_hooks";
import type { CurrentUser, Role } from "@/lib/permissoes";

export interface UsuarioContexto {
  userId: string | null;
  userName: string;
  role: Role | "SISTEMA";
}

const SISTEMA: UsuarioContexto = { userId: null, userName: "Sistema", role: "SISTEMA" };

const armazem = new AsyncLocalStorage<UsuarioContexto>();

/** Roda `fn` com o usuário no contexto; tudo o que `fn` aguardar enxerga o mesmo usuário. */
export function comUsuario<T>(u: Pick<CurrentUser, "id" | "name" | "role">, fn: () => T): T {
  return armazem.run({ userId: u.id, userName: u.name, role: u.role }, fn);
}

/** Usuário do contexto atual, ou "Sistema" quando não há usuário. */
export function usuarioAtual(): UsuarioContexto {
  return armazem.getStore() ?? SISTEMA;
}
