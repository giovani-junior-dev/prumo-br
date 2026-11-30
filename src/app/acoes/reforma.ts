"use server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { acao, type ActionState } from "@/lib/acao";
import { salvarEfetivas, salvarNominais } from "@/lib/fiscal/aliquotas";
import { estadoCalculadora } from "@/lib/fiscal/reforma";
import { anoValido, competenciaValida, percento, urlOuVazia } from "@/lib/fiscal/config-reforma";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

const ok = (msg: string): ActionState => {
  revalidatePath("/", "layout");
  return { ok: msg };
};

/** Liga/desliga o cálculo, escolhe o regime, a contabilização e as URLs da calculadora. */
export const salvarReforma = acao("ADMIN", async (fd) => {
  const regime = s(fd, "reformaRegime") || "REGULAR";
  if (regime !== "REGULAR" && regime !== "SIMPLES") throw new Error("Regime inválido.");
  const data = {
    reformaAtiva: fd.get("reformaAtiva") === "on",
    reformaRegime: regime,
    reformaContabilizar: fd.get("reformaContabilizar") === "on",
    calculadoraUrl: urlOuVazia(fd, "calculadoraUrl"),
    calculadoraSnUrl: urlOuVazia(fd, "calculadoraSnUrl"),
  };
  await prisma.company.update({ where: { id: "empresa" }, data });
  return ok("Configuração da reforma salva.");
});

/** Mostra a versão que a calculadora configurada respondeu, ou o erro. */
export const testarCalculadora = acao("ADMIN", async () => {
  const estado = await estadoCalculadora();
  if (estado.erro) return { error: estado.erro };
  if (!estado.ativa) return { error: "Calculadora da reforma fora do ar: informe a URL e salve antes de testar." };
  return ok(`Calculadora respondeu: versão ${estado.versao ?? "desconhecida"}.`);
});

/** Alíquotas nominais de CBS/IBS por ano do fato gerador. */
export const salvarAliquotaNominal = acao("ADMIN", async (fd) => {
  await salvarNominais({
    ano: anoValido(fd, "ano"),
    cbs: percento(fd, "cbs"),
    ibsUf: percento(fd, "ibsUf"),
    ibsMun: percento(fd, "ibsMun"),
  });
  return ok("Alíquotas nominais salvas.");
});

/** Alíquotas efetivas do Simples (PGDAS-D) por competência. */
export const salvarAliquotaSimples = acao("ADMIN", async (fd) => {
  await salvarEfetivas({
    competencia: competenciaValida(fd, "competencia"),
    pCBSSN: percento(fd, "pCBSSN"),
    pIBSSN: percento(fd, "pIBSSN"),
  });
  return ok("Alíquotas efetivas do Simples salvas.");
});
