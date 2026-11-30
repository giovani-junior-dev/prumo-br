import http from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { criarAsaas } from "@/lib/cobranca-online/asaas";
import { ErroProvedor, TempoEsgotado } from "@/lib/cobranca-online/provedor";

interface Requisicao {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: unknown;
}

type Handler = (req: Requisicao, res: http.ServerResponse) => void | Promise<void>;

async function subirServidor(handler: Handler): Promise<{ baseUrl: string; reqs: Requisicao[]; fechar: () => Promise<void> }> {
  const reqs: Requisicao[] = [];
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const raw = Buffer.concat(chunks).toString("utf8");
    let body: unknown = undefined;
    if (raw) {
      try {
        body = JSON.parse(raw);
      } catch {
        body = raw;
      }
    }
    const registro: Requisicao = {
      method: req.method ?? "GET",
      url: req.url ?? "/",
      headers: req.headers,
      body,
    };
    reqs.push(registro);
    await handler(registro, res);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Endereço inválido");
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    reqs,
    fechar: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function json(res: http.ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}

describe("Asaas v3 (A1)", () => {
  const fechamentos: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (fechamentos.length > 0) {
      const fn = fechamentos.pop();
      if (fn) await fn();
    }
  });

  it("testar() envia GET /myAccount com cabeçalhos e retorna nome da conta", async () => {
    const srv = await subirServidor((req, res) => {
      if (req.method === "GET" && req.url === "/myAccount") {
        json(res, 200, { name: "Empresa Aurora", email: "financeiro@aurora.example" });
        return;
      }
      json(res, 404, {});
    });
    fechamentos.push(srv.fechar);

    const asaas = criarAsaas({ ambiente: "SANDBOX", chave: "sk_segredo_123" }, { baseUrl: srv.baseUrl });
    const res = await asaas.testar();

    expect(res).toEqual({ ok: true, conta: "Empresa Aurora" });
    expect(srv.reqs).toHaveLength(1);
    expect(srv.reqs[0].headers["access_token"]).toBe("sk_segredo_123");
    expect(srv.reqs[0].headers["user-agent"]).toBe("Prumo");
    expect(srv.reqs[0].headers["content-type"]).toBe("application/json");
  });

  it("buscarOuCriarCliente() não cria quando GET /customers acha por cpfCnpj", async () => {
    const srv = await subirServidor((req, res) => {
      if (req.method === "GET" && req.url === "/customers?cpfCnpj=12345678000199") {
        json(res, 200, { data: [{ id: "cus_existente" }] });
        return;
      }
      json(res, 500, { errors: [{ description: "não deveria criar" }] });
    });
    fechamentos.push(srv.fechar);

    const asaas = criarAsaas({ ambiente: "SANDBOX", chave: "sk_1" }, { baseUrl: srv.baseUrl });
    const id = await asaas.buscarOuCriarCliente({
      nome: "Cliente A",
      documento: "12.345.678/0001-99",
      email: "a@example.com",
      referencia: "cnt_1",
    });

    expect(id).toBe("cus_existente");
    expect(srv.reqs.map((r) => `${r.method} ${r.url}`)).toEqual(["GET /customers?cpfCnpj=12345678000199"]);
  });

  it("buscarOuCriarCliente() cria via POST /customers quando GET não acha ou sem documento", async () => {
    const srv = await subirServidor((req, res) => {
      if (req.method === "GET" && req.url === "/customers?cpfCnpj=11122233344") {
        json(res, 200, { data: [] });
        return;
      }
      if (req.method === "POST" && req.url === "/customers") {
        json(res, 200, { id: "cus_novo" });
        return;
      }
      json(res, 404, {});
    });
    fechamentos.push(srv.fechar);

    const asaas = criarAsaas({ ambiente: "SANDBOX", chave: "sk_1" }, { baseUrl: srv.baseUrl });
    const id1 = await asaas.buscarOuCriarCliente({
      nome: "Cliente B",
      documento: "111.222.333-44",
      email: "b@example.com",
      referencia: "cnt_2",
    });
    expect(id1).toBe("cus_novo");
    expect(srv.reqs[1].body).toEqual({
      name: "Cliente B",
      cpfCnpj: "11122233344",
      email: "b@example.com",
      externalReference: "cnt_2",
    });

    const id2 = await asaas.buscarOuCriarCliente({
      nome: "Cliente Sem Doc",
      documento: "",
      email: "c@example.com",
      referencia: "cnt_3",
    });
    expect(id2).toBe("cus_novo");
    expect(srv.reqs).toHaveLength(3);
    expect(srv.reqs[2].method).toBe("POST");
    expect(srv.reqs[2].url).toBe("/customers");
  });

  it("criarCobranca(), buscarPorReferencia(), dadosDePagamento(), cancelar() e estornar()", async () => {
    const srv = await subirServidor((req, res) => {
      if (req.method === "POST" && req.url === "/payments") {
        json(res, 200, {
          id: "pay_123",
          status: "PENDING",
          value: 150.5,
          externalReference: "FAT-001",
          invoiceUrl: "https://sandbox.asaas.com/i/pay_123",
        });
        return;
      }
      if (req.method === "GET" && req.url === "/payments?externalReference=FAT-001") {
        json(res, 200, {
          data: [
            {
              id: "pay_123",
              status: "OVERDUE",
              value: 150.5,
              externalReference: "FAT-001",
              invoiceUrl: "https://sandbox.asaas.com/i/pay_123",
            },
            {
              id: "pay_del",
              status: "PENDING",
              deleted: true,
              value: 10,
              externalReference: "FAT-001",
              invoiceUrl: "",
            },
          ],
        });
        return;
      }
      if (req.method === "GET" && req.url === "/payments/pay_123") {
        json(res, 200, { id: "pay_123", invoiceUrl: "https://sandbox.asaas.com/i/pay_123" });
        return;
      }
      if (req.method === "GET" && req.url === "/payments/pay_123/pixQrCode") {
        json(res, 200, { payload: "000201pix", encodedImage: "base64png" });
        return;
      }
      if (req.method === "GET" && req.url === "/payments/pay_123/identificationField") {
        json(res, 404, { errors: [{ description: "boleto indisponível" }] });
        return;
      }
      if (req.method === "DELETE" && req.url === "/payments/pay_123") {
        json(res, 200, { deleted: true, id: "pay_123" });
        return;
      }
      if (req.method === "POST" && req.url === "/payments/pay_123/refund") {
        json(res, 200, { id: "pay_123", status: "REFUNDED" });
        return;
      }
      json(res, 404, {});
    });
    fechamentos.push(srv.fechar);

    const asaas = criarAsaas({ ambiente: "SANDBOX", chave: "sk_1" }, { baseUrl: srv.baseUrl });

    const criada = await asaas.criarCobranca({
      clienteId: "cus_1",
      valor: 15050,
      vencimento: new Date("2026-12-10T00:00:00.000Z"),
      descricao: "Fatura FAT-001",
      referencia: "FAT-001",
    });
    expect(criada).toEqual({
      externoId: "pay_123",
      status: "PENDENTE",
      valor: 15050,
      referencia: "FAT-001",
      invoiceUrl: "https://sandbox.asaas.com/i/pay_123",
    });
    expect(srv.reqs[0].body).toEqual({
      customer: "cus_1",
      billingType: "UNDEFINED",
      value: 150.5,
      dueDate: "2026-12-10",
      description: "Fatura FAT-001",
      externalReference: "FAT-001",
    });

    const encontradas = await asaas.buscarPorReferencia("FAT-001");
    expect(encontradas).toEqual([
      {
        externoId: "pay_123",
        status: "VENCIDA",
        valor: 15050,
        referencia: "FAT-001",
        invoiceUrl: "https://sandbox.asaas.com/i/pay_123",
      },
      {
        externoId: "pay_del",
        status: "CANCELADA",
        valor: 1000,
        referencia: "FAT-001",
        invoiceUrl: "",
      },
    ]);

    const dados = await asaas.dadosDePagamento("pay_123");
    expect(dados).toEqual({
      pixPayload: "000201pix",
      pixImagem: "base64png",
      linhaDigitavel: "",
      invoiceUrl: "https://sandbox.asaas.com/i/pay_123",
    });

    await asaas.cancelar("pay_123");
    await asaas.estornar("pay_123");
    expect(srv.reqs.slice(-2).map((r) => `${r.method} ${r.url}`)).toEqual([
      "DELETE /payments/pay_123",
      "POST /payments/pay_123/refund",
    ]);
  });

  it("timeout vira TempoEsgotado (temporária)", async () => {
    const srv = await subirServidor((_req, res) => {
      setTimeout(() => {
        if (!res.writableEnded) json(res, 200, { name: "Lento" });
      }, 300);
    });
    fechamentos.push(srv.fechar);

    const asaas = criarAsaas({ ambiente: "SANDBOX", chave: "sk_1" }, { baseUrl: srv.baseUrl, timeoutMs: 40 });
    await expect(asaas.buscarPorReferencia("FAT-1")).rejects.toSatisfy(
      (err: unknown) => err instanceof TempoEsgotado && err instanceof ErroProvedor && err.temporaria === true,
    );
  });

  it("401 vira erro permanente, 500 vira temporário, e a chave nunca aparece em erro", async () => {
    const chaveSecreta = "sk_super_secreta_999";
    const srv = await subirServidor((req, res) => {
      if (req.url === "/customers?cpfCnpj=12345678909") {
        json(res, 401, { errors: [{ description: `Token inválido: ${chaveSecreta}` }] });
        return;
      }
      json(res, 500, { errors: [{ description: "Erro interno no Asaas" }] });
    });
    fechamentos.push(srv.fechar);

    const asaas = criarAsaas({ ambiente: "SANDBOX", chave: chaveSecreta }, { baseUrl: srv.baseUrl });

    let erro401: unknown;
    try {
      await asaas.buscarOuCriarCliente({ nome: "A", documento: "12345678909", email: "", referencia: "1" });
    } catch (e) {
      erro401 = e;
    }
    expect(erro401).toBeInstanceOf(ErroProvedor);
    expect((erro401 as ErroProvedor).temporaria).toBe(false);
    expect((erro401 as ErroProvedor).status).toBe(401);
    expect((erro401 as Error).message).toMatch(/^Asaas respondeu 401:/);
    expect((erro401 as Error).message).not.toContain(chaveSecreta);

    let erro500: unknown;
    try {
      await asaas.buscarPorReferencia("FAT-1");
    } catch (e) {
      erro500 = e;
    }
    expect(erro500).toBeInstanceOf(ErroProvedor);
    expect((erro500 as ErroProvedor).temporaria).toBe(true);
    expect((erro500 as ErroProvedor).status).toBe(500);
    expect((erro500 as Error).message).toBe("Asaas respondeu 500: Erro interno no Asaas");
  });

  it("lerEvento() cobre os 5 tipos e rejeita corpo inválido", () => {
    const asaas = criarAsaas({ ambiente: "SANDBOX", chave: "sk_1" });

    expect(asaas.lerEvento(null)).toBeNull();
    expect(asaas.lerEvento({ id: "evt_1" })).toBeNull();
    expect(asaas.lerEvento({ event: "PAYMENT_RECEIVED", payment: { id: "pay_1" } })).toBeNull();

    const recebida = asaas.lerEvento({
      id: "evt_1",
      event: "PAYMENT_RECEIVED",
      payment: {
        id: "pay_1",
        value: 100.0,
        netValue: 98.01,
        externalReference: "FAT-10",
        paymentDate: "2026-11-20",
        clientPaymentDate: "2026-11-21",
      },
    });
    expect(recebida).toEqual({
      eventoId: "evt_1",
      tipo: "RECEBIDA",
      tipoOriginal: "PAYMENT_RECEIVED",
      externoId: "pay_1",
      referencia: "FAT-10",
      valor: 10000,
      valorLiquido: 9801,
      pagoEm: new Date("2026-11-21"),
    });

    expect(
      asaas.lerEvento({
        id: "evt_2",
        event: "PAYMENT_CONFIRMED",
        payment: { id: "pay_2", value: 50, netValue: 50, externalReference: "FAT-11", paymentDate: "2026-11-22" },
      })?.tipo,
    ).toBe("RECEBIDA");

    expect(
      asaas.lerEvento({
        id: "evt_3",
        event: "PAYMENT_OVERDUE",
        payment: { id: "pay_3", value: 50, externalReference: "FAT-12" },
      })?.tipo,
    ).toBe("VENCIDA");

    expect(
      asaas.lerEvento({
        id: "evt_4",
        event: "PAYMENT_REFUNDED",
        payment: { id: "pay_4", value: 50, externalReference: "FAT-13" },
      })?.tipo,
    ).toBe("ESTORNADA");

    expect(
      asaas.lerEvento({
        id: "evt_5",
        event: "PAYMENT_DELETED",
        payment: { id: "pay_5", value: 50, externalReference: "FAT-14" },
      })?.tipo,
    ).toBe("CANCELADA");

    expect(
      asaas.lerEvento({
        id: "evt_6",
        event: "PAYMENT_CREATED",
        payment: { id: "pay_6", value: 50, externalReference: "FAT-15" },
      })?.tipo,
    ).toBe("OUTRO");
  });

  it("dadosDePagamento() deixa invoiceUrl vazio sem lançar quando GET /payments/:id responde 404", async () => {
    const fetchMock: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/payments/pay_404")) {
        return new Response(JSON.stringify({ errors: [{ description: "não encontrado" }] }), { status: 404 });
      }
      if (url.endsWith("/payments/pay_404/pixQrCode")) {
        return new Response(JSON.stringify({ payload: "000201pix", encodedImage: "imgbase64" }), { status: 200 });
      }
      if (url.endsWith("/payments/pay_404/identificationField")) {
        return new Response(JSON.stringify({ identificationField: "34191.09008" }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    };

    const asaas = criarAsaas({ ambiente: "SANDBOX", chave: "sk_1" }, { fetch: fetchMock });
    const dados = await asaas.dadosDePagamento("pay_404");

    expect(dados).toEqual({
      pixPayload: "000201pix",
      pixImagem: "imgbase64",
      linhaDigitavel: "34191.09008",
      invoiceUrl: "",
    });
  });
});
