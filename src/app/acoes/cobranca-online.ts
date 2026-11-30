"use server";
// Ações da cobrança online pelo Asaas (cobranca-asaas): configuração, webhook e cobrança na fatura.
import { revalidatePath } from "next/cache";
import { acao } from "@/lib/acao";
import {
  cancelarCobranca,
  gerarCobranca,
  gerarTokenWebhook,
  salvarConfigCobranca,
  testarConexao,
} from "@/lib/cobranca-online/servico";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

/** Salva a configuração do provedor Asaas (só ADMIN). */
export const salvarAsaas = acao("ADMIN", async (fd, u) => {
  await salvarConfigCobranca(
    {
      ativo: fd.get("ativo") === "on",
      ambiente: s(fd, "ambiente"),
      chave: s(fd, "chave"),
      automatico: fd.get("automatico") === "on",
      bankAccountId: s(fd, "bankAccountId"),
      tarifaAccountId: s(fd, "tarifaAccountId"),
    },
    { id: u.id, name: u.name },
  );
  revalidatePath("/configuracoes/pagamentos-online");
  revalidatePath("/", "layout");
  return { ok: "Configuração do Asaas salva." };
});

/** Testa a conexão com a API do Asaas usando a configuração salva (só ADMIN). */
export const testarAsaas = acao("ADMIN", async () => {
  const r = await testarConexao();
  if (!r.ok) return { error: r.erro };
  return { ok: `Conexão com o Asaas ok: ${r.conta}.` };
});

/** Gera um novo token de webhook e devolve o valor em claro uma única vez (só ADMIN). */
export const novoTokenWebhook = acao<{ ok: string; token: string; link: string }>("ADMIN", async (_fd, u) => {
  const token = await gerarTokenWebhook({ id: u.id, name: u.name });
  revalidatePath("/configuracoes/pagamentos-online");
  return { ok: "Token gerado. Copie agora: ele não aparece de novo.", token, link: token };
});

/** Gera cobrança no Asaas para uma fatura aprovada (papel de escrita). */
export const gerarCobrancaAsaas = acao("ESCRITA", async (fd, u) => {
  const id = s(fd, "id");
  const r = await gerarCobranca(id, u.name);
  if (!r.ok) return { error: r.erro };
  revalidatePath(`/vendas/faturas/${id}`);
  revalidatePath("/", "layout");
  return { ok: "Cobrança gerada no Asaas." };
});

/** Cancela a cobrança vigente no Asaas de uma fatura (papel de escrita). */
export const cancelarCobrancaAsaas = acao("ESCRITA", async (fd, u) => {
  const id = s(fd, "id");
  const r = await cancelarCobranca(id, u.name);
  if (!r.ok) return { error: r.erro };
  revalidatePath(`/vendas/faturas/${id}`);
  revalidatePath("/", "layout");
  return { ok: "Cobrança cancelada no Asaas." };
});
