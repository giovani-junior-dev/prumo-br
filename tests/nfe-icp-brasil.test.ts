// Spec 13 (X11): o certificado que assinou a NF-e precisa encadear até uma raiz da ICP-Brasil e valer na data
// de emissão; o protocolo da SEFAZ (cStat 100) prova a autorização da nota. Nos testes, a raiz de teste entra
// pelo parâmetro `confianca`; sem ele, vale a cadeia da ICP-Brasil do repositório.
import { X509Certificate } from "node:crypto";
import { describe, expect, it } from "vitest";
import { avisosDaNFe, CONSULTA_PUBLICA_NFE, consultaPublicaDaNota, lerNFe, validarAssinaturaNFe, AVISO_SEM_ASSINATURA } from "@/lib/contabil/nfe";
import { caminhoAteARaiz, cadeiaIcpBrasil } from "@/lib/contabil/icp-brasil";
import { gerarCadeiaDeTeste, gerarCertificado } from "./fixtures/certificado";
import { assinarNFe } from "./fixtures/nfe-assinada";
import { comProtocolo, NFE_COM_IMPOSTOS } from "./fixtures/nfe";

const cadeia = gerarCadeiaDeTeste();
const opcoes = { confianca: cadeia.confianca };
const assinada = assinarNFe(NFE_COM_IMPOSTOS, cadeia.emitente);
const AVISO_SEM_PROTOCOLO =
  "NF-e sem o protocolo de autorização da SEFAZ (nfeProc com cStat 100): não há prova de que a SEFAZ autorizou a nota com o certificado válido na emissão. Confira a chave no portal da SEFAZ antes de pagar.";

describe("certificados da ICP-Brasil no repositório [X11]", () => {
  const icp = cadeiaIcpBrasil();
  const cn = (c: X509Certificate) => /CN=([^\n]+)/.exec(c.subject)?.[1];

  it("raízes v1 a v13 da AC Raiz Brasileira, autoassinadas", () => {
    expect(icp.raizes.map(cn).sort()).toEqual(Array.from({ length: 13 }, (_, i) => `Autoridade Certificadora Raiz Brasileira v${i + 1}`).sort());
    for (const r of icp.raizes) expect(r.issuer, cn(r)).toBe(r.subject);
    // A v7 usa um algoritmo experimental (OID 1.3.6.1.4.1.44588.2.1) que o OpenSSL não lê; nenhuma AC do pacote é filha dela.
    const legivel = (r: X509Certificate) => {
      try {
        return !!r.publicKey;
      } catch {
        return false;
      }
    };
    expect(icp.raizes.filter((r) => !legivel(r)).map(cn)).toEqual(["Autoridade Certificadora Raiz Brasileira v7"]);
    for (const r of icp.raizes.filter(legivel)) expect(r.verify(r.publicKey), cn(r)).toBe(true);
  });

  it("as ACs da Receita Federal (e-CNPJ das NF-e) estão entre as intermediárias e fecham numa raiz", () => {
    const rfb = icp.intermediarias.find((c) => cn(c) === "AC Secretaria da Receita Federal do Brasil v4")!;
    expect(caminhoAteARaiz(rfb, icp).map(cn)).toEqual(["AC Secretaria da Receita Federal do Brasil v4", "Autoridade Certificadora Raiz Brasileira v5"]);
    const serasa = icp.intermediarias.find((c) => cn(c) === "AC SERASA RFB v5")!;
    expect(caminhoAteARaiz(serasa, icp).map(cn)).toEqual(["AC SERASA RFB v5", "AC Secretaria da Receita Federal do Brasil v4", "Autoridade Certificadora Raiz Brasileira v5"]);
  });

  it("toda intermediária do pacote do ITI fecha numa raiz da ICP-Brasil", () => {
    const soltas = icp.intermediarias.filter((c) => !caminhoAteARaiz(c, icp).length).map(cn);
    expect(soltas).toEqual([]);
  });
});

describe("cadeia do certificado da assinatura [X11]", () => {
  it("emitente da cadeia de teste: confere e diz a raiz", () => {
    expect(validarAssinaturaNFe(assinada, opcoes)).toMatchObject({ situacao: "VALIDA", raiz: "AC Raiz de Teste (fictícia)" });
  });

  it("sem o parâmetro vale a ICP-Brasil: a raiz de teste não é aceita", () => {
    expect(() => lerNFe(assinada)).toThrow('A assinatura digital da NF-e não é de um certificado da ICP-Brasil: a cadeia de "EMPRESA FICTICIA DE TESTE LTDA:11222333000181" não chega a uma raiz confiável');
  });

  it("certificado autoassinado ou de outra raiz é recusado", () => {
    expect(() => lerNFe(assinarNFe(NFE_COM_IMPOSTOS, gerarCertificado()), opcoes)).toThrow("não é de um certificado da ICP-Brasil");
    const outra = gerarCadeiaDeTeste();
    expect(() => lerNFe(assinarNFe(NFE_COM_IMPOSTOS, outra.emitente), opcoes)).toThrow("não é de um certificado da ICP-Brasil");
  });

  it("certificado do emitente fora da validade na emissão (05/11/2026) é recusado", () => {
    const vencido = gerarCadeiaDeTeste({ emitente: { de: new Date("2024-01-01T00:00:00Z"), ate: new Date("2026-10-31T23:59:59Z") } });
    expect(() => lerNFe(assinarNFe(NFE_COM_IMPOSTOS, vencido.emitente), { confianca: vencido.confianca })).toThrow(
      'O certificado da assinatura digital da NF-e não valia na emissão da nota (05/11/2026): "EMPRESA FICTICIA DE TESTE LTDA:11222333000181" vale de 01/01/2024 a 31/10/2026.',
    );
    const futuro = gerarCadeiaDeTeste({ emitente: { de: new Date("2026-12-01T00:00:00Z") } });
    expect(() => lerNFe(assinarNFe(NFE_COM_IMPOSTOS, futuro.emitente), { confianca: futuro.confianca })).toThrow("não valia na emissão da nota (05/11/2026)");
  });

  it("AC intermediária vencida na emissão também recusa", () => {
    const acVencida = gerarCadeiaDeTeste({ intermediaria: { de: new Date("2020-01-01T00:00:00Z"), ate: new Date("2025-12-31T23:59:59Z") } });
    expect(() => lerNFe(assinarNFe(NFE_COM_IMPOSTOS, acVencida.emitente), { confianca: acVencida.confianca })).toThrow('"AC Intermediária de Teste (fictícia)" vale de 01/01/2020 a 31/12/2025');
  });

  it("a validade é a da emissão, não a de hoje: nota antiga com certificado que já venceu é aceita", () => {
    const antigo = gerarCadeiaDeTeste({ emitente: { de: new Date("2026-01-01T00:00:00Z"), ate: new Date("2026-11-10T00:00:00Z") } });
    expect(lerNFe(assinarNFe(NFE_COM_IMPOSTOS, antigo.emitente), { confianca: antigo.confianca }).assinatura.situacao).toBe("VALIDA");
  });
});

describe("protocolo de autorização da SEFAZ [X11]", () => {
  it("M1a: nfeProc com cStat 100 e protNFe sem assinatura da SEFAZ: protocolo informado no arquivo, com aviso e a Consulta Pública", () => {
    const n = lerNFe(comProtocolo(assinada), opcoes);
    expect(n.protocolo).toEqual({ situacao: "SEM_ASSINATURA_SEFAZ", cStat: "100", motivo: "Autorizado o uso da NF-e", numero: "135260000004321" });
    expect(avisosDaNFe(n)).toEqual(["Protocolo informado no arquivo, sem assinatura da SEFAZ: o XML não prova que a SEFAZ autorizou a nota. Confira a chave na Consulta Pública do Portal Nacional da NF-e antes de pagar."]);
    expect(consultaPublicaDaNota(n)).toEqual({ chave: "35261111222333000181550010000043211123456781", url: CONSULTA_PUBLICA_NFE });
    expect(lerNFe(comProtocolo(assinada, "150", "Autorizado o uso da NF-e, autorização concedida fora de prazo"), opcoes).protocolo.situacao).toBe("SEM_ASSINATURA_SEFAZ");
  });

  it("sem protocolo: aviso", () => {
    const n = lerNFe(assinada, opcoes);
    expect(n.protocolo.situacao).toBe("AUSENTE");
    expect(avisosDaNFe(n)).toEqual([AVISO_SEM_PROTOCOLO]);
  });

  it("protocolo que não autoriza o uso (ex.: denegada): aviso com o cStat e o motivo", () => {
    const n = lerNFe(comProtocolo(assinada, "302", "Uso Denegado: Irregularidade fiscal do destinatário"), opcoes);
    expect(n.protocolo).toMatchObject({ situacao: "NAO_AUTORIZADA", cStat: "302" });
    expect(avisosDaNFe(n)).toEqual(["O protocolo da SEFAZ não autoriza o uso desta NF-e (cStat 302: Uso Denegado: Irregularidade fiscal do destinatário). Confira a situação da nota no portal da SEFAZ antes de pagar."]);
  });

  it("sem assinatura e sem protocolo: os dois avisos", () => {
    expect(avisosDaNFe(lerNFe(NFE_COM_IMPOSTOS))).toEqual([AVISO_SEM_ASSINATURA, AVISO_SEM_PROTOCOLO]);
  });
});
