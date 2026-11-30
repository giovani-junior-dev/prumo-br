"use server";
// Spec 04: grupos de contato, importação, mescla e links para sistemas externos.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { acao } from "@/lib/acao";
import { registrar } from "@/lib/auditoria";
import { AVISO_PELO_NOME, configImportacaoContatos, contatoDaLinha, mudancasDePagamento } from "@/lib/servicos/importar-contatos";
import { mesclarContatos } from "@/lib/servicos/contatos";
import { validarModeloLink } from "@/lib/contabil/contatos";
import { confirmarImportacao, previaImportacao, type Previa } from "@/lib/importar/servidor";
import { lim } from "@/lib/limites";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const nomeGrupo = (fd: FormData) => z.string().min(2, "O nome do grupo precisa de pelo menos 2 letras.").max(...lim("nomeCurto", "Nome do grupo")).parse(s(fd, "name"));

// ---------- Grupos ----------

export const salvarGrupo = acao("ESCRITA", async (fd) => {
  const id = s(fd, "id");
  const name = nomeGrupo(fd);
  const dup = await prisma.contactGroup.findFirst({ where: { name, NOT: id ? { id } : undefined } });
  if (dup) return { error: `Já existe um grupo chamado "${name}".` };
  await prisma.$transaction(async (tx) => {
    const before = id ? await tx.contactGroup.findUniqueOrThrow({ where: { id } }) : null;
    const after = before ? await tx.contactGroup.update({ where: { id }, data: { name } }) : await tx.contactGroup.create({ data: { name } });
    await registrar(tx, { entity: "ContactGroup", entityId: after.id, action: before ? "UPDATE" : "CREATE", before, after });
  });
  revalidatePath("/contatos", "layout");
  return { ok: id ? "Grupo renomeado." : "Grupo criado." };
});

/** Exclui o grupo; os contatos continuam, sem grupo. */
export const excluirGrupo = acao("ESCRITA", async (fd) => {
  const g = await prisma.contactGroup.findUnique({ where: { id: s(fd, "id") } });
  if (!g) return { error: "Grupo não encontrado." };
  const soltos = await prisma.$transaction(async (tx) => {
    const { count } = await tx.contact.updateMany({ where: { groupId: g.id }, data: { groupId: null } });
    await tx.contactGroup.delete({ where: { id: g.id } });
    await registrar(tx, { entity: "ContactGroup", entityId: g.id, action: "DELETE", before: g, summary: `Grupo excluído; ${count} contato(s) sem grupo` });
    return count;
  });
  revalidatePath("/contatos", "layout");
  return { ok: `Grupo "${g.name}" excluído. ${soltos} contato(s) ficaram sem grupo.` };
});

// ---------- Importação ----------


/** Passo 2 do importador: prévia sem gravar, com a situação de cada linha (novo ou atualiza). */
export const previaContatos = acao<{ previa: Previa }>("ESCRITA", async (fd) => {
  const p = await previaImportacao(fd, await configImportacaoContatos());
  const existentes = await prisma.contact.findMany();
  let atualiza = 0;
  const amostra = p.amostra.map((l) => {
    const v = contatoDaLinha({ nome: l.nome ?? "", documento: l.documento ?? "" }, existentes);
    if (!v) return { ...l, situacao: "Novo" };
    atualiza++;
    const aviso = v.porNome && mudancasDePagamento(l, v.contato).length ? ` (${AVISO_PELO_NOME})` : "";
    return { ...l, situacao: `Atualiza ${v.contato.name}${aviso}` };
  });
  const mais = p.validas > p.amostra.length ? ` (nas primeiras ${p.amostra.length} linhas)` : "";
  return {
    previa: {
      ...p,
      amostra,
      resumo: `${p.amostra.length - atualiza} novo(s) e ${atualiza} já cadastrado(s), que serão atualizados${mais}. Contato com o mesmo CPF/CNPJ ou o mesmo nome é atualizado, não duplicado; achado só pelo nome, o documento, o banco e o Pix não mudam.`,
    },
  };
});

export const confirmarContatos = acao("ESCRITA", async (fd) => {
  const r = await confirmarImportacao(fd, await configImportacaoContatos());
  if (r?.ok) revalidatePath("/contatos", "layout");
  return r;
});

// ---------- Mescla ----------

/** Confirma a mescla vista na prévia e abre o contato que ficou. */
export const confirmarMescla = acao("ESCRITA", async (fd) => {
  const { manter } = await mesclarContatos(s(fd, "manter"), s(fd, "mesclar"));
  revalidatePath("/contatos", "layout");
  redirect(`/contatos/${manter.id}`);
});

// ---------- Links de contato (Configurações) ----------

export const salvarLinkContato = acao("ADMIN", async (fd) => {
  const id = s(fd, "id");
  const name = z.string().min(2, "Dê um nome ao link.").max(...lim("nomeLink", "Nome")).parse(s(fd, "name"));
  const urlTemplate = s(fd, "urlTemplate");
  const erro = validarModeloLink(urlTemplate);
  if (erro) return { error: erro };
  await prisma.$transaction(async (tx) => {
    const before = id ? await tx.contactLink.findUniqueOrThrow({ where: { id } }) : null;
    const after = before ? await tx.contactLink.update({ where: { id }, data: { name, urlTemplate } }) : await tx.contactLink.create({ data: { name, urlTemplate } });
    await registrar(tx, { entity: "ContactLink", entityId: after.id, action: before ? "UPDATE" : "CREATE", before, after });
  });
  revalidatePath("/configuracoes/links-de-contato");
  revalidatePath("/contatos", "layout");
  return { ok: id ? "Link alterado." : "Link criado." };
});

export const excluirLinkContato = acao("ADMIN", async (fd) => {
  const l = await prisma.contactLink.findUnique({ where: { id: s(fd, "id") } });
  if (!l) return { error: "Link não encontrado." };
  await prisma.$transaction(async (tx) => {
    await tx.contactLink.delete({ where: { id: l.id } });
    await registrar(tx, { entity: "ContactLink", entityId: l.id, action: "DELETE", before: l });
  });
  revalidatePath("/configuracoes/links-de-contato");
  revalidatePath("/contatos", "layout");
  return { ok: "Link excluído." };
});
