// Spec cobranca-asaas (dev-2): serviço da cobrança online, webhook, rotinas e critérios A3-A7.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { addDays, today } from "@/lib/contabil/datas";
import { saveDocument } from "@/lib/servicos/documentos";
import { rodarVencidas, rotinas } from "@/lib/agenda";
import { rotaPublica } from "@/auth.config";
import { POST as webhookPost } from "@/app/api/webhooks/asaas/route";
import { criarAsaas } from "@/lib/cobranca-online/asaas";
import type { CobrancaExterna, ProvedorCobranca } from "@/lib/cobranca-online/provedor";
import {
  cancelarCobranca,
  gerarCobranca,
  gerarPendentes,
  gerarTokenWebhook,
  lerConfigCobranca,
  processarEventos,
  salvarConfigCobranca,
} from "@/lib/cobranca-online/servico";
import { comoUsuario } from "./sessao";

let adminId = "";
let adminName = "";
let contactId = "";
let bankAccountId = "";
let bankLedgerAccountId = "";
let tarifaAccountId = "";
let seq = 0;

function provedorFalso(overrides: Partial<ProvedorCobranca> = {}): ProvedorCobranca {
  const real = criarAsaas({ ambiente: "SANDBOX", chave: "chave-falsa" });
  return {
    testar: async () => ({ ok: true, conta: "Conta Asaas Teste" }),
    buscarOuCriarCliente: async (c) => `cus_${c.referencia}`,
    criarCobranca: async (i) => ({
      externoId: `pay_${++seq}`,
      status: "PENDENTE",
      valor: i.valor,
      referencia: i.referencia,
      invoiceUrl: `https://sandbox.asaas.com/i/pay_${seq}`,
    }),
    buscarPorReferencia: async () => [],
    dadosDePagamento: async (externoId) => ({
      pixPayload: `000201pix-${externoId}`,
      pixImagem: Buffer.from("png-falso").toString("base64"),
      linhaDigitavel: `34191.09008 63571.277308 71444.640008 1 90000000010000`,
      invoiceUrl: `https://sandbox.asaas.com/i/${externoId}`,
    }),
    cancelar: async () => undefined,
    estornar: async () => undefined,
    lerEvento: (corpo) => real.lerEvento(corpo),
    ...overrides,
  };
}

async function criarFatura(valor = 10_000, extra: Record<string, unknown> = {}) {
  const id = await saveDocument(
    {
      type: "INVOICE",
      contactId,
      issueDate: today(),
      dueDate: addDays(today(), 10),
      taxMode: "NONE",
      lines: [{ description: "Serviço mensal", quantity: 1, unitPrice: valor }],
      ...extra,
    },
    "approve",
    "Teste",
  );
  return prisma.document.findUniqueOrThrow({ where: { id } });
}

beforeAll(async () => {
  const admin = (await comoUsuario("ADMIN"))!;
  adminId = admin.id;
  adminName = admin.name;

  const contato = await prisma.contact.create({
    data: {
      name: "Cliente Asaas Teste",
      isCustomer: true,
      document: "12.345.678/0001-95",
      email: "cliente@asaas.test",
    },
  });
  contactId = contato.id;

  const contaAtivo = await prisma.account.create({
    data: { code: `1.1.1.${Date.now() % 10000}`, name: "Banco Asaas Teste", type: "ASSET" },
  });
  bankLedgerAccountId = contaAtivo.id;

  const banco = await prisma.bankAccount.create({
    data: { bankName: "Asaas", agency: "0001", number: `asaas-${Date.now()}`, accountId: contaAtivo.id },
  });
  bankAccountId = banco.id;

  const despesa = await prisma.account.findFirstOrThrow({ where: { type: "EXPENSE" } });
  tarifaAccountId = despesa.id;
});

beforeEach(async () => {
  await prisma.eventoCobranca.deleteMany();
  await prisma.cobrancaOnline.deleteMany();
  await prisma.clienteCobranca.deleteMany();
  await prisma.configCobranca.deleteMany();
});

afterAll(async () => {
  await prisma.eventoCobranca.deleteMany();
  await prisma.cobrancaOnline.deleteMany();
  await prisma.clienteCobranca.deleteMany();
  await prisma.configCobranca.deleteMany();

  const docs = contactId ? await prisma.document.findMany({ where: { contactId }, select: { id: true } }) : [];
  const docIds = docs.map((d) => d.id);

  const paymentWhere = [
    ...(docIds.length > 0 ? [{ documentId: { in: docIds } }] : []),
    ...(bankAccountId ? [{ bankAccountId }] : []),
  ];
  const payments =
    paymentWhere.length > 0
      ? await prisma.payment.findMany({ where: { OR: paymentWhere }, select: { id: true, journalId: true } })
      : [];
  const paymentIds = payments.map((p) => p.id);
  const paymentJournalIds = payments.map((p) => p.journalId);

  if (paymentIds.length > 0) {
    await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
  }

  const journalOr = [
    ...(paymentJournalIds.length > 0 ? [{ id: { in: paymentJournalIds } }] : []),
    ...(docIds.length + paymentIds.length > 0 ? [{ sourceId: { in: [...docIds, ...paymentIds] } }] : []),
    ...(contactId ? [{ lines: { some: { contactId } } }] : []),
    ...(docIds.length > 0 ? [{ lines: { some: { documentId: { in: docIds } } } }] : []),
    ...(bankLedgerAccountId ? [{ lines: { some: { accountId: bankLedgerAccountId } } }] : []),
  ];
  if (journalOr.length > 0) {
    await prisma.journal.deleteMany({ where: { OR: journalOr } });
  }

  if (docIds.length > 0) {
    await prisma.document.deleteMany({ where: { id: { in: docIds } } });
  }

  if (bankAccountId) {
    await prisma.bankAccount.deleteMany({ where: { id: bankAccountId } });
  }
  if (bankLedgerAccountId) {
    await prisma.account.deleteMany({ where: { id: bankLedgerAccountId } });
  }
  if (contactId) {
    await prisma.contact.deleteMany({ where: { id: contactId } });
  }

  await prisma.$disconnect();
});

describe("A7: sem Asaas configurado, nada muda e rotinas ficam desligadas", () => {
  it("rotaPublica libera /api/webhooks/ e rotinas devolvem DESLIGADO", async () => {
    expect(rotaPublica("/api/webhooks/asaas")).toBe(true);

    const r = await rodarVencidas(
      new Date(),
      rotinas().filter((x) => x.chave === "cobranca:eventos" || x.chave === "cobranca:gerar"),
    );
    expect(r).toHaveLength(2);
    expect(r.every((item) => item.status === "DESLIGADO" && item.mensagem === "Cobrança online desligada.")).toBe(true);
  });
});

describe("A3: geração e cancelamento de cobrança pelo serviço", () => {
  it("valida configuração, gera cobrança PENDENTE sem duplicar e permite cancelar", async () => {
    await expect(
      salvarConfigCobranca(
        { ativo: true, ambiente: "SANDBOX", chave: "", automatico: false, bankAccountId, tarifaAccountId },
        { id: adminId, name: adminName },
      ),
    ).rejects.toThrow("Informe a chave da API do Asaas.");

    await salvarConfigCobranca(
      { ativo: true, ambiente: "SANDBOX", chave: "sk_test_1234", automatico: false, bankAccountId, tarifaAccountId },
      { id: adminId, name: adminName },
    );
    const cfg = await lerConfigCobranca();
    expect(cfg.ativo).toBe(true);
    expect(cfg.chaveSalva).toBe(true);

    const fatura = await criarFatura(15_000);
    const prov = provedorFalso();
    const res = await gerarCobranca(fatura.id, adminName, { provedor: prov });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const cobranca = await prisma.cobrancaOnline.findUniqueOrThrow({ where: { id: res.cobrancaId } });
    expect(cobranca.status).toBe("PENDENTE");
    expect(cobranca.pixPayload).toContain("000201pix-");
    expect(cobranca.linhaDigitavel).not.toBe("");

    const dup = await gerarCobranca(fatura.id, adminName, { provedor: prov });
    expect(dup).toEqual({ ok: false, erro: "Esta fatura já tem cobrança no Asaas." });

    const canc = await cancelarCobranca(fatura.id, adminName, { provedor: prov });
    expect(canc).toEqual({ ok: true });

    const aposCancel = await prisma.cobrancaOnline.findUniqueOrThrow({ where: { id: res.cobrancaId } });
    expect(aposCancel.status).toBe("CANCELADA");
    expect(aposCancel.vigente).toBeNull();
  });
});

describe("A4 e A5: webhook, baixa automática, tarifa e idempotência", () => {
  it("A4: PAYMENT_RECEIVED via POST /api/webhooks/asaas + cobranca:eventos baixa fatura e lança tarifa", async () => {
    await salvarConfigCobranca(
      { ativo: true, ambiente: "SANDBOX", chave: "sk_test_a4", automatico: false, bankAccountId, tarifaAccountId },
      { id: adminId, name: adminName },
    );
    const token = await gerarTokenWebhook({ id: adminId, name: adminName });

    const fatura = await criarFatura(10_000);
    const prov = provedorFalso();
    const gerada = await gerarCobranca(fatura.id, adminName, { provedor: prov });
    expect(gerada.ok).toBe(true);
    if (!gerada.ok) return;

    const cobranca = await prisma.cobrancaOnline.findUniqueOrThrow({ where: { id: gerada.cobrancaId } });

    const payload = {
      id: "evt_a4_1",
      event: "PAYMENT_RECEIVED",
      payment: {
        id: cobranca.externoId,
        value: 100,
        netValue: 98.01,
        externalReference: fatura.number,
        clientPaymentDate: "2026-11-24",
      },
    };

    const resp = await webhookPost(
      new Request("http://localhost/api/webhooks/asaas", {
        method: "POST",
        headers: { "asaas-access-token": token, "content-type": "application/json" },
        body: JSON.stringify(payload),
      }),
    );
    expect(resp.status).toBe(200);
    expect(await resp.json()).toEqual({ ok: true });

    const [rotinaRes] = await rodarVencidas(
      new Date(),
      rotinas().filter((r) => r.chave === "cobranca:eventos"),
    );
    expect(rotinaRes.status).toBe("OK");

    const faturaPaga = await prisma.document.findUniqueOrThrow({ where: { id: fatura.id } });
    expect(faturaPaga.status).toBe("PAID");
    expect(faturaPaga.amountDue).toBe(0);

    const payment = await prisma.payment.findFirstOrThrow({ where: { documentId: fatura.id } });
    expect(payment.amount).toBe(10_000);
    expect(payment.bankAccountId).toBe(bankAccountId);

    const lancamentoTarifa = await prisma.journal.findFirstOrThrow({
      where: { sourceType: "PAYMENT", sourceId: payment.id, narration: `Tarifa Asaas · ${fatura.number}` },
      include: { lines: true },
    });
    expect(lancamentoTarifa.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: tarifaAccountId, debit: 199, credit: 0 }),
        expect.objectContaining({ accountId: bankLedgerAccountId, debit: 0, credit: 199 }),
      ]),
    );
  });

  it("A5: evento repetido retorna 200 repetido e não duplica pagamento; token inválido retorna 401", async () => {
    await salvarConfigCobranca(
      { ativo: true, ambiente: "SANDBOX", chave: "sk_test_a5", automatico: false, bankAccountId, tarifaAccountId },
      { id: adminId, name: adminName },
    );
    const token = await gerarTokenWebhook({ id: adminId, name: adminName });

    const fatura = await criarFatura(5_000);
    const prov = provedorFalso();
    const gerada = await gerarCobranca(fatura.id, adminName, { provedor: prov });
    if (!gerada.ok) throw new Error(gerada.erro);
    const cobranca = await prisma.cobrancaOnline.findUniqueOrThrow({ where: { id: gerada.cobrancaId } });

    const payload = {
      id: "evt_a5_dup",
      event: "PAYMENT_RECEIVED",
      payment: { id: cobranca.externoId, value: 50, netValue: 50, externalReference: fatura.number },
    };

    const rSemToken = await webhookPost(
      new Request("http://localhost/api/webhooks/asaas", { method: "POST", body: JSON.stringify(payload) }),
    );
    expect(rSemToken.status).toBe(401);

    const rTokenErrado = await webhookPost(
      new Request("http://localhost/api/webhooks/asaas", {
        method: "POST",
        headers: { "asaas-access-token": "errado" },
        body: JSON.stringify(payload),
      }),
    );
    expect(rTokenErrado.status).toBe(401);
    expect(await prisma.eventoCobranca.count()).toBe(0);

    const r1 = await webhookPost(
      new Request("http://localhost/api/webhooks/asaas", {
        method: "POST",
        headers: { "asaas-access-token": token },
        body: JSON.stringify(payload),
      }),
    );
    expect(r1.status).toBe(200);
    expect(await r1.json()).toEqual({ ok: true });

    const r2 = await webhookPost(
      new Request("http://localhost/api/webhooks/asaas", {
        method: "POST",
        headers: { "asaas-access-token": token },
        body: JSON.stringify(payload),
      }),
    );
    expect(r2.status).toBe(200);
    expect(await r2.json()).toEqual({ ok: true, repetido: true });

    await processarEventos({ provedor: prov });
    expect(await prisma.payment.count({ where: { documentId: fatura.id } })).toBe(1);
  });
});

describe("A6: timeout na criação recupera pela referência sem duplicar", () => {
  it("servidor falso demora no POST /payments mas cria; gerarCobranca recupera via GET e faz apenas 1 POST", async () => {
    await salvarConfigCobranca(
      { ativo: true, ambiente: "SANDBOX", chave: "sk_test_a6", automatico: false, bankAccountId, tarifaAccountId },
      { id: adminId, name: adminName },
    );

    const fatura = await criarFatura(8_000);
    let postsPayments = 0;
    let criada: { id: string; externalReference: string; value: number } | null = null;

    const srv = http.createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const bodyStr = Buffer.concat(chunks).toString("utf8");
        res.setHeader("Content-Type", "application/json");

        if (req.method === "GET" && url.pathname === "/customers") {
          res.end(JSON.stringify({ data: [{ id: "cus_http_1" }] }));
          return;
        }
        if (req.method === "GET" && url.pathname === "/payments") {
          const ref = url.searchParams.get("externalReference");
          const data =
            criada && criada.externalReference === ref
              ? [{ id: criada.id, status: "PENDING", value: criada.value, externalReference: ref, invoiceUrl: "https://sandbox.asaas.com/i/pay_timeout_1" }]
              : [];
          res.end(JSON.stringify({ data }));
          return;
        }
        if (req.method === "POST" && url.pathname === "/payments") {
          postsPayments++;
          const parsed = JSON.parse(bodyStr) as { externalReference: string; value: number };
          criada = { id: "pay_timeout_1", externalReference: parsed.externalReference, value: parsed.value };
          setTimeout(() => {
            if (!res.writableEnded) {
              res.end(JSON.stringify({ id: criada!.id, status: "PENDING", value: criada!.value, externalReference: criada!.externalReference, invoiceUrl: "https://sandbox.asaas.com/i/pay_timeout_1" }));
            }
          }, 250);
          return;
        }
        if (req.method === "GET" && url.pathname === "/payments/pay_timeout_1/pixQrCode") {
          res.end(JSON.stringify({ payload: "000201timeout", encodedImage: Buffer.from("png").toString("base64") }));
          return;
        }
        if (req.method === "GET" && url.pathname === "/payments/pay_timeout_1/identificationField") {
          res.end(JSON.stringify({ identificationField: "34191090086357127730871444640008190000000008000" }));
          return;
        }
        res.statusCode = 404;
        res.end("{}");
      });
    });

    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", () => resolve()));
    try {
      const port = (srv.address() as AddressInfo).port;
      const provedor = criarAsaas({ ambiente: "SANDBOX", chave: "sk_test_a6" }, { baseUrl: `http://127.0.0.1:${port}`, timeoutMs: 80 });

      const res = await gerarCobranca(fatura.id, adminName, { provedor });
      expect(res.ok).toBe(true);
      expect(postsPayments).toBe(1);

      const cobranca = await prisma.cobrancaOnline.findUniqueOrThrow({ where: { vigente: fatura.id } });
      expect(cobranca.status).toBe("PENDENTE");
      expect(cobranca.externoId).toBe("pay_timeout_1");
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });
});

describe("gerarPendentes automático", () => {
  it("gera cobranças para faturas aprovadas após ativadoEm quando automático está ligado", async () => {
    await salvarConfigCobranca(
      { ativo: true, ambiente: "SANDBOX", chave: "sk_test_auto", automatico: true, bankAccountId, tarifaAccountId },
      { id: adminId, name: adminName },
    );
    const fatura = await criarFatura(12_000);
    const prov = provedorFalso({
      criarCobranca: async (i): Promise<CobrancaExterna> => ({
        externoId: `pay_auto_${++seq}`,
        status: "PENDENTE",
        valor: i.valor,
        referencia: i.referencia,
        invoiceUrl: `https://sandbox.asaas.com/i/pay_auto_${seq}`,
      }),
    });

    const r = await gerarPendentes({ provedor: prov });
    expect(r).toEqual({ geradas: 1, erros: 0 });
    const c = await prisma.cobrancaOnline.findUniqueOrThrow({ where: { vigente: fatura.id } });
    expect(c.status).toBe("PENDENTE");
  });
});
