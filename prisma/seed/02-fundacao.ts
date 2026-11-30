/* Seed da spec 02 (fundação comum): modelos de e-mail, caixa de saída, rotinas, anexo de exemplo,
 * categorias de rastreio e visões salvas. Chamado por uma linha no fim de prisma/seed.ts (seed completo;
 * o --minimo dos testes não passa por aqui). Limpa as próprias tabelas antes, para poder rodar de novo.
 */
import { PDFDocument, StandardFonts } from "pdf-lib";
import { prisma } from "../../src/lib/db";
import { paraWinAnsi } from "../../src/lib/pdf-texto";
import { MODELOS_PADRAO, renderModelo, CHAVES_MODELO } from "../../src/lib/email/modelos";
import { salvarAnexo, pastaAnexos } from "../../src/lib/anexos";
import { formatBRL } from "../../src/lib/contabil/dinheiro";
import { formatDate } from "../../src/lib/contabil/datas";
import { migrarCentroDeCusto } from "../../src/lib/servicos/rastreio";
import { rm } from "node:fs/promises";
import path from "node:path";

/** Início deste processo: o que a auditoria tem de antes disso é de um seed anterior. */
const INICIO = new Date(Date.now() - process.uptime() * 1000);

async function limpar() {
  // Só os arquivos que o banco conhece; a pasta em si não é apagada.
  for (const a of await prisma.attachment.findMany({ select: { path: true } })) await rm(path.join(pastaAnexos(), a.path), { force: true });
  await prisma.$transaction([
    prisma.emailMessage.deleteMany(),
    prisma.emailTemplate.deleteMany(),
    prisma.jobRun.deleteMany(),
    prisma.attachment.deleteMany(),
    prisma.savedView.deleteMany(),
    prisma.userPreference.deleteMany(),
    prisma.trackingOption.deleteMany(),
    prisma.trackingCategory.deleteMany(),
    prisma.auditLog.deleteMany({ where: { at: { lt: INICIO } } }),
  ]);
}

async function pdfDeExemplo(titulo: string, linhas: string[]) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([420, 300]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText(paraWinAnsi(titulo), { x: 30, y: 250, size: 16, font });
  linhas.forEach((l, i) => page.drawText(paraWinAnsi(l), { x: 30, y: 215 - i * 18, size: 11, font }));
  return doc.save();
}

export async function seedFundacao() {
  await limpar();
  const empresa = await prisma.company.update({
    where: { id: "empresa" },
    data: { emailFrom: "financeiro@aurora.example", emailReplyTo: "contato@aurora.example", emailSignature: "Equipe Financeira · Aurora Serviços Digitais\n(11) 3000-0000" },
  });

  // ---------- Modelos de e-mail ----------
  for (const key of CHAVES_MODELO) await prisma.emailTemplate.create({ data: { key, ...MODELOS_PADRAO[key] } });

  // ---------- Caixa de saída ----------
  const faturas = await prisma.document.findMany({ where: { type: "INVOICE", status: "AUTHORISED" }, include: { contact: true }, orderBy: { issueDate: "asc" }, take: 3 });
  const estados = [
    { status: "SENT", error: "", sentAt: new Date(Date.now() - 3 * 86_400_000) },
    { status: "QUEUED", error: "", sentAt: null },
    { status: "FAILED", error: "Endereço recusado pelo servidor do destinatário (550).", sentAt: null },
  ] as const;
  for (const [i, f] of faturas.entries()) {
    const r = renderModelo(MODELOS_PADRAO.INVOICE, {
      contato: f.contact.name,
      numero: f.number,
      valor: formatBRL(f.amountDue),
      vencimento: formatDate(f.dueDate),
      link: `/vendas/faturas/${f.id}`,
      empresa: empresa.name,
    });
    await prisma.emailMessage.create({
      data: { to: f.contact.email || "financeiro@cliente.example", subject: r.subject, html: r.html, text: r.text, relatedType: "Document", relatedId: f.id, ...estados[i % estados.length] },
    });
  }

  // ---------- Rotinas ----------
  await prisma.jobRun.create({ data: { key: "email:enviar", lastRunAt: new Date(Date.now() - 10 * 60_000), lastStatus: "OK", lastMessage: "Envio desligado: as mensagens ficam na caixa de saída." } });

  // ---------- Anexo de exemplo (comprovante na primeira fatura em aberto) ----------
  const alvo = faturas[0];
  if (alvo) {
    const bytes = await pdfDeExemplo("Ordem de compra do cliente", [`Referente à fatura ${alvo.number}`, `Cliente: ${alvo.contact.name}`, `Valor: ${formatBRL(alvo.total)}`]);
    await salvarAnexo({ ownerType: "Document", ownerId: alvo.id, fileName: `ordem-de-compra-${alvo.number}.pdf`, bytes });
  }

  // ---------- Categorias de rastreio ----------
  const regiao = await prisma.trackingCategory.create({ data: { name: "Região", position: 1, active: true } });
  const centro = await prisma.trackingCategory.create({ data: { name: "Centro de custo", position: 2, active: true } });
  const op = async (categoryId: string, name: string, active = true) => (await prisma.trackingOption.create({ data: { categoryId, name, active } })).id;
  const regioes = [await op(regiao.id, "Sul"), await op(regiao.id, "Sudeste"), await op(regiao.id, "Nordeste")];
  await op(regiao.id, "Norte", false);
  const centros = [await op(centro.id, "Comercial"), await op(centro.id, "Operações"), await op(centro.id, "Administrativo")];
  await migrarCentroDeCusto();

  // Faturas aprovadas com região e centro de custo nas linhas e no razão, para os relatórios por categoria.
  const rastreadas = await prisma.document.findMany({ where: { type: "INVOICE", status: { in: ["AUTHORISED", "PAID"] } }, include: { lines: true }, orderBy: { number: "asc" }, take: 8 });
  for (const [i, d] of rastreadas.entries()) {
    const t = { tracking1Id: regioes[i % regioes.length], tracking2Id: centros[i % 2] };
    await prisma.documentLine.updateMany({ where: { documentId: d.id }, data: t });
    const contas = [...new Set(d.lines.map((l) => l.accountId).filter((x): x is string => !!x))];
    await prisma.journalLine.updateMany({ where: { documentId: d.id, accountId: { in: contas }, journal: { sourceType: "INVOICE" } }, data: t });
  }

  // ---------- Visões salvas ----------
  const admin = await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } });
  const fin = await prisma.user.findFirstOrThrow({ where: { role: "FINANCEIRO" } });
  await prisma.savedView.create({ data: { userId: admin.id, list: "docs:INVOICE", name: "A receber por vencimento", query: "aba=pagamento&ordem=vencimento&dir=asc", shared: true } });
  await prisma.savedView.create({ data: { userId: fin.id, list: "docs:INVOICE", name: "Maiores valores", query: "aba=todas&ordem=total&dir=desc" } });
  await prisma.savedView.create({ data: { userId: fin.id, list: "docs:BILL", name: "Contas em aberto", query: "aba=pagamento&ordem=vencimento&dir=asc", shared: true } });
  await prisma.userPreference.create({ data: { userId: fin.id, key: "colunas:docs:INVOICE", value: JSON.stringify(["referencia", "emissao", "vencimento", "devido", "enviado", "projeto"]) } });
}
