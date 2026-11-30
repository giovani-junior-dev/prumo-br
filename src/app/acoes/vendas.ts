"use server";
// Actions da spec 05 (vendas): importação, ações em massa, cópia, edição após aprovação, recorrência,
// sinal, envio por e-mail, link público, extratos, lembretes, temas e Pix.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { acao } from "@/lib/acao";
import { confirmarImportacao, previaImportacao, type Previa } from "@/lib/importar/servidor";
import { configImportacaoFaturas } from "@/lib/vendas/importar";
import { alterarRecorrencia, copiarDocumento, orcamentosEmMassa, pausarRecorrencia, pedirSinal } from "@/lib/servicos/vendas";
import { parseBRL } from "@/lib/contabil/dinheiro";
import { normalizarChavePix, validarChavePix } from "@/lib/contabil/contatos";
import { registrar } from "@/lib/auditoria";
import { parseDate } from "@/lib/contabil/datas";
import { definirTemaPadrao, duplicarTema, excluirTema, salvarTema } from "@/lib/documentos/temas";
import { linkDoDocumento, renovarLink, revogarLink } from "@/lib/servicos/link-publico";
import { enderecoDoSistema } from "@/lib/servicos/servidor";
import { enviarDocumento, enviarEmMassa, enviarExtrato } from "@/lib/servicos/cobranca";
import { docHref } from "@/lib/servicos/documentos";
import { prisma } from "@/lib/db";
import { CHAVE_COLUNAS_EDITOR, colunasVisiveis } from "@/lib/documentos/colunas-editor";
import { lim } from "@/lib/limites";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

/** Importar faturas, passo 2: prévia sem gravar. */
export const previaFaturas = acao<{ previa: Previa }>("ESCRITA", async (fd) => ({ previa: await previaImportacao(fd, await configImportacaoFaturas("DRAFT")) }));

/** Importar faturas, passo 3: grava tudo numa transação, como rascunho ou aprovada. */
export const confirmarFaturas = acao("ESCRITA", async (fd) => {
  const r = await confirmarImportacao(fd, await configImportacaoFaturas(s(fd, "status") === "aprovada" ? "AUTHORISED" : "DRAFT"));
  revalidatePath("/", "layout");
  return r;
});

/** Ações em massa das listas de documentos: as caixas marcadas chegam em `ids`, a operação em `op`. */
export const acaoEmMassa = acao("ESCRITA", async (fd, u) => {
  const ids = fd.getAll("ids").map(String).filter(Boolean);
  if (!ids.length) return { error: "Selecione pelo menos um documento." };
  const op = s(fd, "op");
  if (op === "recusar" || op === "faturado") {
    const r = await orcamentosEmMassa(ids, op, u.name);
    revalidatePath("/", "layout");
    return r.feitos ? { ok: r.mensagem } : { error: r.mensagem };
  }
  if (op === "enviar") {
    const r = await enviarEmMassa(ids, u.name, await enderecoDoSistema());
    revalidatePath("/", "layout");
    const msg =
      `${r.enviadas} enviado(s) para a caixa de saída.` +
      (r.ignoradas ? ` ${r.ignoradas} ignorado(s): sem e-mail, contato que não recebe ou status que não permite.` : "") +
      (r.falhas.length ? ` ${r.falhas.length} com erro: ${r.falhas.join(" · ")}` : "");
    return r.enviadas ? { ok: msg } : { error: msg };
  }
  return { error: "Ação desconhecida." };
});

/** Colunas visíveis do editor de documentos, por usuário [V14]. */
export const salvarColunasEditor = acao("TODOS", async (fd, u) => {
  const value = JSON.stringify(colunasVisiveis(fd.getAll("colunas").map(String)));
  await prisma.userPreference.upsert({
    where: { userId_key: { userId: u.id, key: CHAVE_COLUNAS_EDITOR } },
    create: { userId: u.id, key: CHAVE_COLUNAS_EDITOR, value },
    update: { value },
  });
  return { ok: "Colunas salvas." };
});

/** Copiar para outro tipo de documento [V23]; abre a cópia em rascunho. */
export const copiarPara = acao("ESCRITA", async (fd, u) => {
  const alvo = z.enum(["INVOICE", "CREDIT_NOTE", "QUOTE", "PURCHASE_ORDER", "BILL"]).parse(s(fd, "alvo"));
  const id = await copiarDocumento(s(fd, "id"), alvo, u.name, { contactId: s(fd, "contactId") || null });
  revalidatePath("/", "layout");
  redirect(docHref({ id, type: alvo }));
});

/** Programação da recorrência [V10]: frequência, próxima emissão, ação, fim e prazo. */
export const salvarRecorrencia = acao("ESCRITA", async (fd, u) => {
  await alterarRecorrencia(
    s(fd, "id"),
    {
      frequency: s(fd, "frequency"),
      nextRunDate: parseDate(s(fd, "nextRunDate")),
      endDate: parseDate(s(fd, "endDate")),
      recurringAction: s(fd, "recurringAction"),
      dueDays: s(fd, "dueDays") ? z.coerce.number().int().min(0).max(365).parse(s(fd, "dueDays")) : null,
    },
    u.name,
  );
  revalidatePath("/", "layout");
  return { ok: "Recorrência salva." };
});

export const alternarPausaRecorrencia = acao("ESCRITA", async (fd, u) => {
  const pausada = await pausarRecorrencia(s(fd, "id"), u.name);
  revalidatePath("/", "layout");
  return { ok: pausada ? "Recorrência pausada." : "Recorrência retomada." };
});

// ---------- Temas de documento [V17] (só ADMIN) ----------
const marcado = (fd: FormData, k: string) => fd.get(k) === "on";

export const salvarTemaAcao = acao("ADMIN", async (fd) => {
  await salvarTema({
    id: s(fd, "id") || undefined,
    name: s(fd, "name"),
    color: s(fd, "color"),
    font: s(fd, "font") as "HELVETICA",
    layout: s(fd, "layout") as "CLASSICO",
    showLogo: marcado(fd, "showLogo"),
    showTaxColumn: marcado(fd, "showTaxColumn"),
    terms: s(fd, "terms"),
    footer: s(fd, "footer"),
    paymentInfo: s(fd, "paymentInfo"),
  });
  revalidatePath("/configuracoes/temas");
  return { ok: "Tema salvo." };
});

export const duplicarTemaAcao = acao("ADMIN", async (fd) => {
  await duplicarTema(s(fd, "id"));
  revalidatePath("/configuracoes/temas");
  return { ok: "Tema duplicado." };
});

export const padraoTemaAcao = acao("ADMIN", async (fd) => {
  await definirTemaPadrao(s(fd, "id"));
  revalidatePath("/configuracoes/temas");
  return { ok: "Tema padrão alterado." };
});

export const excluirTemaAcao = acao("ADMIN", async (fd) => {
  await excluirTema(s(fd, "id"));
  revalidatePath("/configuracoes/temas");
  return { ok: "Tema excluído." };
});

/** Pedir sinal [X05]: valor (R$) ou percentual do total; abre a fatura de sinal. */
export const pedirSinalAcao = acao("ESCRITA", async (fd, u) => {
  const valor = parseBRL(s(fd, "valor"));
  const percentual = s(fd, "percentual") ? Number(s(fd, "percentual").replace(",", ".")) : null;
  if (percentual !== null && (!Number.isFinite(percentual) || percentual <= 0 || percentual > 100)) return { error: "Percentual entre 0 e 100." };
  const id = await pedirSinal(s(fd, "id"), { valor: valor && valor > 0 ? valor : null, percentual }, u.name);
  revalidatePath("/", "layout");
  redirect(docHref(await prisma.document.findUniqueOrThrow({ where: { id }, select: { id: true, type: true } }))); // spec 07: sinal de pedido é conta a pagar
});

// ---------- Link público [V22] ----------
export const criarLinkAcao = acao("ESCRITA", async (fd) => {
  await linkDoDocumento(s(fd, "id"));
  revalidatePath("/", "layout");
  return { ok: "Link público criado." };
});

export const revogarLinkAcao = acao("ESCRITA", async (fd, u) => {
  await revogarLink(s(fd, "id"), u.name);
  revalidatePath("/", "layout");
  return { ok: "Link revogado: o endereço deixou de funcionar." };
});

export const renovarLinkAcao = acao("ESCRITA", async (fd, u) => {
  await renovarLink(s(fd, "id"), u.name);
  revalidatePath("/", "layout");
  return { ok: "Link público renovado: o endereço novo vale por mais 90 dias." };
});

// ---------- Enviar por e-mail [V21] ----------
export const enviarDocumentoAcao = acao("ESCRITA", async (fd, u) => {
  await enviarDocumento(
    {
      documentId: s(fd, "id"),
      to: s(fd, "to"),
      cc: s(fd, "cc"),
      subject: z.string().max(...lim("assunto", "Assunto")).min(1, "Informe o assunto.").parse(s(fd, "subject")),
      body: String(fd.get("body") ?? ""),
      anexarPdf: fd.get("anexarPdf") === "on",
      incluirLink: fd.get("incluirLink") === "on",
    },
    u.name,
    await enderecoDoSistema(),
  );
  revalidatePath("/", "layout");
  return { ok: "E-mail na caixa de saída." };
});

// ---------- Pagamentos online: Pix [S16] (só ADMIN) ----------
export const salvarPagamentosOnline = acao("ADMIN", async (fd) => {
  const pixKeyType = s(fd, "pixKeyType");
  let pixKey = s(fd, "pixKey");
  const pixEnabled = fd.get("pixEnabled") === "on";
  if (pixKey || pixEnabled) {
    const erro = validarChavePix(pixKeyType, pixKey); // spec 04
    if (erro) return { error: erro };
    pixKey = normalizarChavePix(pixKeyType, pixKey);
  }
  const pixName = s(fd, "pixName");
  const pixCity = s(fd, "pixCity");
  if (pixEnabled && (!pixName || !pixCity)) return { error: "Informe o nome e a cidade do recebedor." };
  await prisma.$transaction(async (tx) => {
    const campos = { pixKeyType: true, pixKey: true, pixName: true, pixCity: true, pixEnabled: true } as const;
    const before = await tx.company.findFirstOrThrow({ select: campos });
    const after = await tx.company.update({ where: { id: "empresa" }, data: { pixKeyType, pixKey, pixName, pixCity, pixEnabled }, select: campos });
    await registrar(tx, { entity: "Company", entityId: "empresa", action: "UPDATE", before, after, summary: "Pagamentos online" });
  });
  revalidatePath("/", "layout");
  return { ok: "Pagamentos online salvos." };
});

// ---------- Extratos [V08] ----------
export const enviarExtratosAcao = acao("ESCRITA", async (fd, u) => {
  const ids = fd.getAll("ids").map(String).filter(Boolean);
  if (!ids.length) return { error: "Selecione pelo menos um cliente." };
  const tipo = s(fd, "tipo") === "ABERTO" ? "ABERTO" : "ATIVIDADE";
  const inicio = parseDate(s(fd, "inicio"));
  const fim = parseDate(s(fd, "fim"));
  if (!inicio || !fim) return { error: "Informe o período." };
  let enviados = 0;
  const falhas: string[] = [];
  for (const contactId of ids) {
    try {
      await enviarExtrato({ contactId, tipo, inicio, fim }, u.name);
      enviados++;
    } catch (e) {
      falhas.push(e instanceof Error ? e.message : String(e));
    }
  }
  revalidatePath("/", "layout");
  const msg = `${enviados} extrato(s) na caixa de saída.` + (falhas.length ? ` Não enviados: ${falhas.join(" · ")}` : "");
  return enviados ? { ok: msg } : { error: msg };
});

// ---------- Lembretes de cobrança [V09] (só ADMIN) ----------
export const salvarRegraLembrete = acao("ADMIN", async (fd) => {
  const data = z
    .object({
      days: z.coerce.number().int("Dias inteiros.").min(-60, "Até 60 dias antes.").max(180, "Até 180 dias depois."),
      templateKey: z.enum(["REMINDER_1", "REMINDER_2", "REMINDER_3"]),
      active: z.boolean(),
    })
    .parse({ days: s(fd, "days"), templateKey: s(fd, "templateKey"), active: fd.get("active") === "on" });
  const id = s(fd, "id");
  await prisma.$transaction(async (tx) => {
    const before = id ? await tx.reminderRule.findUniqueOrThrow({ where: { id } }) : null;
    const r = id ? await tx.reminderRule.update({ where: { id }, data }) : await tx.reminderRule.create({ data });
    await registrar(tx, { entity: "ReminderRule", entityId: r.id, action: id ? "UPDATE" : "CREATE", before, after: r });
  });
  revalidatePath("/configuracoes/lembretes");
  return { ok: "Regra salva." };
});

export const excluirRegraLembrete = acao("ADMIN", async (fd) => {
  const id = s(fd, "id");
  await prisma.$transaction(async (tx) => {
    const before = await tx.reminderRule.findUniqueOrThrow({ where: { id } });
    await tx.reminderRule.delete({ where: { id } });
    await registrar(tx, { entity: "ReminderRule", entityId: id, action: "DELETE", before });
  });
  revalidatePath("/configuracoes/lembretes");
  return { ok: "Regra excluída." };
});
