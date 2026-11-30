"use server";
import { revalidatePath } from "next/cache";
import { acao } from "@/lib/acao";
import { rodarVencidas, rotinas } from "@/lib/agenda";

/** Roda uma rotina agora (respeita a trava). Só ADMIN. */
export const rodarAgora = acao("ADMIN", async (fd) => {
  const chave = String(fd.get("chave") ?? "");
  const rotina = rotinas().find((r) => r.chave === chave);
  if (!rotina) return { error: "Rotina não encontrada." };
  const [r] = await rodarVencidas(new Date(), [rotina]);
  revalidatePath("/configuracoes/rotinas");
  return r.status === "ERRO" ? { error: `${r.titulo}: ${r.mensagem}` } : { ok: `${r.titulo}: ${r.mensagem}` };
});
