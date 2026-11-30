// Spec configuracao-servidor: funções de boot do servidor e do modo desktop.
import type { Env } from "@/lib/endereco";

// T7: a senha de exemplo ("troque-") em produção é recusada no boot, antes do cofre.
export function senhaDeExemplo(env: Env): boolean {
  return env.NODE_ENV === "production" && !!env.DATABASE_URL && env.DATABASE_URL.includes("troque-");
}

// Modo desktop (PRUMO_DESKTOP=1): o servidor só aceita o host local, para nenhum site
// remoto alcançar a instância da máquina do usuário.
export function hostDesktopPermitido(host: string | null): boolean {
  if (!host) return false;
  const semPorta = host.replace(/:\d+$/, "");
  return semPorta === "localhost" || semPorta === "127.0.0.1" || semPorta === "[::1]";
}
