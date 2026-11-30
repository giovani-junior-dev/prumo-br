import { ZodError } from "zod";
import { requireAdmin, requireWrite, currentUser, type CurrentUser } from "@/lib/permissoes";
import { comUsuario } from "@/lib/contexto";
import { conferirLimites } from "@/lib/limites";

/** `link`: endereço gerado pela ação para o usuário copiar (convite sem SMTP, token de API). */
export type ActionState = { error?: string; ok?: string; link?: string; avisos?: string[] } | undefined; // spec 07: avisos que pedem "Salvar mesmo assim"

/** Converte exceções em mensagem para o formulário; deixa redirect() passar. */
export function friendlyError(e: unknown): ActionState {
  if (e && typeof e === "object" && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_")) throw e;
  if (e instanceof ZodError) return { error: e.issues.map((i) => i.message).join(" · ") };
  if (e instanceof Error) return { error: e.message };
  return { error: "Não foi possível concluir a operação." };
}

/** Quem pode rodar a ação: qualquer usuário logado, quem grava (ADMIN e FINANCEIRO) ou só ADMIN. */
export type Papel = "TODOS" | "ESCRITA" | "ADMIN";

const exigir: Record<Papel, () => Promise<CurrentUser>> = { TODOS: currentUser, ESCRITA: requireWrite, ADMIN: requireAdmin };

/**
 * Server action com papel conferido, usuário no contexto (auditoria e datas de bloqueio) e erro amigável.
 * `fn` pode chamar redirect(): o redirect passa direto pelo tratamento de erro.
 * Com `acao<R>(…)` explícito, o sucesso tem outro formato (ex.: a prévia do importador, spec 14 R33); o erro
 * continua ActionState. Sem `<R>` (NoInfer), o tipo é o de sempre.
 */
export function acao<R extends object = NonNullable<ActionState>>(papel: Papel, fn: (fd: FormData, u: CurrentUser, prev: ActionState) => Promise<NoInfer<R> | void>) {
  return async (prev: ActionState, fd: FormData): Promise<R | ActionState> => {
    try {
      const u = await exigir[papel]();
      conferirLimites(fd); // spec 14 (R39): texto acima do limite do campo é recusado antes de qualquer gravação
      return (await comUsuario(u, () => fn(fd, u, prev))) ?? undefined;
    } catch (e) {
      return friendlyError(e);
    }
  };
}
