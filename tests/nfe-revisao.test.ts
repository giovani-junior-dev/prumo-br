// Spec 13, correções da revisão da frente B (NF-e): Id do infNFe (B8), DOCTYPE (D2), assinatura fora do lugar
// (B1), perfil da assinatura (S1), ICMS desonerado (B2) e CNPJ/CPF do certificado (B6).
import { describe, expect, it } from "vitest";
import { avisosDaNFe, CONSULTA_PUBLICA_NFE, consultaPublicaDaNota, lerNFe as lerNFeIcp, ratearCreditos, rotuloDaAutorizacao } from "@/lib/contabil/nfe";
import { AUTORIZADORAS_NFE, autorizadoraDoCnpj } from "@/lib/contabil/nfe-autorizadoras";
import { gerarCadeiaDeTeste } from "./fixtures/certificado";
import { assinarNFe, assinarProtocolo } from "./fixtures/nfe-assinada";
import { comProtocolo, NFE_COM_IMPOSTOS, NFE_SIMPLES } from "./fixtures/nfe";

const cadeia = gerarCadeiaDeTeste();
const lerNFe = (xml: string) => lerNFeIcp(xml, { confianca: cadeia.confianca });
const CHAVE = "35261111222333000181550010000043211123456781";

describe("B8: Id do infNFe obrigatório, NFe + 44 posições, igual à chNFe", () => {
  it("sem Id, mesmo com protocolo, é recusada", () => {
    expect(() => lerNFe(comProtocolo(NFE_COM_IMPOSTOS).replace(` Id="NFe${CHAVE}"`, ""))).toThrow('o infNFe precisa do atributo Id no formato "NFe" + 44 posições');
  });

  it("Id sem o prefixo NFe é recusado", () => {
    expect(() => lerNFe(NFE_COM_IMPOSTOS.replace(`Id="NFe${CHAVE}"`, `Id="${CHAVE}"`))).toThrow('o infNFe precisa do atributo Id no formato "NFe" + 44 posições');
  });

  it("nota processada correta continua aceita", () => {
    expect(lerNFe(NFE_SIMPLES).chave).toBe("35261100000000000191550010000012341000012345");
  });
});

describe("D2: DOCTYPE recusado", () => {
  const comDoctype = NFE_COM_IMPOSTOS.replace('<?xml version="1.0" encoding="UTF-8"?>', '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE NFe [<!ENTITY empresa "Fictícia">]>');

  it("XML com DOCTYPE (DTD, entidades) é recusado com mensagem clara, assinado ou não", () => {
    expect(() => lerNFe(comDoctype)).toThrow("XML com DOCTYPE não é aceito");
    expect(() => lerNFe(assinarNFe(NFE_COM_IMPOSTOS, cadeia.emitente).replace('<NFe xmlns', '<!doctype NFe>\n<NFe xmlns'))).toThrow("XML com DOCTYPE não é aceito");
  });
});

describe("B1: assinatura fora do lugar recusa a nota", () => {
  const assinada = assinarNFe(NFE_COM_IMPOSTOS, cadeia.emitente);
  const assinatura = /<Signature[\s\S]*<\/Signature>/.exec(assinada)![0];
  const semAssinatura = assinada.replace(assinatura, "");

  it("Signature dentro do infNFe", () => {
    expect(() => lerNFe(semAssinatura.replace("</infNFe>", `${assinatura}</infNFe>`))).toThrow("A NF-e tem assinatura digital fora do lugar");
  });

  it("Signature depois do </NFe>, dentro do nfeProc", () => {
    expect(() => lerNFe(comProtocolo(semAssinatura).replace("</NFe>", `</NFe>${assinatura}`))).toThrow("A NF-e tem assinatura digital fora do lugar");
  });

  it("assinatura do protocolo da SEFAZ (dentro do protNFe) não conta como do emitente", () => {
    const proc = comProtocolo(NFE_COM_IMPOSTOS).replace("</infProt>", `</infProt><Signature xmlns="http://www.w3.org/2000/09/xmldsig#"><SignedInfo/><SignatureValue>AAAA</SignatureValue></Signature>`);
    expect(lerNFe(proc).assinatura.situacao).toBe("AUSENTE");
  });
});

describe("S1: perfil de assinatura da NF-e fixo", () => {
  const EXC = "http://www.w3.org/2001/10/xml-exc-c14n#";
  const ENV = "http://www.w3.org/2000/09/xmldsig#enveloped-signature";
  const C14N = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
  const recusa = "A assinatura digital da NF-e não segue o padrão da NF-e";

  it("RSA-SHA512, digest SHA-512, C14N exclusiva ou transforms diferentes são recusados", () => {
    expect(() => lerNFe(assinarNFe(NFE_COM_IMPOSTOS, cadeia.emitente, "sha1", { assinatura: "http://www.w3.org/2001/04/xmldsig-more#rsa-sha512" }))).toThrow(recusa);
    expect(() => lerNFe(assinarNFe(NFE_COM_IMPOSTOS, cadeia.emitente, "sha1", { digest: "http://www.w3.org/2001/04/xmlenc#sha512" }))).toThrow(recusa);
    expect(() => lerNFe(assinarNFe(NFE_COM_IMPOSTOS, cadeia.emitente, "sha1", { canonicalizacao: EXC }))).toThrow(recusa);
    expect(() => lerNFe(assinarNFe(NFE_COM_IMPOSTOS, cadeia.emitente, "sha1", { transforms: [ENV, EXC] }))).toThrow(recusa);
    expect(() => lerNFe(assinarNFe(NFE_COM_IMPOSTOS, cadeia.emitente, "sha1", { transforms: [ENV] }))).toThrow(recusa);
    expect(() => lerNFe(assinarNFe(NFE_COM_IMPOSTOS, cadeia.emitente, "sha1", { transforms: [C14N, ENV] }))).toThrow(recusa);
  });

  it("RSA-SHA1 e RSA-SHA256 com digest SHA-1 ou SHA-256 e transforms [enveloped, c14n] são aceitos", () => {
    expect(lerNFe(assinarNFe(NFE_COM_IMPOSTOS, cadeia.emitente, "sha1")).assinatura.situacao).toBe("VALIDA");
    expect(lerNFe(assinarNFe(NFE_COM_IMPOSTOS, cadeia.emitente, "sha256")).assinatura.situacao).toBe("VALIDA");
    expect(lerNFe(assinarNFe(NFE_COM_IMPOSTOS, cadeia.emitente, "sha1", { digest: "http://www.w3.org/2001/04/xmlenc#sha256" })).assinatura.algoritmo).toBe("SHA-256");
  });
});

describe("B2: ICMS desonerado (NT 2023.004)", () => {
  const ICMS_ITEM2 = "<ICMS><ICMS00><orig>0</orig><CST>00</CST><vBC>80.00</vBC><pICMS>12.00</pICMS><vICMS>9.60</vICMS></ICMS00></ICMS>";
  const desonerado = (ind: string, vNF: string) =>
    NFE_COM_IMPOSTOS.replace(ICMS_ITEM2, `<ICMS><ICMS40><orig>0</orig><CST>40</CST><vICMSDeson>3.00</vICMSDeson><motDesICMS>9</motDesICMS>${ind}</ICMS40></ICMS>`)
      .replace("<vICMSDeson>0.00</vICMSDeson>", "<vICMSDeson>3.00</vICMSDeson>")
      .replace("<vNF>415.00</vNF>", `<vNF>${vNF}</vNF>`);

  it("item com indDeduzDeson = 1: o desonerado sai do vNF", () => {
    expect(lerNFe(desonerado("<indDeduzDeson>1</indDeduzDeson>", "412.00")).totais.nota).toBe(41_200);
  });

  it("item sem indDeduzDeson (ou 0): o desonerado não sai do vNF", () => {
    expect(lerNFe(desonerado("", "415.00")).totais.nota).toBe(41_500);
    expect(lerNFe(desonerado("<indDeduzDeson>0</indDeduzDeson>", "415.00")).totais.nota).toBe(41_500);
    expect(() => lerNFe(desonerado("<indDeduzDeson>0</indDeduzDeson>", "412.00"))).toThrow("o total da nota (R$ 412,00) não fecha");
  });
});

describe("B6: o certificado é do emitente da nota", () => {
  const assinarCom = (c: ReturnType<typeof gerarCadeiaDeTeste>, xml = NFE_COM_IMPOSTOS) => lerNFeIcp(assinarNFe(xml, c.emitente), { confianca: c.confianca });

  it("CNPJ no fim do CN (padrão e-CNPJ) igual ao do emitente: aceita", () => {
    expect(assinarCom(gerarCadeiaDeTeste()).assinatura.situacao).toBe("VALIDA");
  });

  it("CNPJ do certificado diferente do emitente: recusa", () => {
    expect(() => assinarCom(gerarCadeiaDeTeste({ cn: "OUTRA EMPRESA FICTICIA:11444777000161" }))).toThrow(
      "A assinatura digital da NF-e é de outro titular: o certificado é do CNPJ/CPF 11444777000161 e o emitente da nota é 11222333000181.",
    );
  });

  it("CNPJ pelo OID 2.16.76.1.3.3 do SubjectAltName vale mais que o CN", () => {
    expect(assinarCom(gerarCadeiaDeTeste({ cn: "EMPRESA FICTICIA", san: { oid: "2.16.76.1.3.3", valor: "11222333000181" } })).assinatura.situacao).toBe("VALIDA");
    expect(() => assinarCom(gerarCadeiaDeTeste({ cn: "EMPRESA FICTICIA:11222333000181", san: { oid: "2.16.76.1.3.3", valor: "11444777000161" } }))).toThrow("é de outro titular");
  });

  it("e-CPF: CPF pelo OID 2.16.76.1.3.1 (nascimento + CPF)", () => {
    const xml = NFE_COM_IMPOSTOS.replace("<emit><CNPJ>11222333000181</CNPJ>", "<emit><CPF>12345678909</CPF>").replace(CHAVE, "35261100012345678909550010000043211123456785");
    const ecpf = gerarCadeiaDeTeste({ cn: "PRODUTOR FICTICIO", san: { oid: "2.16.76.1.3.1", valor: "0101198012345678909000000000000000000000" } });
    expect(assinarCom(ecpf, xml).assinatura.situacao).toBe("VALIDA");
  });

  it("certificado sem CNPJ ou CPF identificável: recusa", () => {
    expect(() => assinarCom(gerarCadeiaDeTeste({ cn: "EMPRESA SEM DOCUMENTO" }))).toThrow("não identifica o CNPJ ou CPF do titular");
  });
});

describe("N1: filial assinada com o e-CNPJ da matriz (base de 8 posições, como a rejeição 213 da SEFAZ)", () => {
  const filial = NFE_COM_IMPOSTOS.replace("<emit><CNPJ>11222333000181</CNPJ>", "<emit><CNPJ>11222333000262</CNPJ>").replace(CHAVE, "35261111222333000262550010000043211123456784");

  it("CNPJ da filial com o certificado da matriz: aceita", () => {
    expect(lerNFe(assinarNFe(filial, cadeia.emitente)).assinatura.situacao).toBe("VALIDA");
  });

  it("outra base de CNPJ continua recusada; CPF compara inteiro", () => {
    const outra = gerarCadeiaDeTeste({ cn: "OUTRA EMPRESA FICTICIA:11444777000161" });
    expect(() => lerNFeIcp(assinarNFe(filial, outra.emitente), { confianca: outra.confianca })).toThrow("é de outro titular");
    const xmlCpf = NFE_COM_IMPOSTOS.replace("<emit><CNPJ>11222333000181</CNPJ>", "<emit><CPF>12345678909</CPF>").replace(CHAVE, "35261100012345678909550010000043211123456785");
    const outroCpf = gerarCadeiaDeTeste({ cn: "OUTRO PRODUTOR:52998224725" });
    expect(() => lerNFeIcp(assinarNFe(xmlCpf, outroCpf.emitente), { confianca: outroCpf.confianca })).toThrow("é de outro titular");
  });
});

describe("S4: só vale o protNFe filho do nfeProc", () => {
  const PROT = `<protNFe versao="4.00"><infProt><chNFe>${CHAVE}</chNFe><nProt>135260000004321</nProt><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt><Signature xmlns="http://www.w3.org/2000/09/xmldsig#"><SignedInfo/><SignatureValue>AAAA</SignatureValue></Signature></protNFe>`;

  it("Signature dentro de um protNFe fora do nfeProc recusa a nota", () => {
    expect(() => lerNFe(NFE_COM_IMPOSTOS.replace("</infNFe>", `</infNFe>${PROT}`))).toThrow("A NF-e tem assinatura digital fora do lugar");
  });

  it("protNFe fora do nfeProc não conta como protocolo", () => {
    const semAssinaturaNoProt = PROT.replace(/<Signature[\s\S]*<\/Signature>/, "");
    expect(lerNFe(NFE_COM_IMPOSTOS.replace("</infNFe>", `</infNFe>${semAssinaturaNoProt}`)).protocolo.situacao).toBe("AUSENTE");
  });
});

describe("M1: protocolo da SEFAZ só AUTORIZADA com assinatura de autorizadora", () => {
  const assinada = assinarNFe(NFE_COM_IMPOSTOS, cadeia.emitente);
  // certificados de teste na raiz de teste: um com o CNPJ da SEFAZ-SP (autorizadora), outro de quem não é autorizadora
  const sefazSp = gerarCadeiaDeTeste({ cn: "SECRETARIA DA FAZENDA E PLANEJAMENTO:46377222000129" });
  const sefaz = gerarCadeiaDeTeste({ cn: "SECRETARIA DA FAZENDA FICTICIA:11444777000161" });
  const proprio = gerarCadeiaDeTeste({ cn: "DISTRIBUIDORA FICTICIA DE ALIMENTOS LTDA:11222333000262" });
  const cadeias = [cadeia, sefazSp, sefaz, proprio];
  const confianca = { raizes: cadeias.flatMap((c) => c.confianca.raizes), intermediarias: cadeias.flatMap((c) => c.confianca.intermediarias) };
  const ler = (xml: string) => lerNFeIcp(xml, { confianca });
  const consulta = { chave: CHAVE, url: CONSULTA_PUBLICA_NFE };

  it("M1a: protNFe sem Signature (digVal confere): protocolo informado no arquivo, sem assinatura da SEFAZ; o aviso continua", () => {
    const n = ler(comProtocolo(assinada));
    expect(n.protocolo.situacao).toBe("SEM_ASSINATURA_SEFAZ");
    expect(avisosDaNFe(n)).toEqual(["Protocolo informado no arquivo, sem assinatura da SEFAZ: o XML não prova que a SEFAZ autorizou a nota. Confira a chave na Consulta Pública do Portal Nacional da NF-e antes de pagar."]);
    expect(consultaPublicaDaNota(n)).toEqual(consulta);
  });

  it("M1b: protNFe assinado por certificado de quem não é autorizadora: não conferido", () => {
    const n = ler(assinarProtocolo(comProtocolo(assinada), sefaz.emitente));
    expect(n.protocolo).toMatchObject({ situacao: "NAO_CONFERIDO", naoConferido: "o certificado do protocolo não é de uma autorizadora da NF-e (CNPJ 11444777000161)" });
    expect(consultaPublicaDaNota(n)).toEqual(consulta);
  });

  it("M1b: certificado da base do CNPJ do emitente nunca vale como protocolo", () => {
    const n = ler(assinarProtocolo(comProtocolo(assinada), proprio.emitente));
    expect(n.protocolo).toMatchObject({ situacao: "NAO_CONFERIDO", naoConferido: "o protocolo foi assinado com certificado do próprio emitente (CNPJ 11222333000262)" });
    expect(consultaPublicaDaNota(n)).toEqual(consulta);
  });

  it("protNFe assinado por autorizadora (CNPJ da SEFAZ-SP; certificado de teste na raiz de teste): AUTORIZADA quer dizer assinado por base autorizadora; Consulta Pública continua", () => {
    const comAssinatura = assinarProtocolo(comProtocolo(assinada), sefazSp.emitente);
    const n = ler(comAssinatura);
    expect(n.protocolo.situacao).toBe("AUTORIZADA");
    expect(n.protocolo.autorizadora).toEqual({ cnpjBase: "46377222", nome: "Secretaria da Fazenda e Planejamento de São Paulo" });
    expect(rotuloDaAutorizacao(n.protocolo)).toBe("Protocolo assinado pela autorizadora (CNPJ base 46377222)");
    expect(avisosDaNFe(n)).toEqual([]);
    expect(consultaPublicaDaNota(n)).toEqual(consulta);
  });

  it("assinatura do protocolo alterada ou fora da cadeia: não conferido, mesmo com CNPJ de autorizadora", () => {
    const comAssinatura = assinarProtocolo(comProtocolo(assinada), sefazSp.emitente);
    const valor = /<protNFe[\s\S]*<SignatureValue>([^<]+)</.exec(comAssinatura)![1];
    const adulterada = comAssinatura.replace(valor, (valor.startsWith("A") ? "B" : "A") + valor.slice(1));
    expect(ler(adulterada).protocolo.situacao).toBe("NAO_CONFERIDO");
    const foraDaCadeia = gerarCadeiaDeTeste({ cn: "SEFAZ FORJADA:46377222000129" });
    expect(ler(assinarProtocolo(comProtocolo(assinada), foraDaCadeia.emitente)).protocolo.situacao).toBe("NAO_CONFERIDO");
  });

  it("protNFe forjado (digVal que não é o da assinatura): protocolo não conferido, com o aviso da SEFAZ", () => {
    const n = ler(comProtocolo(assinada, "100", "Autorizado o uso da NF-e", "Zm9yamFkbw=="));
    expect(n.protocolo.situacao).toBe("NAO_CONFERIDO");
    expect(avisosDaNFe(n)).toEqual([
      "O protocolo da SEFAZ não foi conferido (o digVal do protocolo não é o digest da assinatura da nota): confira a chave no portal da SEFAZ antes de pagar.",
    ]);
  });

  it("nota sem assinatura com protocolo cStat 100: não conferido", () => {
    const n = ler(comProtocolo(NFE_COM_IMPOSTOS));
    expect(n.protocolo.situacao).toBe("NAO_CONFERIDO");
    expect(avisosDaNFe(n)).toContain("O protocolo da SEFAZ não foi conferido (a nota não tem assinatura digital): confira a chave no portal da SEFAZ antes de pagar.");
  });

  it("lista das autorizadoras: todo autorizador do Portal Nacional da NF-e tem titular; base do CNPJ compara filial", () => {
    const autorizadores = new Set(AUTORIZADORAS_NFE.flatMap((a) => a.autorizadores));
    for (const a of ["AM", "BA", "GO", "MG", "MS", "MT", "PE", "PR", "RS", "SP", "SVAN", "SVRS", "SVC-AN", "SVC-RS", "AN"]) expect(autorizadores.has(a), a).toBe(true);
    expect(autorizadoraDoCnpj("46377222000129")?.autorizadores).toEqual(["SP"]);
    expect(autorizadoraDoCnpj("87124582000104")?.autorizadores).toEqual(expect.arrayContaining(["RS", "SVRS", "SVC-RS"]));
    expect(autorizadoraDoCnpj("00394460005887")?.autorizadores).toEqual(expect.arrayContaining(["AN", "SVAN", "SVC-AN"]));
    expect(autorizadoraDoCnpj("11444777000161")).toBeUndefined();
    expect(autorizadoraDoCnpj("")).toBeUndefined();
  });
});

describe("N3: rateio do crédito entre as contas da nota, sobre o vNF", () => {
  it("proporcional ao valor de cada conta sobre o vNF (exemplo do revisor)", () => {
    expect(ratearCreditos({ ICMS: 12_000, PIS: 1_452, COFINS: 6_688 }, [85_000, 5_000, 5_000, 5_000], 100_000)).toEqual([
      { ICMS: 10_200, PIS: 1_234, COFINS: 5_685 },
      { ICMS: 600, PIS: 73, COFINS: 335 },
      { ICMS: 600, PIS: 73, COFINS: 334 },
      { ICMS: 600, PIS: 72, COFINS: 334 },
    ]);
  });

  it("o resíduo de arredondamento vai para uma conta com folga; nada é descartado", () => {
    const r = ratearCreditos({ ICMS: 100 }, [1_000, 1_000, 1_000], 3_000);
    expect(r.reduce((s, x) => s + (x.ICMS ?? 0), 0)).toBe(100);
    // conta pequena sem folga não recebe o resíduo: o crédito dela não passa do valor dela
    const p = ratearCreditos({ ICMS: 990, PIS: 2 }, [1, 999], 1_000);
    expect(p[0].ICMS! + p[0].PIS!).toBeLessThanOrEqual(1);
    expect(p.reduce((s, x) => s + x.ICMS! + x.PIS!, 0)).toBe(992);
  });
});

describe("aviso do protocolo sem autorização: texto legível", () => {
  it("protocolo sem cStat diz que falta o cStat, sem parênteses vazios", () => {
    const semCStat = NFE_SIMPLES.replace(/<cStat>100<\/cStat><xMotivo>[^<]*<\/xMotivo>/, "");
    expect(semCStat).not.toContain("<cStat>");
    const avisos = avisosDaNFe(lerNFeIcp(semCStat));
    const doProtocolo = avisos.find((a) => a.includes("não autoriza o uso"));
    expect(doProtocolo).toBeDefined();
    expect(doProtocolo).toContain("protocolo sem cStat");
    expect(doProtocolo).not.toMatch(/:\s*\)/);
  });
});
