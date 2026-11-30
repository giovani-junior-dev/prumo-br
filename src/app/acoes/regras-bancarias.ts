"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { acao } from "@/lib/acao";
import { alternarRegra, excluirRegra, moverRegra, salvarRegra, type RegraInput } from "@/lib/servicos/regras-bancarias";
import { reconcileAllByRule, reconcileByRule } from "@/lib/servicos/banco";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

/** O editor manda a regra inteira em JSON no campo "regra". */
export const salvarRegraBancaria = acao("ESCRITA", async (fd) => {
  let input: RegraInput;
  try {
    input = JSON.parse(s(fd, "regra"));
  } catch {
    return { error: "Não foi possível ler a regra." };
  }
  await salvarRegra(input);
  revalidatePath("/contabilidade/bancos", "layout");
  redirect("/contabilidade/bancos/regras");
});

export const moverRegraBancaria = acao("ESCRITA", async (fd) => {
  await moverRegra(s(fd, "id"), s(fd, "dir") === "descer" ? "descer" : "subir");
  revalidatePath("/contabilidade/bancos/regras");
  return { ok: "Ordem alterada." };
});

export const alternarRegraBancaria = acao("ESCRITA", async (fd) => {
  await alternarRegra(s(fd, "id"));
  revalidatePath("/contabilidade/bancos/regras");
  return { ok: "Regra alterada." };
});

export const excluirRegraBancaria = acao("ESCRITA", async (fd) => {
  await excluirRegra(s(fd, "id"));
  revalidatePath("/contabilidade/bancos/regras");
  return { ok: "Regra excluída." };
});

export const conciliarPorRegra = acao("ESCRITA", async (fd) => {
  await reconcileByRule(s(fd, "lineId"), s(fd, "ruleId") || undefined);
  revalidatePath("/", "layout");
  return { ok: "Conciliado pela regra." };
});

export const conciliarTodasPorRegra = acao("ESCRITA", async (fd) => {
  const { conciliadas, jaConciliadas } = await reconcileAllByRule(s(fd, "bankId"), s(fd, "ids").split(",").filter(Boolean));
  revalidatePath("/", "layout");
  if (!conciliadas && !jaConciliadas) return { ok: "Nenhuma linha com sugestão de regra." };
  return { ok: `${conciliadas} linha(s) conciliada(s) pelas regras${jaConciliadas ? `; ${jaConciliadas} já estavam conciliadas` : ""}.` };
});
