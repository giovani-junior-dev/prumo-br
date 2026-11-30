"use server";
// Actions da cobrança por boleto (spec 13, Z2): configuração, boleto novo, remessa e retorno.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { acao } from "@/lib/acao";
import { LIMITES_ARQUIVO, passaDoLimiteArquivo } from "@/components/arquivos/limites";
import { gerarNovoBoleto, gerarRemessa, importarRetorno, salvarCobranca } from "@/lib/servicos/boletos";
import { decodificarRetorno } from "@/lib/contabil/cnab240-cobranca";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

/** Configurações › Pagamentos online › Boleto (só ADMIN). */
export const salvarCobrancaAcao = acao("ADMIN", async (fd) => {
  await salvarCobranca({ ativo: fd.get("ativo") === "on", bankAccountId: s(fd, "bankAccountId"), carteira: s(fd, "carteira"), convenio: s(fd, "convenio"), variacao: s(fd, "variacao"), instrucoes: s(fd, "instrucoes") });
  revalidatePath("/", "layout");
  return { ok: "Boleto salvo." };
});

/** Fatura: boleto novo no lugar do rejeitado, baixado ou com valor antigo. */
export const gerarNovoBoletoAcao = acao("ESCRITA", async (fd, u) => {
  const b = await gerarNovoBoleto(s(fd, "id"), u.name);
  revalidatePath("/", "layout");
  return { ok: `Boleto novo: nosso número ${b.nossoNumeroImpresso}.` };
});

/** Cobrança por boleto: gera a remessa e abre a tela com o arquivo para baixar. */
export const gerarRemessaAcao = acao("ESCRITA", async (_fd, u) => {
  const r = await gerarRemessa(u.name);
  revalidatePath("/", "layout");
  redirect(`/vendas/boletos?remessa=${r.id}`);
});

/** Importar retorno de cobrança: lê o arquivo e mostra o resultado gravado. */
export const importarRetornoAcao = acao("ESCRITA", async (fd, u) => {
  const arq = fd.get("arquivo");
  if (!(arq instanceof File) || !arq.size) return { error: "Escolha o arquivo de retorno do banco." };
  // Um retorno CNAB 240 de milhares de títulos fica bem abaixo do limite.
  if (passaDoLimiteArquivo([arq], LIMITES_ARQUIVO.retornoCobranca)) return { error: LIMITES_ARQUIVO.retornoCobranca.mensagem };
  // CNAB é ASCII: sem o BOM, latin1 não quebra se o banco mandar acento (S1).
  const texto = decodificarRetorno(new Uint8Array(await arq.arrayBuffer()));
  const r = await importarRetorno(arq.name, texto, u.name);
  revalidatePath("/", "layout");
  redirect(`/vendas/boletos/importar?retorno=${r.id}`);
});
