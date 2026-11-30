"use server";
// Spec 08: lançamentos recorrentes, importação e reclassificação.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { acao } from "@/lib/acao";
import { parseBRL } from "@/lib/contabil/dinheiro";
import { parseDate } from "@/lib/contabil/datas";
import { rodarVencidas, rotinas } from "@/lib/agenda";
import { alternarRecorrente, excluirRecorrente, salvarRecorrente } from "@/lib/servicos/lancamentos-recorrentes";
import { confirmarLancamentos, previaLancamentos } from "@/lib/servicos/importar-lancamentos";
import { reclassificar } from "@/lib/servicos/reclassificar";
import type { Previa } from "@/lib/importar/servidor";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

/** Mesmos campos do formulário de lançamento manual, mais frequência, datas e "lançar automático". */
export const salvarModeloRecorrente = acao("ESCRITA", async (fd) => {
  const nextRunDate = parseDate(s(fd, "date"));
  if (!nextRunDate) return { error: "Informe a próxima data." };
  const accs = fd.getAll("accountId").map(String);
  const debits = fd.getAll("debit").map(String);
  const credits = fd.getAll("credit").map(String);
  const descs = fd.getAll("lineDesc").map(String);
  const t1 = fd.getAll("tracking1Id").map(String);
  const t2 = fd.getAll("tracking2Id").map(String);
  const lines = accs
    .map((accountId, i) => ({ accountId, debit: parseBRL(debits[i]) ?? 0, credit: parseBRL(credits[i]) ?? 0, description: descs[i] ?? "", tracking1Id: t1[i] || null, tracking2Id: t2[i] || null }))
    .filter((l) => l.accountId && (l.debit || l.credit));
  await salvarRecorrente({
    id: s(fd, "id") || null,
    narration: s(fd, "narration"),
    lines,
    frequency: s(fd, "frequency") as "MENSAL",
    nextRunDate,
    endDate: parseDate(s(fd, "endDate")),
    autoPost: fd.get("autoPost") === "on",
  });
  revalidatePath("/contabilidade/lancamentos", "layout");
  redirect("/contabilidade/lancamentos/recorrentes");
});

export const alternarModeloRecorrente = acao("ESCRITA", async (fd) => {
  await alternarRecorrente(s(fd, "id"));
  revalidatePath("/contabilidade/lancamentos/recorrentes");
  return { ok: "Modelo alterado." };
});

export const excluirModeloRecorrente = acao("ESCRITA", async (fd) => {
  await excluirRecorrente(s(fd, "id"));
  revalidatePath("/contabilidade/lancamentos/recorrentes");
  return { ok: "Modelo excluído." };
});

/** Roda a rotina agora (com a trava da agenda, para não gerar em dobro com a execução automática). */
export const gerarRecorrentesAgora = acao("ESCRITA", async () => {
  const rotina = rotinas().find((r) => r.chave === "lancamentos:recorrentes");
  if (!rotina) return { error: "Rotina não encontrada." };
  const [r] = await rodarVencidas(new Date(), [rotina]);
  revalidatePath("/contabilidade/lancamentos", "layout");
  return r.status === "ERRO" ? { error: r.mensagem } : { ok: r.mensagem };
});

export const previaImportacaoLancamentos = acao<{ previa: Previa }>("ESCRITA", async (fd) => ({ previa: await previaLancamentos(fd) }));

export const confirmarImportacaoLancamentos = acao("ESCRITA", async (fd) => {
  const r = await confirmarLancamentos(fd);
  revalidatePath("/contabilidade/lancamentos", "layout");
  return r;
});

/** Campo do formulário de reclassificar: vazio = não mexe; "-" = limpa. */
const troca = (fd: FormData, k: string) => {
  const v = s(fd, k);
  return v === "" ? undefined : v === "-" ? null : v;
};

export const reclassificarLinhas = acao("ESCRITA", async (fd) => {
  const ids = fd.getAll("ids").map(String).filter(Boolean);
  if (!ids.length) return { error: "Selecione as linhas na lista." };
  const conta = troca(fd, "accountId");
  const r = await reclassificar(ids, { accountId: conta ?? undefined, taxRateId: troca(fd, "taxRateId"), tracking1Id: troca(fd, "tracking1Id"), tracking2Id: troca(fd, "tracking2Id") });
  revalidatePath("/", "layout");
  const recusa = r.recusadas.length ? ` Não mudaram ${r.recusadas.length}: ${[...new Set(r.recusadas.map((x) => x.motivo))].join(" ")}` : "";
  return r.alteradas ? { ok: `${r.alteradas} linha(s) reclassificada(s).${recusa}` } : { error: `Nenhuma linha mudou.${recusa}` };
});
