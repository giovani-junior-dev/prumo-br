"use server";
// Ações da emissão de NFS-e: configuração, teste de conexão e emissão/consulta/cancelamento na fatura.
import { revalidatePath } from "next/cache";
import { acao } from "@/lib/acao";
import { prisma } from "@/lib/db";
import { atualizarNota, cancelarNota, emitirNota, salvarConfigNota, testarNota } from "@/lib/nota/servico";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

/** Salva a configuração de emissão de NFS-e (só ADMIN). */
export const salvarNota = acao("ADMIN", async (fd, u) => {
  await salvarConfigNota(
    {
      provedor: s(fd, "provedor"),
      ambiente: s(fd, "ambiente"),
      chave: s(fd, "chave"),
      inscricaoMunicipal: s(fd, "inscricaoMunicipal"),
      serie: s(fd, "serie"),
      proximoNumero: s(fd, "proximoNumero"),
      codigoServicoMunicipal: s(fd, "codigoServicoMunicipal"),
      itemListaServico: s(fd, "itemListaServico"),
      codigoTributacaoNacional: s(fd, "codigoTributacaoNacional"),
      aliquotaIss: s(fd, "aliquotaIss"),
    },
    { id: u.id, name: u.name },
  );
  revalidatePath("/configuracoes/nota-fiscal");
  revalidatePath("/", "layout");
  return { ok: "Configuração de NFS-e salva." };
});

/** Testa a conexão com o provedor de NFS-e configurado (só ADMIN). */
export const testarNotaAcao = acao("ADMIN", async () => {
  const r = await testarNota();
  if (!r.ok) return { error: r.erro };
  return { ok: `Conexão com o provedor ok: ${r.detalhe}.` };
});

/** Emite NFS-e para uma fatura aprovada ou paga (papel de escrita). */
export const emitirNfse = acao("ESCRITA", async (fd, u) => {
  const id = s(fd, "id");
  const r = await emitirNota(id, { id: u.id, name: u.name });
  if (!r.ok) return { error: r.erro };
  revalidatePath(`/vendas/faturas/${id}`);
  revalidatePath("/", "layout");
  return { ok: "NFS-e enviada ao provedor. A autorização aparece em instantes." };
});

/** Consulta o status atual da NFS-e no provedor (papel de escrita). */
export const atualizarNfse = acao("ESCRITA", async (fd) => {
  const id = s(fd, "id");
  const notaIdParam = s(fd, "notaId");
  const nota = notaIdParam
    ? await prisma.notaFiscal.findUnique({ where: { id: notaIdParam } })
    : (await prisma.notaFiscal.findUnique({ where: { id } })) ??
      (await prisma.notaFiscal.findFirst({ where: { documentId: id, vigente: id }, orderBy: { createdAt: "desc" } }));
  if (!nota) return { error: "NFS-e não encontrada." };
  const status = await atualizarNota(nota.id);
  revalidatePath(`/vendas/faturas/${nota.documentId}`);
  revalidatePath("/", "layout");
  if (status === "AUTORIZADA") return { ok: "NFS-e autorizada." };
  if (status === "CANCELADA") return { ok: "NFS-e cancelada." };
  if (status === "REJEITADA") return { ok: "NFS-e rejeitada pelo provedor." };
  return { ok: "NFS-e ainda em processamento." };
});

/** Cancela a NFS-e autorizada vigente de uma fatura (papel de escrita). */
export const cancelarNfse = acao("ESCRITA", async (fd, u) => {
  const id = s(fd, "id");
  const motivo = s(fd, "motivo");
  const r = await cancelarNota(id, motivo, { id: u.id, name: u.name });
  if (!r.ok) return { error: r.erro };
  revalidatePath(`/vendas/faturas/${id}`);
  revalidatePath("/", "layout");
  return { ok: "NFS-e cancelada." };
});
