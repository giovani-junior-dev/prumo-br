"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { acao } from "@/lib/acao";
import { registrar } from "@/lib/auditoria";
import { CHAVES_MODELO } from "@/lib/email/modelos";
import { envioAtivo, enviarTeste } from "@/lib/email";
import { remetenteEfetivo } from "@/lib/servicos/servidor";
import { lim } from "@/lib/limites";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const emailOuVazio = (msg: string) => z.union([z.literal(""), z.string().max(...lim("email", "E-mail")).email(msg)]);

/** Remetente, responder para e assinatura. */
export const salvarRemetente = acao("ADMIN", async (fd) => {
  const data = {
    emailFrom: emailOuVazio("Remetente inválido.").parse(s(fd, "emailFrom")),
    emailReplyTo: emailOuVazio("E-mail de resposta inválido.").parse(s(fd, "emailReplyTo")),
    emailSignature: String(fd.get("emailSignature") ?? "").trim(),
  };
  await prisma.$transaction(async (tx) => {
    const before = await tx.company.findUniqueOrThrow({ where: { id: "empresa" }, select: { emailFrom: true, emailReplyTo: true, emailSignature: true } });
    await tx.company.update({ where: { id: "empresa" }, data });
    await registrar(tx, { entity: "Company", entityId: "empresa", action: "UPDATE", before, after: data });
  });
  revalidatePath("/configuracoes/email");
  return { ok: "Remetente salvo." };
});

export const salvarModeloEmail = acao("ADMIN", async (fd) => {
  const key = z.enum(CHAVES_MODELO).parse(s(fd, "key"));
  const subject = z.string().max(...lim("assunto", "Assunto")).min(3, "Informe o assunto.").parse(s(fd, "subject"));
  const body = z.string().max(...lim("observacao", "Texto do e-mail")).min(3, "Escreva o texto do e-mail.").parse(String(fd.get("body") ?? "").trim());
  await prisma.$transaction(async (tx) => {
    const before = await tx.emailTemplate.findUnique({ where: { key } });
    const after = await tx.emailTemplate.upsert({ where: { key }, create: { key, subject, body }, update: { subject, body } });
    await registrar(tx, { entity: "EmailTemplate", entityId: key, action: before ? "UPDATE" : "CREATE", before, after });
  });
  revalidatePath("/configuracoes/email");
  return { ok: "Modelo salvo." };
});

/** Volta uma mensagem (falha ou enviada) para a fila. */
export const reenviarEmail = acao("ESCRITA", async (fd) => {
  const r = await prisma.emailMessage.updateMany({ where: { id: s(fd, "id"), status: { not: "SENDING" } }, data: { status: "QUEUED", error: "", sentAt: null, attempts: 0, retry: false } });
  if (r.count !== 1) return { error: "A mensagem está sendo enviada agora." };
  revalidatePath("/configuracoes/email");
  return { ok: "Mensagem de volta na fila." };
});

export const excluirEmail = acao("ESCRITA", async (fd) => {
  const r = await prisma.emailMessage.deleteMany({ where: { id: s(fd, "id"), status: { not: "SENDING" } } });
  if (r.count !== 1) return { error: "A mensagem está sendo enviada agora." };
  revalidatePath("/configuracoes/email");
  return { ok: "Mensagem excluída." };
});

/** Manda uma mensagem de teste pela configuração atual para o e-mail de quem pediu (spec 13). */
export const testarEnvio = acao("ADMIN", async (_fd, u) => {
  if (!(await envioAtivo())) return { error: "Envio desligado: configure o servidor de envio em Configurações › E-mail." };
  const r = await enviarTeste(u.email);
  await prisma.$transaction((tx) =>
    registrar(tx, {
      entity: "Email",
      entityId: "teste",
      action: "TEST",
      summary: r.ok ? `Teste de envio para ${u.email}: aceito pelo servidor` : `Teste de envio para ${u.email} falhou: ${r.erro}`,
      after: r.ok ? { para: u.email, resultado: "aceito", resposta: r.resposta } : { para: u.email, resultado: "falhou", erro: r.erro },
    }),
  );
  const remetente = await remetenteEfetivo();
  return r.ok
    ? { ok: `Mensagem de teste enviada de ${remetente} para ${u.email}. O servidor aceitou.` }
    : { error: `O envio para ${u.email} falhou: ${r.erro}` };
});
