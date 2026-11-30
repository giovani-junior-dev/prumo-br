"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { acao } from "@/lib/acao";
import { prisma } from "@/lib/db";
import { registrar } from "@/lib/auditoria";
import { confirmarImportacao, previaImportacao, type Previa } from "@/lib/importar/servidor";
import { formatBRL, parseBRL } from "@/lib/contabil/dinheiro";
import { formatDate, parseDate } from "@/lib/contabil/datas";
import type { Metodo, Rateio } from "@/lib/contabil/depreciacao";
import { baixarAtivo, criarAtivoDaLinha, desfazerBaixa, desfazerUltimaRodada, registrarAtivos, rodarDepreciacao, salvarRascunho, salvarTipo, configImportacaoAtivos, type AtivoInput } from "@/lib/servicos/ativos";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const data = (fd: FormData, k: string) => parseDate(s(fd, k));
const numero = (fd: FormData, k: string) => {
  const v = s(fd, k).replace(",", ".");
  if (!v) return null;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error("Número inválido.");
  return n;
};

function lerAtivo(fd: FormData): AtivoInput {
  return {
    name: s(fd, "name"),
    description: s(fd, "description"),
    serial: s(fd, "serial"),
    typeId: s(fd, "typeId") || null,
    purchaseDate: data(fd, "purchaseDate"),
    purchasePrice: parseBRL(s(fd, "purchasePrice")) ?? 0,
    startDate: data(fd, "startDate"),
    method: (s(fd, "method") || "STRAIGHT_LINE") as Metodo,
    rate: numero(fd, "rate"),
    lifeMonths: numero(fd, "lifeMonths"),
    averaging: (s(fd, "averaging") || "FULL_MONTH") as Rateio,
    residual: parseBRL(s(fd, "residual")) ?? 0,
    warrantyUntil: data(fd, "warrantyUntil"),
  };
}

/** Salva o rascunho; com intent=registrar, registra em seguida. */
export const salvarAtivo = acao("ESCRITA", async (fd) => {
  const input = lerAtivo(fd);
  // Salvar e registrar é uma coisa só: se o registro falhar, nada fica gravado.
  const id = await prisma.$transaction(async (tx) => {
    const salvo = await salvarRascunho(input, s(fd, "id") || undefined, tx);
    if (s(fd, "intent") === "registrar") await registrarAtivos([salvo], tx);
    return salvo;
  });
  revalidatePath("/", "layout");
  redirect(`/contabilidade/ativos/${id}`);
});

/** Registro em lote dos rascunhos marcados. */
export const registrarAtivosAcao = acao("ESCRITA", async (fd) => {
  const n = await registrarAtivos(fd.getAll("ids").map(String));
  revalidatePath("/", "layout");
  return { ok: n === 1 ? "1 ativo registrado." : `${n} ativos registrados.` };
});

/** "Registrar como ativo" na linha da conta a pagar. */
export const registrarDaLinha = acao("ESCRITA", async (fd) => {
  const id = await criarAtivoDaLinha(s(fd, "lineId"));
  revalidatePath("/", "layout");
  redirect(`/contabilidade/ativos/${id}`);
});

export const rodarDepreciacaoAcao = acao("ESCRITA", async (fd, u) => {
  const ate = data(fd, "ate");
  if (!ate) return { error: "Informe a data final da depreciação." };
  const r = await rodarDepreciacao(ate, u.name);
  revalidatePath("/", "layout");
  return { ok: `Depreciação até ${formatDate(ate)} lançada: ${formatBRL(r.total)} em ${r.ativos} ${r.ativos === 1 ? "ativo" : "ativos"}.` };
});

export const desfazerDepreciacaoAcao = acao("ESCRITA", async (_fd, u) => {
  const r = await desfazerUltimaRodada(u.name);
  revalidatePath("/", "layout");
  return { ok: `Depreciação até ${formatDate(r.toDate)} desfeita.` };
});

/** Baixar (preço zero) ou vender (preço e conta bancária). */
export const baixarAtivoAcao = acao("ESCRITA", async (fd, u) => {
  const date = data(fd, "date");
  if (!date) return { error: "Informe a data da baixa." };
  const price = parseBRL(s(fd, "price")) ?? 0;
  const r = await baixarAtivo({ id: s(fd, "id"), date, price, bankAccountId: price > 0 ? s(fd, "bankAccountId") || null : null }, u.name);
  revalidatePath("/", "layout");
  const resultado = r.gainLoss > 0 ? `ganho de ${formatBRL(r.gainLoss)}` : r.gainLoss < 0 ? `perda de ${formatBRL(-r.gainLoss)}` : "sem ganho nem perda";
  return { ok: `${price > 0 ? "Venda" : "Baixa"} lançada, ${resultado}.` };
});

export const desfazerBaixaAcao = acao("ESCRITA", async (fd, u) => {
  await desfazerBaixa(s(fd, "id"), u.name);
  revalidatePath("/", "layout");
  return { ok: "Baixa desfeita. O ativo voltou para Registrados." };
});

/** Configurações: tipo de ativo (só administrador). */
export const salvarTipoAtivo = acao("ADMIN", async (fd) => {
  await salvarTipo(
    {
      name: s(fd, "name"),
      assetAccountId: s(fd, "assetAccountId"),
      accumulatedAccountId: s(fd, "accumulatedAccountId"),
      expenseAccountId: s(fd, "expenseAccountId"),
      method: (s(fd, "method") || "STRAIGHT_LINE") as Metodo,
      rate: numero(fd, "rate"),
      lifeMonths: numero(fd, "lifeMonths"),
      averaging: (s(fd, "averaging") || "FULL_MONTH") as Rateio,
    },
    s(fd, "id") || undefined,
  );
  revalidatePath("/", "layout");
  return { ok: "Tipo de ativo salvo." };
});

/** Configurações: data a partir da qual o sistema deprecia (vazio = desde o início de cada ativo). */
export const salvarInicioDepreciacao = acao("ADMIN", async (fd) => {
  const texto = s(fd, "assetStartDate");
  const assetStartDate = texto ? parseDate(texto) : null;
  if (texto && !assetStartDate) return { error: "Data inválida." };
  await prisma.$transaction(async (tx) => {
    const antes = await tx.company.findUniqueOrThrow({ where: { id: "empresa" }, select: { assetStartDate: true } });
    await tx.company.update({ where: { id: "empresa" }, data: { assetStartDate } });
    await registrar(tx, { entity: "Company", entityId: "empresa", action: "UPDATE", before: antes, after: { assetStartDate } });
  });
  revalidatePath("/", "layout");
  return { ok: assetStartDate ? `O sistema deprecia a partir de ${formatDate(assetStartDate)}.` : "O sistema deprecia desde o início de cada ativo." };
});

/** Importador, passo 2: prévia sem gravar. */
export const previaAtivos = acao<{ previa: Previa }>("ESCRITA", async (fd) => ({ previa: await previaImportacao(fd, await configImportacaoAtivos()) }));

/** Importador, passo 3: grava tudo numa transação. */
export const importarAtivos = acao("ESCRITA", async (fd) => {
  const r = await confirmarImportacao(fd, await configImportacaoAtivos());
  if (r?.ok) revalidatePath("/", "layout");
  return r;
});
