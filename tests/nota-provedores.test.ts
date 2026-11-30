import http from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { gerarDanfse, urlDanfse } from "@/lib/nota/danfse";
import {
  ErroNota,
  criarAsaasNfse,
  criarFocus,
  type Dps,
} from "@/lib/nota/provedor";

interface Requisicao {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  rawBody: string;
  body: unknown;
}

type Handler = (req: Requisicao, res: http.ServerResponse) => void | Promise<void>;

async function subirServidor(
  handler: Handler,
): Promise<{ baseUrl: string; reqs: Requisicao[]; fechar: () => Promise<void> }> {
  const reqs: Requisicao[] = [];
  const server = http.createServer(async (req, res) => {
    res.setHeader("Connection", "close");
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const rawBody = Buffer.concat(chunks).toString("utf8");
    let body: unknown = undefined;
    if (rawBody) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        body = rawBody;
      }
    }
    const registro: Requisicao = {
      method: req.method ?? "GET",
      url: req.url ?? "/",
      headers: req.headers,
      rawBody,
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
    fechar: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

function json(res: http.ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}

function dpsBase(comIbsCbs = false): Dps {
  return {
    referencia: "prumo-doc1-1",
    competencia: new Date("2026-11-01T00:00:00Z"),
    emissao: new Date("2026-11-24T15:30:00Z"),
    prestador: {
      cnpj: "12.345.678/0001-99",
      inscricaoMunicipal: "123456",
      municipioIbge: "3550308",
      simples: true,
    },
    tomador: {
      documento: "98.765.432/0001-10",
      nome: "Cliente Aurora Ltda",
      email: "fiscal@cliente.example",
      municipioIbge: "3304557",
      logradouro: "Av. Paulista, 1000",
      cep: "01310-100",
    },
    servico: {
      descricao: "Consultoria financeira mensal",
      codigoTributacaoNacional: "010701",
      codigoServicoMunicipal: "02801",
      itemListaServico: "01.07",
      aliquotaIss: 2.5,
    },
    valor: 150000, // R$ 1.500,00
    ibsCbs: comIbsCbs
      ? {
          cst: "000",
          cClassTrib: "000001",
          vCBS: 13200,
          vIBS: 1500,
          tribCalc: [{ item: 1, vCBS: 13200, vIBS: 1500 }],
        }
      : null,
  };
}

describe("Provedores de NFS-e e DANFSe (A1)", () => {
  const fechamentos: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (fechamentos.length > 0) {
      const fn = fechamentos.pop();
      if (fn) await fn();
    }
  });

  describe("Focus NFe (NFS-e Nacional)", () => {
    it("testar() trata 404 como ok autenticado e 401 como erro sem vazar token", async () => {
      const srv = await subirServidor((req, res) => {
        expect(req.headers.authorization).toBe(
          `Basic ${Buffer.from("tok_focus_segredo:").toString("base64")}`,
        );
        if (req.url?.includes("inexistente")) {
          json(res, 404, { codigo: "nao_encontrado", mensagem: "Nota não encontrada" });
          return;
        }
        json(res, 200, {});
      });
      fechamentos.push(srv.fechar);

      const focus = criarFocus(
        { ambiente: "HOMOLOGACAO", chave: "tok_focus_segredo" },
        { baseUrl: srv.baseUrl },
      );
      const ok = await focus.testar();
      expect(ok.ok).toBe(true);

      const srvErro = await subirServidor((_req, res) => {
        json(res, 401, { mensagem: "Token tok_focus_segredo inválido" });
      });
      fechamentos.push(srvErro.fechar);

      const focusErro = criarFocus(
        { ambiente: "HOMOLOGACAO", chave: "tok_focus_segredo" },
        { baseUrl: srvErro.baseUrl },
      );
      const falha = await focusErro.testar();
      expect(falha.ok).toBe(false);
      if (!falha.ok) {
        expect(falha.erro).not.toContain("tok_focus_segredo");
      }
    });

    it("emitir() envia Basic auth, ref na URL, campos da DPS e grupo IBS/CBS quando presente", async () => {
      const srv = await subirServidor((req, res) => {
        if (req.method === "POST" && req.url === "/v2/nfsen?ref=prumo-doc1-1") {
          json(res, 202, {
            ref: "prumo-doc1-1",
            status: "processando_autorizacao",
          });
          return;
        }
        json(res, 404, {});
      });
      fechamentos.push(srv.fechar);

      const focus = criarFocus(
        { ambiente: "HOMOLOGACAO", chave: "tok_123" },
        { baseUrl: srv.baseUrl },
      );

      const res = await focus.emitir(dpsBase(true));
      expect(res.status).toBe("PROCESSANDO");
      expect(srv.reqs).toHaveLength(1);
      const req = srv.reqs[0]!;
      expect(req.headers.authorization).toBe(
        `Basic ${Buffer.from("tok_123:").toString("base64")}`,
      );
      expect(req.body).toMatchObject({
        cnpj_prestador: "12345678000199",
        codigo_municipio_emissora: "3550308",
        optante_simples_nacional: true,
        cnpj_tomador: "98765432000110",
        razao_social_tomador: "Cliente Aurora Ltda",
        codigo_tributacao_nacional_iss: "010701",
        valor_servico: 1500,
        ibs_cbs: {
          cst: "000",
          c_class_trib: "000001",
          v_cbs: 132,
          v_ibs: 15,
        },
      });
    });

    it("emitir() sem IBS/CBS não envia ibs_cbs e mapeia os 4 status + baixar()", async () => {
      const srv = await subirServidor((req, res) => {
        if (req.method === "POST" && req.url === "/v2/nfsen?ref=prumo-doc1-1") {
          json(res, 200, { status: "processando_autorizacao", ref: "prumo-doc1-1" });
          return;
        }
        if (req.method === "GET" && req.url === "/v2/nfsen/prumo-doc1-1") {
          json(res, 200, {
            status: "autorizado",
            numero: "42",
            chave_nfse: "CHAVE123",
            codigo_verificacao: "VERIF",
            caminho_xml_nota_fiscal: "/arquivos/nota.xml",
            caminho_danfse: "/arquivos/nota.pdf",
          });
          return;
        }
        if (req.method === "GET" && req.url === "/v2/nfsen/prumo-doc1-err") {
          json(res, 200, {
            status: "erro_autorizacao",
            erros: [{ mensagem: "CNPJ do tomador inválido" }, { mensagem: "Código incorreto" }],
          });
          return;
        }
        if (req.method === "DELETE" && req.url === "/v2/nfsen/prumo-doc1-1") {
          json(res, 200, { status: "cancelado", numero: "42" });
          return;
        }
        if (req.method === "GET" && req.url === "/arquivos/nota.xml") {
          res.writeHead(200, { "Content-Type": "application/xml" });
          res.end("<NFSe>ok</NFSe>");
          return;
        }
        json(res, 404, {});
      });
      fechamentos.push(srv.fechar);

      const focus = criarFocus(
        { ambiente: "PRODUCAO", chave: "tok_prod" },
        { baseUrl: srv.baseUrl },
      );

      const em = await focus.emitir(dpsBase(false));
      expect(em.status).toBe("PROCESSANDO");
      expect((srv.reqs[0]!.body as Record<string, unknown>).ibs_cbs).toBeUndefined();

      const aut = await focus.consultar("prumo-doc1-1", "");
      expect(aut).toMatchObject({
        status: "AUTORIZADA",
        numero: "42",
        chaveAcesso: "CHAVE123",
        codigoVerificacao: "VERIF",
        xmlUrl: "/arquivos/nota.xml",
        pdfUrl: "/arquivos/nota.pdf",
      });

      const rej = await focus.consultar("prumo-doc1-err", "");
      expect(rej.status).toBe("REJEITADA");
      expect(rej.mensagem).toBe("CNPJ do tomador inválido · Código incorreto");

      const canc = await focus.cancelar("prumo-doc1-1", "", "Erro no preenchimento do serviço");
      expect(canc.status).toBe("CANCELADA");
      expect(srv.reqs.at(-1)?.body).toEqual({
        justificativa: "Erro no preenchimento do serviço",
      });

      const xml = await focus.baixar("/arquivos/nota.xml");
      expect(Buffer.from(xml).toString("utf8")).toBe("<NFSe>ok</NFSe>");
    });

    it("4xx vira erro permanente com mensagem; 5xx e timeout viram ErroNota temporária", async () => {
      const srv = await subirServidor(async (req, res) => {
        if (req.url?.includes("err400")) {
          json(res, 422, { erros: [{ mensagem: "Tomador sem município informado (tok_seg)" }] });
          return;
        }
        if (req.url?.includes("err500")) {
          json(res, 503, { mensagem: "Serviço indisponível" });
          return;
        }
        await new Promise((r) => setTimeout(r, 150));
        json(res, 200, {});
      });
      fechamentos.push(srv.fechar);

      const focus = criarFocus(
        { ambiente: "HOMOLOGACAO", chave: "tok_seg" },
        { baseUrl: srv.baseUrl, timeoutMs: 40 },
      );

      let e400: unknown;
      try {
        await focus.consultar("err400", "");
      } catch (e) {
        e400 = e;
      }
      expect(e400).toBeInstanceOf(ErroNota);
      expect((e400 as ErroNota).temporaria).toBe(false);
      expect((e400 as Error).message).toContain("Tomador sem município informado");
      expect((e400 as Error).message).not.toContain("tok_seg");

      let e500: unknown;
      try {
        await focus.consultar("err500", "");
      } catch (e) {
        e500 = e;
      }
      expect(e500).toBeInstanceOf(ErroNota);
      expect((e500 as ErroNota).temporaria).toBe(true);

      let eTimeout: unknown;
      try {
        await focus.consultar("lento", "");
      } catch (e) {
        eTimeout = e;
      }
      expect(eTimeout).toBeInstanceOf(ErroNota);
      expect((eTimeout as ErroNota).temporaria).toBe(true);
    });
  });

  describe("Asaas NFS-e (/v3/invoices)", () => {
    it("emitir() usa payment quando há cobrancaExternaId, autoriza e mapeia os 4 status", async () => {
      const srv = await subirServidor((req, res) => {
        expect(req.headers.access_token).toBe("asaas_chave_1");
        if (req.method === "GET" && req.url === "/v3/invoices?limit=1") {
          json(res, 200, { object: "list", data: [] });
          return;
        }
        if (req.method === "POST" && req.url === "/v3/invoices") {
          json(res, 200, { id: "inv_1", status: "SCHEDULED" });
          return;
        }
        if (req.method === "POST" && req.url === "/v3/invoices/inv_1/authorize") {
          json(res, 200, { id: "inv_1", status: "SYNCHRONIZED" });
          return;
        }
        if (req.method === "GET" && req.url === "/v3/invoices/inv_1") {
          json(res, 200, {
            id: "inv_1",
            status: "AUTHORIZED",
            number: "901",
            validationCode: "COD9",
            pdfUrl: "/v3/invoices/inv_1/pdf",
            xmlUrl: "/v3/invoices/inv_1/xml",
          });
          return;
        }
        if (req.method === "GET" && req.url === "/v3/invoices/inv_err") {
          json(res, 200, {
            id: "inv_err",
            status: "ERROR",
            statusDescription: "Serviço municipal não habilitado",
          });
          return;
        }
        if (req.method === "POST" && req.url === "/v3/invoices/inv_1/cancel") {
          json(res, 200, { id: "inv_1", status: "CANCELED" });
          return;
        }
        json(res, 404, {});
      });
      fechamentos.push(srv.fechar);

      const asaas = criarAsaasNfse(
        { ambiente: "SANDBOX", chave: "asaas_chave_1" },
        { baseUrl: srv.baseUrl },
      );

      expect(await asaas.testar()).toEqual({ ok: true, detalhe: "Autenticado no Asaas" });

      const dps = { ...dpsBase(true), cobrancaExternaId: "pay_999" };
      const em = await asaas.emitir(dps);
      expect(em.status).toBe("PROCESSANDO");
      expect(em.externoId).toBe("inv_1");

      const postCriacao = srv.reqs.find((r) => r.method === "POST" && r.url === "/v3/invoices");
      expect(postCriacao?.body).toMatchObject({
        payment: "pay_999",
        value: 1500,
        effectiveDate: "2026-11-24",
        ibsCbs: { cst: "000", cClassTrib: "000001", vCBS: 132, vIBS: 15 },
      });

      const aut = await asaas.consultar("prumo-doc1-1", "inv_1");
      expect(aut).toMatchObject({
        status: "AUTORIZADA",
        numero: "901",
        codigoVerificacao: "COD9",
        pdfUrl: "/v3/invoices/inv_1/pdf",
        xmlUrl: "/v3/invoices/inv_1/xml",
      });

      const rej = await asaas.consultar("prumo-doc1-1", "inv_err");
      expect(rej.status).toBe("REJEITADA");
      expect(rej.mensagem).toBe("Serviço municipal não habilitado");

      const canc = await asaas.cancelar("prumo-doc1-1", "inv_1", "Cancelamento a pedido do cliente");
      expect(canc.status).toBe("CANCELADA");
    });

    it("400 com errors[].description vira ErroNota permanente em português e timeout vira temporária", async () => {
      const srv = await subirServidor(async (req, res) => {
        if (req.method === "POST" && req.url === "/v3/invoices") {
          json(res, 400, {
            errors: [
              {
                code: "invalid_fiscal_info",
                description:
                  "Você precisa informar suas informações fiscais antes de emitir notas fiscais de serviço",
              },
            ],
          });
          return;
        }
        await new Promise((r) => setTimeout(r, 150));
        json(res, 200, {});
      });
      fechamentos.push(srv.fechar);

      const asaas = criarAsaasNfse(
        { ambiente: "SANDBOX", chave: "asaas_segredo" },
        { baseUrl: srv.baseUrl, timeoutMs: 40 },
      );

      let err400: unknown;
      try {
        await asaas.emitir(dpsBase(false));
      } catch (e) {
        err400 = e;
      }
      expect(err400).toBeInstanceOf(ErroNota);
      expect((err400 as ErroNota).temporaria).toBe(false);
      expect((err400 as ErroNota).status).toBe(400);
      expect((err400 as Error).message).toContain(
        "Você precisa informar suas informações fiscais",
      );
      expect((err400 as Error).message).not.toContain("asaas_segredo");

      let errTimeout: unknown;
      try {
        await asaas.consultar("ref", "inv_lento");
      } catch (e) {
        errTimeout = e;
      }
      expect(errTimeout).toBeInstanceOf(ErroNota);
      expect((errTimeout as ErroNota).temporaria).toBe(true);
    });
  });

  describe("Cliente DANFSe", () => {
    it("gerarDanfse() envia XML com stc=0 para VALIDA e stc=2 para CANCELADA", async () => {
      const srv = await subirServidor((req, res) => {
        expect(req.headers["content-type"]).toBe("application/xml");
        res.writeHead(200, { "Content-Type": "application/pdf" });
        res.end(`PDF:${req.url}:${req.rawBody}`);
      });
      fechamentos.push(srv.fechar);

      const xml = new TextEncoder().encode("<NFSe><id>1</id></NFSe>");

      const pdfValida = await gerarDanfse(srv.baseUrl, xml, "VALIDA");
      expect(Buffer.from(pdfValida).toString("utf8")).toBe(
        "PDF:/api/danfse?stc=0:<NFSe><id>1</id></NFSe>",
      );

      const pdfCancelada = await gerarDanfse(srv.baseUrl, xml, "CANCELADA");
      expect(Buffer.from(pdfCancelada).toString("utf8")).toBe(
        "PDF:/api/danfse?stc=2:<NFSe><id>1</id></NFSe>",
      );

      expect(urlDanfse({ DANFSE_URL: "http://danfse:8080" })).toBe("http://danfse:8080");
      expect(urlDanfse({})).toBe("");
    });
  });
});
