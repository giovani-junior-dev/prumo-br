"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { acao, type ActionState } from "@/lib/acao";
import { LIMITES_ARQUIVO, passaDoLimiteArquivo } from "@/components/arquivos/limites";
import { parseBRL } from "@/lib/contabil/dinheiro";
import { parseDate } from "@/lib/contabil/datas";
import {
  anexarARegistro,
  arquivarDocumento,
  criarDespesaDoArquivo,
  criarDocumentoDoArquivo,
  criarPasta,
  enviarParaCaixa,
  excluirDocumentoRecebido,
  excluirPasta,
  moverParaPasta,
  renomearPasta,
  restaurarDocumento,
} from "@/lib/servicos/documentos-recebidos";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const BASE = "/contabilidade/documentos";

function ok(msg: string): ActionState {
  revalidatePath(BASE);
  return { ok: msg };
}

export const enviarDocumentos = acao("ESCRITA", async (fd) => {
  const arquivos = fd.getAll("arquivos").filter((f): f is File => f instanceof File && f.size > 0);
  if (!arquivos.length) return { error: "Escolha pelo menos um arquivo." };
  if (passaDoLimiteArquivo(arquivos, LIMITES_ARQUIVO.envioCaixa)) return { error: LIMITES_ARQUIVO.envioCaixa.mensagem };
  const lidos = await Promise.all(arquivos.map(async (f) => ({ nome: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));
  await enviarParaCaixa(lidos, s(fd, "pasta"));
  return ok(`${lidos.length} arquivo(s) enviado(s) para a caixa de documentos.`);
});

export const criarRegistroDoDocumento = acao("ESCRITA", async (fd) => {
  const tipo = s(fd, "tipo");
  if (tipo !== "BILL" && tipo !== "INVOICE") return { error: "Tipo de registro inválido." };
  const id = await criarDocumentoDoArquivo(s(fd, "id"), tipo, s(fd, "contactId"));
  revalidatePath(BASE);
  redirect(tipo === "BILL" ? `/compras/contas/${id}` : `/vendas/faturas/${id}`);
});

export const criarDespesaDoDocumento = acao("ESCRITA", async (fd) => {
  const date = parseDate(s(fd, "date"));
  if (!date) return { error: "Informe a data." };
  await criarDespesaDoArquivo(s(fd, "id"), { payee: s(fd, "payee"), description: s(fd, "description"), date, amount: parseBRL(s(fd, "amount")) ?? 0, accountId: s(fd, "accountId") });
  revalidatePath(BASE);
  redirect("/compras/despesas");
});

export const anexarDocumento = acao("ESCRITA", async (fd) => {
  const [ownerType, ownerId] = s(fd, "registro").split(":");
  if (!ownerType || !ownerId) return { error: "Escolha o registro." };
  await anexarARegistro(s(fd, "id"), ownerType, ownerId);
  return ok("Arquivo anexado ao registro.");
});

export const moverDocumento = acao("ESCRITA", async (fd) => {
  await moverParaPasta(s(fd, "id"), s(fd, "pastaId"));
  return ok("Arquivo movido.");
});

export const arquivarDocumentoRecebido = acao("ESCRITA", async (fd) => {
  await arquivarDocumento(s(fd, "id"));
  return ok("Arquivo arquivado.");
});

export const restaurarDocumentoRecebido = acao("ESCRITA", async (fd) => {
  await restaurarDocumento(s(fd, "id"));
  return ok("Arquivo devolvido à caixa de entrada.");
});

export const excluirDocumento = acao("ESCRITA", async (fd) => {
  await excluirDocumentoRecebido(s(fd, "id"));
  return ok("Arquivo excluído.");
});

export const criarPastaDocumentos = acao("ESCRITA", async (fd) => {
  await criarPasta(s(fd, "nome"));
  return ok("Pasta criada.");
});

export const renomearPastaDocumentos = acao("ESCRITA", async (fd) => {
  await renomearPasta(s(fd, "id"), s(fd, "nome"));
  return ok("Pasta renomeada.");
});

export const excluirPastaDocumentos = acao("ESCRITA", async (fd) => {
  await excluirPasta(s(fd, "id"));
  return ok("Pasta excluída; os arquivos voltaram para a caixa de entrada.");
});
