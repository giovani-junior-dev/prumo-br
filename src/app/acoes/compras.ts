"use server";
// Actions da spec 07 (compras): importação de contas a pagar, pedidos, data planejada, últimos itens
// do fornecedor, NF-e, pagamento em lote, comprovante e regras de aprovação.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { acao } from "@/lib/acao";
import { LIMITES_ARQUIVO, passaDoLimiteArquivo } from "@/components/arquivos/limites";
import { requireWrite } from "@/lib/permissoes";
import { confirmarImportacao, previaImportacao, type Previa } from "@/lib/importar/servidor";
import { configImportacaoFaturas } from "@/lib/vendas/importar";
import { parseDate } from "@/lib/contabil/datas";
import { enviarParaCaixa } from "@/lib/servicos/documentos-recebidos";
import {
  anularLote,
  criarContaDaNFe,
  criarLote,
  definirDataPlanejada,
  duplicarPedido,
  enviarComprovante,
  enviarComprovantesDoLote,
  importarRetornoLote,
  marcarLoteEnviado,
  reabrirLote,
  resumoDoRetorno,
  marcarPedidoFaturado,
  ultimosItensDoFornecedor,
} from "@/lib/servicos/compras";
import { excluirRegraAprovacao, salvarRegraAprovacao } from "@/lib/servicos/aprovacao";
import { adicionarAFatura } from "@/lib/servicos/faturaveis";
import { parseBRL } from "@/lib/contabil/dinheiro";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

/** Importar contas a pagar [CP04], passo 2: prévia sem gravar (contato novo vira fornecedor). */
export const previaContas = acao<{ previa: Previa }>("ESCRITA", async (fd) => ({ previa: await previaImportacao(fd, await configImportacaoFaturas("DRAFT", "BILL")) }));

/** Importar contas a pagar, passo 3: grava tudo numa transação, como rascunho ou aprovada. */
export const confirmarContas = acao("ESCRITA", async (fd) => {
  const r = await confirmarImportacao(fd, await configImportacaoFaturas(s(fd, "status") === "aprovada" ? "AUTHORISED" : "DRAFT", "BILL"));
  revalidatePath("/", "layout");
  return r;
});

export const marcarPedidoFaturadoAcao = acao("ESCRITA", async (fd, u) => {
  await marcarPedidoFaturado(s(fd, "id"), u.name);
  revalidatePath("/", "layout");
  return { ok: "Pedido marcado como faturado." };
});

export const duplicarPedidoAcao = acao("ESCRITA", async (fd, u) => {
  const id = await duplicarPedido(s(fd, "id"), u.name);
  revalidatePath("/", "layout");
  redirect(`/compras/pedidos/${id}`);
});

/** Data planejada de pagamento de uma conta (detalhe) ou das selecionadas (lista) [X08]. */
export const dataPlanejadaAcao = acao("ESCRITA", async (fd, u) => {
  const ids = fd.getAll("ids").map(String).filter(Boolean);
  const alvo = ids.length ? ids : [s(fd, "id")].filter(Boolean);
  if (!alvo.length) return { error: "Selecione pelo menos uma conta a pagar." };
  const texto = s(fd, "plannedPaymentDate");
  const data = texto ? parseDate(texto) : null;
  if (texto && !data) return { error: "Data inválida." };
  const n = await definirDataPlanejada(alvo, data, u.name);
  revalidatePath("/", "layout");
  return n ? { ok: data ? `Data planejada definida em ${n} conta(s).` : `Data planejada removida de ${n} conta(s).` } : { error: "Nenhuma conta em aberto entre as selecionadas." };
});

/** Ações em massa da lista de contas a pagar: data planejada [X08] e pagamento em lote [X06]. */
export const acaoEmMassaContas = acao("ESCRITA", async (fd, u) => {
  const ids = fd.getAll("ids").map(String).filter(Boolean);
  if (!ids.length) return { error: "Selecione pelo menos uma conta a pagar." };
  const op = s(fd, "op");
  if (op === "data") {
    const texto = s(fd, "plannedPaymentDate");
    const data = texto ? parseDate(texto) : null;
    if (texto && !data) return { error: "Data inválida." };
    const n = await definirDataPlanejada(ids, data, u.name);
    revalidatePath("/", "layout");
    return n ? { ok: data ? `Data planejada definida em ${n} conta(s).` : `Data planejada removida de ${n} conta(s).` } : { error: "Nenhuma conta em aberto entre as selecionadas." };
  }
  if (op === "lote") redirect(`/compras/pagamentos-em-lote?novo=1&contas=${ids.join(",")}`);
  return { error: "Ação desconhecida." };
});

/** Linhas da última conta a pagar do fornecedor, para o editor [X13]. */
export async function ultimosItensAcao(contactId: string) {
  await requireWrite();
  if (!contactId) return [];
  return ultimosItensDoFornecedor(contactId);
}

/** NF-e [X11], passo 1: os XMLs vão para a caixa de documentos e a tela mostra a prévia de cada um. */
export const enviarNFe = acao("ESCRITA", async (fd) => {
  const arquivos = fd.getAll("arquivos").filter((f): f is File => f instanceof File && f.size > 0);
  if (!arquivos.length) return { error: "Escolha pelo menos um XML de NF-e." };
  if (passaDoLimiteArquivo(arquivos, LIMITES_ARQUIVO.envioCaixa)) return { error: LIMITES_ARQUIVO.envioCaixa.mensagem };
  if (arquivos.some((f) => !/\.xml$/i.test(f.name))) return { error: "Envie só arquivos .xml de NF-e." };
  const salvos = await enviarParaCaixa(await Promise.all(arquivos.map(async (f) => ({ nome: f.name, bytes: new Uint8Array(await f.arrayBuffer()), descricao: "NF-e enviada em Contas a pagar" }))));
  redirect(`/compras/contas/nfe?arquivos=${salvos.map((a) => a.id).join(",")}`);
});

/** NF-e, passo 2: cria a conta (ou uma por parcela) e abre a primeira. */
export const criarContaDaNFeAcao = acao("ESCRITA", async (fd) => {
  // spec 13: alíquota do crédito de impostos ("" = a padrão mostrada na prévia; "nenhuma" = sem crédito).
  // D1: o padrão é o que a prévia mostrou (campo taxRateIdMostrada), mesmo que o fornecedor seja trocado.
  const aliquota = s(fd, "taxRateId") || s(fd, "taxRateIdMostrada");
  const taxRateId = aliquota === "nenhuma" ? null : aliquota || undefined;
  const ids = await criarContaDaNFe(s(fd, "id"), { porParcela: fd.get("porParcela") === "on", contactId: s(fd, "contactId") || null, taxRateId });
  revalidatePath("/", "layout");
  const resto = s(fd, "resto");
  if (resto) return { ok: `${ids.length} conta(s) a pagar criada(s) em rascunho.` };
  redirect(`/compras/contas/${ids[0]}`);
});

// ---------- Pagamento em lote [X06] e comprovante [X10] ----------

/** Novo lote: conta bancária, data, referência e o valor de cada conta (campo valor_<id>, padrão o saldo). */
export const criarLoteAcao = acao("ESCRITA", async (fd, u) => {
  const ids = fd.getAll("ids").map(String).filter(Boolean);
  const date = parseDate(s(fd, "date"));
  if (!date) return { error: "Informe a data do pagamento." };
  const itens = ids.map((documentId) => ({ documentId, amount: parseBRL(s(fd, `valor_${documentId}`)) ?? 0 }));
  const id = await criarLote({ bankAccountId: s(fd, "bankAccountId"), date, reference: s(fd, "reference"), itens }, u.name);
  revalidatePath("/", "layout");
  redirect(`/compras/pagamentos-em-lote/${id}`);
});

export const anularLoteAcao = acao("ESCRITA", async (fd, u) => {
  await anularLote(s(fd, "id"), u.name);
  revalidatePath("/", "layout");
  return { ok: "Lote anulado: os pagamentos foram estornados." };
});

export const loteEnviadoAcao = acao("ESCRITA", async (fd, u) => {
  await marcarLoteEnviado(s(fd, "id"), u.name);
  revalidatePath("/", "layout");
  return { ok: "Lote marcado como enviado ao banco." };
});

export const reabrirLoteAcao = acao("ESCRITA", async (fd, u) => {
  await reabrirLote(s(fd, "id"), s(fd, "motivo"), u.name);
  revalidatePath("/", "layout");
  return { ok: "Lote reaberto: gere outra remessa ou anule o lote." };
});

export const comprovantesDoLoteAcao = acao("ESCRITA", async (fd, u) => {
  const r = await enviarComprovantesDoLote(s(fd, "id"), u.name);
  revalidatePath("/", "layout");
  const msg = `${r.enviados} comprovante(s) na caixa de saída.` + (r.semEmail ? ` ${r.semEmail} fornecedor(es) sem e-mail ficaram de fora.` : "");
  return r.enviados ? { ok: msg } : { error: msg };
});

/** Importar o retorno CNAB 240 de pagamentos do lote (spec 13, Z3). */
export const importarRetornoAcao = acao("ESCRITA", async (fd, u) => {
  const arquivo = fd.get("arquivo");
  if (!(arquivo instanceof File) || !arquivo.size) return { error: "Escolha o arquivo de retorno do banco." };
  if (passaDoLimiteArquivo([arquivo], LIMITES_ARQUIVO.retornoLote)) return { error: LIMITES_ARQUIVO.retornoLote.mensagem };
  // CNAB é ASCII; latin1 lê sem trocar acento de arquivo antigo por caractere inválido
  const texto = new TextDecoder("latin1").decode(await arquivo.arrayBuffer());
  const r = await importarRetornoLote(s(fd, "id"), arquivo.name, texto, u.name);
  revalidatePath("/", "layout");
  return { ok: `Retorno importado: ${resumoDoRetorno(r)}.` };
});

export const comprovanteAcao = acao("ESCRITA", async (fd, u) => {
  await enviarComprovante(s(fd, "id"), u.name);
  revalidatePath("/", "layout");
  return { ok: "Comprovante na caixa de saída." };
});

// ---------- Regras de aprovação [X07] (só ADMIN) ----------

export const salvarRegraAprovacaoAcao = acao("ADMIN", async (fd) => {
  const aprovador = s(fd, "aprovador");
  const [tipo, valor] = aprovador.split(":");
  await salvarRegraAprovacao({
    id: s(fd, "id") || null,
    docType: s(fd, "docType") as "BILL",
    minAmount: parseBRL(s(fd, "minAmount")) ?? 0,
    approverId: tipo === "usuario" ? valor : null,
    approverRole: tipo === "papel" ? (valor as "ADMIN") : null,
  });
  revalidatePath("/configuracoes/aprovacoes");
  return { ok: "Regra salva." };
});

export const excluirRegraAprovacaoAcao = acao("ADMIN", async (fd) => {
  await excluirRegraAprovacao(s(fd, "id"));
  revalidatePath("/configuracoes/aprovacoes");
  return { ok: "Regra excluída." };
});

// ---------- Despesas faturáveis [CP18, V02] ----------

/** Adiciona os itens marcados (LINHA:<id> ou DESPESA:<id>) à fatura de repasse do cliente e abre a fatura. */
export const adicionarAFaturaAcao = acao("ESCRITA", async (fd, u) => {
  const refs = fd.getAll("itens").map(String).filter(Boolean);
  if (!refs.length) return { error: "Marque pelo menos uma despesa." };
  const margem = s(fd, "margem") ? Number(s(fd, "margem").replace(",", ".")) : 0;
  const id = await adicionarAFatura(s(fd, "contactId"), refs, margem, u.name);
  revalidatePath("/", "layout");
  redirect(`/vendas/faturas/${id}`);
});
