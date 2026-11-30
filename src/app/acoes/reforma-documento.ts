"use server";
// fiscal-reforma: botão "Calcular tributos da reforma" do documento (R1). Papel de escrita.
import { revalidatePath } from "next/cache";
import { acao } from "@/lib/acao";
import { calcularDocumento } from "@/lib/fiscal/reforma";

export const calcularReformaDocumento = acao("ESCRITA", async (fd) => {
  const r = await calcularDocumento(String(fd.get("id")));
  revalidatePath("/", "layout");
  if (r.estado === "NAO_CALCULADO") return { error: r.aviso };
  return { ok: "Tributos da reforma calculados." };
});
