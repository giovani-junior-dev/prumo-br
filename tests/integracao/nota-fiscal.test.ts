// Spec nfse-emissao (dev-2): serviço da NFS-e, rotina nota:consultar, anexos, e-mail e critérios A3-A9.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { addDays, today } from "@/lib/contabil/datas";
import { saveDocument } from "@/lib/servicos/documentos";
import { enviarDocumentoPadrao } from "@/lib/servicos/cobranca";
import { rodarVencidas, rotinas } from "@/lib/agenda";
import { validarAnexo } from "@/lib/anexos";
import { ErroNota, type Dps, type ProvedorNota, type SituacaoNota } from "@/lib/nota/provedor";
import {
  anexosDaNota,
  atualizarNota,
  cancelarNota,
  consultarPendentes,
  emitirNota,
  lerConfigNota,
  montarDps,
  salvarConfigNota,
} from "@/lib/nota/servico";
import { comoUsuario } from "./sessao";

const pastaAnexosTeste = mkdtempSync(path.join(tmpdir(), "prumo-nfse-"));

let adminId = "";
let adminName = "";
let contactId = "";
let itemReformaId = "";
let empresaOriginal: { cnpj: string; municipioIbge: string; reformaAtiva: boolean; reformaRegime: string } | null = null;
let danfseUrlAnterior: string | undefined;
let seq = 0;

function situacaoBase(overrides: Partial<SituacaoNota> = {}): SituacaoNota {
  return {
    status: "PROCESSANDO",
    externoId: `ext_${++seq}`,
    numero: "",
    chaveAcesso: "",
    codigoVerificacao: "",
    mensagem: "",
    xmlUrl: "",
    pdfUrl: "",
    ...overrides,
  };
}

function provedorFalso(overrides: Partial<ProvedorNota> = {}): ProvedorNota {
  return {
    testar: async () => ({ ok: true, detalhe: "Focus NFe Homologação" }),
    emitir: async () => situacaoBase({ status: "PROCESSANDO" }),
    consultar: async (_ref, externoId) =>
      situacaoBase({
        status: "AUTORIZADA",
        externoId,
        numero: "20260001",
        chaveAcesso: "35503082212345678000195000000000000126110000000001",
        codigoVerificacao: "ABCD-1234",
        xmlUrl: "https://falso.local/nfse.xml",
        pdfUrl: "https://falso.local/nfse.pdf",
      }),
    cancelar: async (_ref, externoId) =>
      situacaoBase({
        status: "CANCELADA",
        externoId,
        numero: "20260001",
      }),
    baixar: async (url) => {
      if (url.endsWith(".xml")) return Buffer.from("<NFSe><infNFSe><nNFSe>20260001</nNFSe></infNFSe></NFSe>");
      return Buffer.from("%PDF-1.4\n% DANFSe falsa\n");
    },
    ...overrides,
  };
}

async function criarFatura(valor = 15_000, extra: Record<string, unknown> = {}) {
  const id = await saveDocument(
    {
      type: "INVOICE",
      contactId,
      issueDate: today(),
      dueDate: addDays(today(), 10),
      taxMode: "NONE",
      lines: [{ description: "Consultoria em TI", quantity: 1, unitPrice: valor }],
      ...extra,
    },
    "approve",
    "Teste NFS-e",
  );
  return prisma.document.findUniqueOrThrow({ where: { id } });
}

beforeAll(async () => {
  process.env.STORAGE_DIR = pastaAnexosTeste;
  danfseUrlAnterior = process.env.DANFSE_URL;

  const admin = (await comoUsuario("ADMIN"))!;
  adminId = admin.id;
  adminName = admin.name;

  const empresa = await prisma.company.findFirstOrThrow();
  empresaOriginal = {
    cnpj: empresa.cnpj,
    municipioIbge: empresa.municipioIbge,
    reformaAtiva: empresa.reformaAtiva,
    reformaRegime: empresa.reformaRegime,
  };
  await prisma.company.update({
    where: { id: empresa.id },
    data: { cnpj: "11.222.333/0001-81", municipioIbge: "3550308", reformaRegime: "REGULAR" },
  });

  const contato = await prisma.contact.create({
    data: {
      name: "Tomador Teste NFS-e",
      isCustomer: true,
      document: "98.765.432/0001-10",
      municipioIbge: "3550308",
      email: "tomador@nfse.test",
      billingStreet: "Av. Paulista, 1000",
      billingZip: "01310-100",
    },
  });
  contactId = contato.id;

  const receita = await prisma.account.findFirstOrThrow({ where: { type: "REVENUE" } });
  const item = await prisma.item.create({
    data: {
      code: `SERV-NFSE-${Date.now()}`,
      name: "Serviço Tributado D5",
      description: "Serviço de desenvolvimento",
      salePrice: 10_000,
      salesAccountId: receita.id,
      nbs: "115021000",
      cstIbsCbs: "000",
      cClassTrib: "000001",
    },
  });
  itemReformaId = item.id;
});

beforeEach(async () => {
  delete process.env.DANFSE_URL;
  await prisma.emailMessage.deleteMany();
  await prisma.notaFiscal.deleteMany();
  await prisma.configNota.deleteMany();
  await prisma.company.update({
    where: { id: "empresa" },
    data: { cnpj: "11.222.333/0001-81", municipioIbge: "3550308", reformaRegime: "REGULAR" },
  });
});

afterAll(async () => {
  if (danfseUrlAnterior === undefined) delete process.env.DANFSE_URL;
  else process.env.DANFSE_URL = danfseUrlAnterior;

  await prisma.emailMessage.deleteMany();
  await prisma.notaFiscal.deleteMany();
  await prisma.configNota.deleteMany();
  await prisma.attachment.deleteMany({ where: { ownerType: "NotaFiscal" } });

  const docs = contactId ? await prisma.document.findMany({ where: { contactId }, select: { id: true } }) : [];
  const docIds = docs.map((d) => d.id);
  if (docIds.length > 0) {
    await prisma.history.deleteMany({ where: { documentId: { in: docIds } } });
    await prisma.journal.deleteMany({
      where: {
        OR: [{ sourceId: { in: docIds } }, { lines: { some: { documentId: { in: docIds } } } }],
      },
    });
    await prisma.document.deleteMany({ where: { id: { in: docIds } } });
  }
  if (itemReformaId) await prisma.item.deleteMany({ where: { id: itemReformaId } });
  if (contactId) await prisma.contact.deleteMany({ where: { id: contactId } });
  if (empresaOriginal) {
    await prisma.company.update({ where: { id: "empresa" }, data: empresaOriginal });
  }

  delete process.env.STORAGE_DIR;
  rmSync(pastaAnexosTeste, { recursive: true, force: true });
  await prisma.$disconnect();
});

describe("NFS-e serviço e integração (A3-A9)", () => {
  it("anexos.ts aceita xml/pdf até 5 MB para NotaFiscal e recusa outros tipos", () => {
    expect(validarAnexo("nota.xml", 1024, "NotaFiscal")).toBe("application/xml");
    expect(validarAnexo("danfse.pdf", 1024, "NotaFiscal")).toBe("application/pdf");
    expect(() => validarAnexo("exe.exe", 100, "NotaFiscal")).toThrow(/XML ou PDF/);
    expect(() => validarAnexo("grande.pdf", 6 * 1024 * 1024, "NotaFiscal")).toThrow(/XML ou PDF/);
  });

  it("validação de salvarConfigNota e máscara na auditoria", async () => {
    await expect(
      salvarConfigNota({ provedor: "OUTRO" }, { id: adminId, name: adminName }),
    ).rejects.toThrow("Escolha o provedor.");

    await expect(
      salvarConfigNota({ provedor: "FOCUS", ambiente: "HOMOLOGACAO", chave: "", codigoTributacaoNacional: "010701" }, { id: adminId, name: adminName }),
    ).rejects.toThrow("Informe o token da Focus NFe.");

    await expect(
      salvarConfigNota({ provedor: "ASAAS", ambiente: "HOMOLOGACAO", codigoTributacaoNacional: "010701" }, { id: adminId, name: adminName }),
    ).rejects.toThrow("Configure primeiro a conta Asaas em Pagamentos online.");

    await expect(
      salvarConfigNota({ provedor: "FOCUS", ambiente: "HOMOLOGACAO", chave: "tok-123456", codigoTributacaoNacional: "123" }, { id: adminId, name: adminName }),
    ).rejects.toThrow("Informe o código de tributação nacional (6 dígitos).");

    await salvarConfigNota(
      { provedor: "FOCUS", ambiente: "HOMOLOGACAO", chave: "tok-secreto-9999", codigoTributacaoNacional: "010701" },
      { id: adminId, name: adminName },
    );
    const cfg = await lerConfigNota();
    expect(cfg.provedor).toBe("FOCUS");
    expect(cfg.chaveSalva).toBe(true);
    expect(cfg.codigoTributacaoNacional).toBe("010701");

    // Token vazio mantém o salvo
    await salvarConfigNota(
      { provedor: "FOCUS", ambiente: "PRODUCAO", chave: "", codigoTributacaoNacional: "010701" },
      { id: adminId, name: adminName },
    );
    const raw = await prisma.configNota.findUniqueOrThrow({ where: { id: "unica" } });
    expect(raw.chave).toBe("tok-secreto-9999");
    expect(raw.ambiente).toBe("PRODUCAO");
  });

  it("A3: emite nota, fica PROCESSANDO, consultarPendentes autoriza e salva XML/PDF como anexos", async () => {
    await salvarConfigNota(
      { provedor: "FOCUS", ambiente: "HOMOLOGACAO", chave: "tok-a3", codigoTributacaoNacional: "010701" },
      { id: adminId, name: adminName },
    );
    const fatura = await criarFatura();
    const provedor = provedorFalso();

    const res = await emitirNota(fatura.id, { id: adminId, name: adminName }, { provedor });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const notaAntes = await prisma.notaFiscal.findUniqueOrThrow({ where: { id: res.notaId } });
    expect(notaAntes.status).toBe("PROCESSANDO");
    expect(notaAntes.referencia).toBe(`prumo-${fatura.id}-1`);

    // Impede segunda emissão enquanto vigente
    const dup = await emitirNota(fatura.id, { id: adminId, name: adminName }, { provedor });
    expect(dup).toEqual({ ok: false, erro: "Esta fatura já tem NFS-e." });

    // Simula nota criada há mais de 30s para a rotina consultarPendentes pegar
    await prisma.notaFiscal.update({
      where: { id: res.notaId },
      data: { createdAt: new Date(Date.now() - 60_000) },
    });

    const cons = await consultarPendentes({ provedor });
    expect(cons).toEqual({ atualizadas: 1, erros: 0 });

    const notaDepois = await prisma.notaFiscal.findUniqueOrThrow({ where: { id: res.notaId } });
    expect(notaDepois.status).toBe("AUTORIZADA");
    expect(notaDepois.numero).toBe("20260001");
    expect(notaDepois.xmlAnexoId).toBeTruthy();
    expect(notaDepois.pdfAnexoId).toBeTruthy();
    expect(notaDepois.pdfDoProvedor).toBe(true);

    const anexos = await anexosDaNota(fatura.id);
    expect(anexos).toEqual([notaDepois.xmlAnexoId, notaDepois.pdfAnexoId]);

    const hist = await prisma.history.findMany({ where: { documentId: fatura.id }, orderBy: { at: "asc" } });
    expect(hist.some((h) => h.action === "NFS-e enviada")).toBe(true);
    expect(hist.some((h) => h.action === "NFS-e autorizada nº 20260001")).toBe(true);
  });

  it("A4: rejeição do provedor não muda a fatura e libera vigente para nova tentativa", async () => {
    await salvarConfigNota(
      { provedor: "FOCUS", ambiente: "HOMOLOGACAO", chave: "tok-a4", codigoTributacaoNacional: "010701" },
      { id: adminId, name: adminName },
    );
    const fatura = await criarFatura(25_000);
    const provedorRejeita = provedorFalso({
      emitir: async () => situacaoBase({ status: "REJEITADA", mensagem: "CNPJ do tomador inválido" }),
    });

    const res = await emitirNota(fatura.id, { id: adminId, name: adminName }, { provedor: provedorRejeita });
    expect(res).toEqual({ ok: false, erro: "CNPJ do tomador inválido" });

    const nota = await prisma.notaFiscal.findFirstOrThrow({ where: { documentId: fatura.id } });
    expect(nota.status).toBe("REJEITADA");
    expect(nota.vigente).toBeNull();
    expect(nota.mensagem).toBe("CNPJ do tomador inválido");

    const faturaDepois = await prisma.document.findUniqueOrThrow({ where: { id: fatura.id } });
    expect(faturaDepois.status).toBe("AUTHORISED");
    expect(faturaDepois.total).toBe(25_000);

    // Pode tentar emitir de novo (referência -2)
    const res2 = await emitirNota(fatura.id, { id: adminId, name: adminName }, { provedor: provedorFalso() });
    expect(res2.ok).toBe(true);
    if (res2.ok) {
      const nota2 = await prisma.notaFiscal.findUniqueOrThrow({ where: { id: res2.notaId } });
      expect(nota2.referencia).toBe(`prumo-${fatura.id}-2`);
    }
  });

  it("A4 (temporário): ErroNota temporária mantém PROCESSANDO", async () => {
    await salvarConfigNota(
      { provedor: "FOCUS", ambiente: "HOMOLOGACAO", chave: "tok-temp", codigoTributacaoNacional: "010701" },
      { id: adminId, name: adminName },
    );
    const fatura = await criarFatura();
    const provedorTimeout = provedorFalso({
      emitir: async () => {
        throw new ErroNota("Tempo esgotado", true, 504);
      },
    });
    const res = await emitirNota(fatura.id, { id: adminId, name: adminName }, { provedor: provedorTimeout });
    expect(res.ok).toBe(true);
    if (res.ok) {
      const nota = await prisma.notaFiscal.findUniqueOrThrow({ where: { id: res.notaId } });
      expect(nota.status).toBe("PROCESSANDO");
    }
  });

  it("A5: pendências impedem emissão antes de chamar o provedor", async () => {
    await salvarConfigNota(
      { provedor: "FOCUS", ambiente: "HOMOLOGACAO", chave: "tok-a5", codigoTributacaoNacional: "010701" },
      { id: adminId, name: adminName },
    );
    const fatura = await criarFatura();
    await prisma.company.update({ where: { id: "empresa" }, data: { municipioIbge: "" } });

    let chamouProvedor = false;
    const provedor = provedorFalso({
      emitir: async () => {
        chamouProvedor = true;
        return situacaoBase();
      },
    });

    await expect(montarDps(fatura.id)).rejects.toThrow("Para emitir a NFS-e, preencha: município IBGE da empresa.");
    const res = await emitirNota(fatura.id, { id: adminId, name: adminName }, { provedor });
    expect(res).toEqual({ ok: false, erro: "Para emitir a NFS-e, preencha: município IBGE da empresa." });
    expect(chamouProvedor).toBe(false);
  });

  it("A6: cancelar valida tamanho do motivo, atualiza status, solta vigente e gera DANFSe CANCELADA", async () => {
    await salvarConfigNota(
      { provedor: "FOCUS", ambiente: "HOMOLOGACAO", chave: "tok-a6", codigoTributacaoNacional: "010701" },
      { id: adminId, name: adminName },
    );
    process.env.DANFSE_URL = "http://danfse.local:8080";
    const fatura = await criarFatura();
    const provedor = provedorFalso();
    const em = await emitirNota(fatura.id, { id: adminId, name: adminName }, { provedor });
    expect(em.ok).toBe(true);
    if (!em.ok) return;
    await atualizarNota(em.notaId, { provedor });

    const curto = await cancelarNota(fatura.id, "curto demais", { id: adminId, name: adminName }, { provedor });
    expect(curto).toEqual({ ok: false, erro: "Informe o motivo do cancelamento (15 a 255 caracteres)." });

    const situacoesChamadas: string[] = [];
    const danfseFalso = async (_base: string, _xml: Uint8Array, sit: "VALIDA" | "CANCELADA") => {
      situacoesChamadas.push(sit);
      return Buffer.from(`%PDF-1.4\n% DANFSe ${sit}\n`);
    };

    const notaAntes = await prisma.notaFiscal.findUniqueOrThrow({ where: { id: em.notaId } });
    const canc = await cancelarNota(
      fatura.id,
      "Serviço não foi prestado conforme acordado",
      { id: adminId, name: adminName },
      { provedor, danfse: danfseFalso },
    );
    expect(canc).toEqual({ ok: true });
    expect(situacoesChamadas).toEqual(["CANCELADA"]);

    const notaDepois = await prisma.notaFiscal.findUniqueOrThrow({ where: { id: em.notaId } });
    expect(notaDepois.status).toBe("CANCELADA");
    expect(notaDepois.vigente).toBeNull();
    expect(notaDepois.motivoCancelamento).toBe("Serviço não foi prestado conforme acordado");
    expect(notaDepois.pdfAnexoId).not.toBe(notaAntes.pdfAnexoId);
    expect(notaDepois.pdfDoProvedor).toBe(false);

    const hist = await prisma.history.findMany({ where: { documentId: fatura.id } });
    expect(hist.some((h) => h.action === "NFS-e cancelada: Serviço não foi prestado conforme acordado")).toBe(true);
  });

  it("A7: montarDps inclui ibsCbs quando reformaEstado = CALCULADO e omite sem D5", async () => {
    await salvarConfigNota(
      { provedor: "FOCUS", ambiente: "HOMOLOGACAO", chave: "tok-a7", codigoTributacaoNacional: "010701" },
      { id: adminId, name: adminName },
    );
    const faturaSemD5 = await criarFatura();
    const dpsSem = await montarDps(faturaSemD5.id);
    expect(dpsSem.ibsCbs).toBeNull();

    const faturaComD5 = await criarFatura(10_000, {
      lines: [{ itemId: itemReformaId, description: "Serviço D5", quantity: 1, unitPrice: 10_000 }],
    });
    const linha = await prisma.documentLine.findFirstOrThrow({ where: { documentId: faturaComD5.id } });
    await prisma.documentLine.update({
      where: { id: linha.id },
      data: {
        reformaEstado: "CALCULADO",
        reformaTrib: JSON.stringify({ IBSCBS: { CST: "000", cClassTrib: "000001", gCBS: { vCBS: 90 } } }),
        vCBS: 900,
        vIBS: 1700,
      },
    });
    await prisma.document.update({
      where: { id: faturaComD5.id },
      data: { reformaEstado: "CALCULADO", reformaCBS: 900, reformaIBS: 1700 },
    });

    const dpsCom = await montarDps(faturaComD5.id);
    expect(dpsCom.ibsCbs).toEqual({
      cst: "000",
      cClassTrib: "000001",
      vCBS: 900,
      vIBS: 1700,
      tribCalc: [{ IBSCBS: { CST: "000", cClassTrib: "000001", gCBS: { vCBS: 90 } } }],
    });

    const capturadas: Dps[] = [];
    const em = await emitirNota(
      faturaComD5.id,
      { id: adminId, name: adminName },
      {
        provedor: provedorFalso({
          emitir: async (dps) => {
            capturadas.push(dps);
            return situacaoBase();
          },
        }),
      },
    );
    expect(em.ok).toBe(true);
    expect(capturadas[0]?.ibsCbs?.vCBS).toBe(900);
    if (em.ok) {
      const nota = await prisma.notaFiscal.findUniqueOrThrow({ where: { id: em.notaId } });
      expect(nota.comGrupoIbsCbs).toBe(true);
    }
  });

  it("A8: enviarDocumentoPadrao inclui XML e PDF da nota autorizada na caixa de saída", async () => {
    await salvarConfigNota(
      { provedor: "FOCUS", ambiente: "HOMOLOGACAO", chave: "tok-a8", codigoTributacaoNacional: "010701" },
      { id: adminId, name: adminName },
    );
    const fatura = await criarFatura();
    const provedor = provedorFalso();
    const em = await emitirNota(fatura.id, { id: adminId, name: adminName }, { provedor });
    expect(em.ok).toBe(true);
    if (!em.ok) return;
    await atualizarNota(em.notaId, { provedor });

    const nota = await prisma.notaFiscal.findUniqueOrThrow({ where: { id: em.notaId } });
    const enviou = await enviarDocumentoPadrao(fatura.id, adminName, "http://localhost:3000");
    expect(enviou).toBe(true);

    const email = await prisma.emailMessage.findFirstOrThrow({ where: { relatedId: fatura.id } });
    const anexosEmail = JSON.parse(email.attachments) as string[];
    expect(anexosEmail).toHaveLength(3);
    expect(anexosEmail).toContain(nota.xmlAnexoId);
    expect(anexosEmail).toContain(nota.pdfAnexoId);
  });

  it("A9: sem provedor (NENHUM), emitirNota retorna desligada, rotina retorna DESLIGADO e e-mail sai sem nota", async () => {
    const fatura = await criarFatura();
    const em = await emitirNota(fatura.id, { id: adminId, name: adminName });
    expect(em).toEqual({ ok: false, erro: "Emissão de NFS-e desligada." });

    const rotina = rotinas().filter((r) => r.chave === "nota:consultar");
    expect(rotina).toHaveLength(1);
    const resRotina = await rodarVencidas(new Date(), rotina);
    expect(resRotina[0]).toMatchObject({
      chave: "nota:consultar",
      status: "DESLIGADO",
      mensagem: "Emissão de NFS-e desligada.",
    });

    await enviarDocumentoPadrao(fatura.id, adminName, "http://localhost:3000");
    const email = await prisma.emailMessage.findFirstOrThrow({ where: { relatedId: fatura.id } });
    const anexosEmail = JSON.parse(email.attachments) as string[];
    expect(anexosEmail).toHaveLength(1);
  });
});
