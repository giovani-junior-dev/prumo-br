"use server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { acao } from "@/lib/acao";
import { salvarConfigEnvio, salvarEndereco } from "@/lib/servicos/servidor";
import { listarCaixasMailflare } from "@/lib/mailflare-caixas";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

/** Configuração do servidor de envio (provedor, SMTP, chave de API) vinda da tela (spec configuracao-servidor). */
export const salvarServidorEnvio = acao("ADMIN", async (fd, u) => {
  await salvarConfigEnvio(
    {
      provedor: s(fd, "provedor"),
      smtpUrl: s(fd, "smtpUrl"),
      apiUrl: s(fd, "apiUrl"),
      apiChave: s(fd, "apiChave"),
      apiCaixaId: s(fd, "apiCaixaId"),
      apiCaixaEndereco: s(fd, "apiCaixaEndereco"),
    },
    { id: u.id, name: u.name },
  );
  revalidatePath("/configuracoes/email");
  revalidatePath("/configuracoes/servidor");
  return { ok: "Servidor de envio salvo." };
});

/**
 * "Buscar caixas" do Mailflare (spec mailflare-caixa): lista as caixas da conta para o select da tela.
 * Campos vazios usam os salvos. Erro (chave sem admin, tempo limite) volta como { error } para a tela.
 */
export const buscarCaixasMailflare = acao<{ caixas: { id: string; endereco: string }[] }>("ADMIN", async (fd) => {
  const linha = await prisma.configServidor.findUnique({ where: { id: "unica" } });
  const apiUrl = s(fd, "apiUrl") || linha?.apiUrl || "";
  const chave = s(fd, "apiChave") || linha?.apiChave || "";
  if (!apiUrl || !chave) throw new Error("Informe a URL e a chave da API do Mailflare antes de buscar as caixas.");
  return { caixas: await listarCaixasMailflare(apiUrl, chave) };
});

/** Confirmação do endereço do sistema usado nos links de e-mail. */
export const salvarEnderecoSistema = acao("ADMIN", async (fd, u) => {
  await salvarEndereco(s(fd, "appUrl"), { id: u.id, name: u.name });
  revalidatePath("/configuracoes/email");
  revalidatePath("/configuracoes/servidor");
  revalidatePath("/configuracoes");
  return { ok: "Endereço do sistema confirmado." };
});
