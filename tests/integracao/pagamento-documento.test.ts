// Critérios A3 e A7 (cobranca-asaas): pagamentoDoDocumento, PDF e página pública com Asaas ou Pix estático.
import QRCode from "qrcode";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { addDays, today } from "@/lib/contabil/datas";
import { saveDocument } from "@/lib/servicos/documentos";
import { linkDoDocumento } from "@/lib/servicos/link-publico";
import { pagamentoDoDocumento } from "@/lib/documentos/pagamento-documento";
import { dadosPdf, pdfDoDocumento } from "@/lib/documentos/pdf";
import DocumentoPublico from "@/app/p/[token]/page";
import { comoUsuario } from "./sessao";

type CobrancaDelegate = {
  create(args: { data: Record<string, unknown> }): Promise<{ id: string }>;
  deleteMany(args: { where: { documentId: string } }): Promise<unknown>;
};
const cobrancaOnline = () => (prisma as unknown as { cobrancaOnline: CobrancaDelegate }).cobrancaOnline;

let companyId = "";
let pixEstAntes: { pixEnabled: boolean; pixKey: string; pixName: string; pixCity: string } = {
  pixEnabled: false,
  pixKey: "",
  pixName: "",
  pixCity: "",
};
const docsCriados: string[] = [];

beforeAll(async () => {
  await comoUsuario("FINANCEIRO");
  const c = await prisma.company.findFirstOrThrow();
  companyId = c.id;
  pixEstAntes = { pixEnabled: c.pixEnabled, pixKey: c.pixKey, pixName: c.pixName, pixCity: c.pixCity };
  await prisma.company.update({
    where: { id: companyId },
    data: { pixEnabled: true, pixKey: "12345678000199", pixName: "Aurora Ltda", pixCity: "Sao Paulo" },
  });
});

afterAll(async () => {
  for (const documentId of docsCriados) {
    await cobrancaOnline().deleteMany({ where: { documentId } });
  }
  await prisma.company.update({ where: { id: companyId }, data: pixEstAntes });
  await prisma.$disconnect();
});

async function novaFatura(valor = 25_000) {
  const contact = await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } });
  const id = await saveDocument(
    {
      type: "INVOICE",
      contactId: contact.id,
      issueDate: today(),
      dueDate: addDays(today(), 10),
      taxMode: "NONE",
      lines: [{ description: "Consultoria Asaas", quantity: 1, unitPrice: valor }],
    },
    "approve",
    "Teste",
  );
  docsCriados.push(id);
  return prisma.document.findUniqueOrThrow({ where: { id } });
}

describe("Pagamento do documento (A3 e A7)", () => {
  it("A7: sem cobrança Asaas vigente, devolve o Pix estático no pagamentoDoDocumento, no PDF e na página pública", async () => {
    const doc = await novaFatura();
    const pag = await pagamentoDoDocumento(doc);
    expect(pag?.tipo).toBe("PIX");
    if (pag?.tipo !== "PIX") throw new Error("Esperado PIX");
    expect(pag.payload).toContain("12345678000199");
    expect(pag.png.byteLength).toBeGreaterThan(0);

    const dados = await dadosPdf(doc.id);
    expect(dados?.pix?.payload).toBe(pag.payload);
    expect(dados?.boletoAviso).toBeUndefined();

    const { token } = await linkDoDocumento(doc.id);
    const html = renderToStaticMarkup(await DocumentoPublico({ params: Promise.resolve({ token }) }));
    expect(html).toContain(pag.payload);
    expect(html).not.toContain("Pagar pelo Asaas");
  });

  it("A3: com cobrança Asaas PENDENTE ou VENCIDA, PDF e página pública mostram Pix e linha digitável do Asaas no lugar do Pix estático", async () => {
    const doc = await novaFatura();
    const pixAsaas = "00020101021226830014br.gov.bcb.pix2561asaas.example/pix/asaas-123";
    const linha = "23793.38128 60000.000003 00000.000400 1 99990000025000";
    const invoiceUrl = "https://sandbox.asaas.com/i/pay_123";
    const pngBase64 = (await QRCode.toBuffer(pixAsaas, { type: "png", width: 200 })).toString("base64");

    await cobrancaOnline().create({
      data: {
        documentId: doc.id,
        vigente: doc.id,
        provedor: "ASAAS",
        externoId: `pay_${doc.id}`,
        referencia: doc.number,
        valor: doc.amountDue,
        vencimento: doc.dueDate ?? today(),
        status: "PENDENTE",
        pixPayload: pixAsaas,
        pixImagem: pngBase64,
        linhaDigitavel: linha,
        invoiceUrl,
      },
    });

    const pag = await pagamentoDoDocumento(doc);
    expect(pag?.tipo).toBe("ASAAS");
    if (pag?.tipo !== "ASAAS") throw new Error("Esperado ASAAS");
    expect(pag.pixPayload).toBe(pixAsaas);
    expect(pag.linhaDigitavel).toBe(linha);
    expect(pag.invoiceUrl).toBe(invoiceUrl);
    expect(pag.png).not.toBeNull();

    const dados = await dadosPdf(doc.id);
    expect(dados?.pix?.payload).toBe(pixAsaas);
    expect(dados?.pix?.payload).not.toContain("12345678000199");
    expect(dados?.boleto).toBeNull();
    expect(dados?.boletoAviso).toBe(`Boleto: ${linha}`);

    const pdfBytes = await pdfDoDocumento(doc.id);
    expect(Buffer.from(pdfBytes.slice(0, 5)).toString("ascii")).toBe("%PDF-");

    const { token } = await linkDoDocumento(doc.id);
    const html = renderToStaticMarkup(await DocumentoPublico({ params: Promise.resolve({ token }) }));
    expect(html).toContain(pixAsaas);
    expect(html).toContain(`Boleto: ${linha}`);
    expect(html).toContain("Pagar pelo Asaas");
    expect(html).toContain(invoiceUrl);
    expect(html).not.toContain("12345678000199");
  });
});
