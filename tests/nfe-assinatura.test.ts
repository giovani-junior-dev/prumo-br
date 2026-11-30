// Spec 13 (Z4): NF-e com assinatura XML-DSig conferida (Reference URI, digest, C14N, RSA), estrutura
// do modelo 55 e crédito de ICMS, PIS e COFINS nas linhas da conta a pagar. O certificado é gerado no teste.
import { describe, expect, it } from "vitest";
import { creditoDaAliquota, impostosComCredito, lerNFe as lerNFeIcp, linhasDaNFe, validarAssinaturaNFe as validarIcp } from "@/lib/contabil/nfe";
import { gerarCadeiaDeTeste, gerarCertificado } from "./fixtures/certificado";
import { assinarNFe } from "./fixtures/nfe-assinada";
import { NFE_COM_IMPOSTOS, NFE_PARCELADA, NFE_SIMPLES } from "./fixtures/nfe";

// A cadeia de teste (raiz → AC → emitente) entra pelo parâmetro `confianca`; sem ele vale a ICP-Brasil.
const cadeia = gerarCadeiaDeTeste();
const cert = cadeia.emitente;
const lerNFe = (xml: string) => lerNFeIcp(xml, { confianca: cadeia.confianca });
const validarAssinaturaNFe = (xml: string) => validarIcp(xml, { confianca: cadeia.confianca });
const assinada = assinarNFe(NFE_COM_IMPOSTOS, cert);
const CHAVE = "35261111222333000181550010000043211123456781";

describe("assinatura XML-DSig da NF-e [X11]", () => {
  it("nota assinada (RSA-SHA1, C14N, Reference para o infNFe) confere, com titular e algoritmo", () => {
    expect(validarAssinaturaNFe(assinada)).toEqual({ situacao: "VALIDA", titular: expect.stringContaining("EMPRESA FICTICIA DE TESTE LTDA"), algoritmo: "SHA-1", raiz: "AC Raiz de Teste (fictícia)" });
    expect(lerNFe(assinada)).toMatchObject({ chave: CHAVE, assinatura: { situacao: "VALIDA" } });
  });

  it("SHA-256 e XML com prefixo de namespace também conferem", () => {
    expect(validarAssinaturaNFe(assinarNFe(NFE_COM_IMPOSTOS, cert, "sha256")).algoritmo).toBe("SHA-256");
    // a nota parcelada é de emitente com CPF: o certificado (e-CPF) precisa ser do mesmo CPF (B6)
    const ecpf = gerarCadeiaDeTeste({ cn: "PRODUTOR RURAL FICTICIO:12345678909" });
    expect(lerNFeIcp(assinarNFe(NFE_PARCELADA, ecpf.emitente), { confianca: ecpf.confianca }).assinatura.situacao).toBe("VALIDA");
  });

  it("a assinatura do protocolo da SEFAZ (nfeProc) não atrapalha", () => {
    const corpo = assinada.replace(/^<\?xml[^>]*>\s*/, "");
    const proc = `<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">${corpo}<protNFe versao="4.00"><infProt Id="ID135260000000009"><chNFe>${CHAVE}</chNFe></infProt><Signature xmlns="http://www.w3.org/2000/09/xmldsig#"><SignedInfo/><SignatureValue>AAAA</SignatureValue></Signature></protNFe></nfeProc>`;
    expect(lerNFe(proc).assinatura.situacao).toBe("VALIDA");
  });

  it("conteúdo alterado depois de assinado é recusado com mensagem clara", () => {
    const adulterada = assinada.replace("<vUnCom>15.00</vUnCom>", "<vUnCom>16.00</vUnCom>");
    expect(() => lerNFe(adulterada)).toThrow("A assinatura digital da NF-e não confere: o conteúdo da nota foi alterado depois de assinado.");
  });

  it("valor da assinatura trocado ou certificado de outro titular é recusado", () => {
    const valor = /<SignatureValue>([^<]+)</.exec(assinada)![1];
    const trocada = assinada.replace(valor, (valor.startsWith("A") ? "B" : "A") + valor.slice(1));
    expect(() => lerNFe(trocada)).toThrow("A assinatura digital da NF-e é inválida");
    const certificado = /<X509Certificate>([^<]+)</.exec(assinada)![1];
    expect(() => lerNFe(assinada.replace(certificado, gerarCertificado("OUTRA EMPRESA FICTICIA").certificadoBase64))).toThrow("A assinatura digital da NF-e é inválida");
  });

  it("assinatura que aponta para outro elemento, sem certificado ou com o infNFe repetido é recusada", () => {
    expect(() => lerNFe(assinada.replace(`URI="#NFe${CHAVE}"`, `URI="#NFe${"0".repeat(44)}"`))).toThrow("A assinatura digital não se refere a esta nota");
    expect(() => lerNFe(assinada.replace(/<KeyInfo>[\s\S]*<\/KeyInfo>/, ""))).toThrow("A assinatura digital da NF-e não traz o certificado");
    const inf = /<infNFe[\s\S]*<\/infNFe>/.exec(assinada)![0];
    expect(() => lerNFe(assinada.replace(inf, inf + inf))).toThrow("mais de um infNFe");
  });

  it("nota sem assinatura é lida, com a situação AUSENTE para o aviso", () => {
    expect(validarAssinaturaNFe(NFE_COM_IMPOSTOS)).toEqual({ situacao: "AUSENTE", titular: "", algoritmo: "", raiz: "" });
    expect(lerNFe(NFE_SIMPLES).assinatura.situacao).toBe("AUSENTE");
  });
});

describe("estrutura do modelo 55 [X11]", () => {
  const troca = (de: string, para: string) => NFE_COM_IMPOSTOS.replace(de, para);

  it("nota completa: impostos por item e totais lidos", () => {
    const n = lerNFe(NFE_COM_IMPOSTOS);
    expect(n.itens.map((i) => i.impostos)).toEqual([
      { icms: 3_600, icmsDestacado: 3_600, pis: 495, cofins: 2_280, ipi: 1_500 },
      { icms: 960, icmsDestacado: 960, pis: 132, cofins: 608, ipi: 0 },
    ]);
    expect(n.totais).toMatchObject({ nota: 41_500, produtos: 38_500, desconto: 500, ipi: 1_500, frete: 2_000 });
  });

  it("Simples Nacional: o crédito de ICMS é o vCredICMSSN do item", () => {
    const sn = troca(
      "<ICMS><ICMS00><orig>0</orig><CST>00</CST><vBC>80.00</vBC><pICMS>12.00</pICMS><vICMS>9.60</vICMS></ICMS00></ICMS>",
      "<ICMS><ICMSSN101><orig>0</orig><CSOSN>101</CSOSN><pCredSN>2.00</pCredSN><vCredICMSSN>1.60</vCredICMSSN></ICMSSN101></ICMS>",
    );
    expect(lerNFe(sn).itens[1].impostos).toMatchObject({ icms: 160, icmsDestacado: 0 });
  });

  it("chave com dígito verificador errado é recusada", () => {
    expect(() => lerNFe(NFE_COM_IMPOSTOS.replace(CHAVE, CHAVE.slice(0, 43) + "2"))).toThrow("dígito verificador da chave de acesso não confere");
  });

  it("chave do protocolo diferente do Id do infNFe é recusada", () => {
    expect(() => lerNFe(NFE_SIMPLES.replace("<chNFe>35261100000000000191550010000012341000012345</chNFe>", "<chNFe>35261100000000000191550010000012341000012353</chNFe>"))).toThrow(
      "a chave do protocolo (35261100000000000191550010000012341000012353) é diferente da chave da nota",
    );
  });

  it("chave de outro emitente, modelo diferente de 55 e emitente incompleto são recusados", () => {
    expect(() => lerNFe(troca("<CNPJ>11222333000181</CNPJ>", "<CNPJ>11444777000161</CNPJ>"))).toThrow("a chave de acesso não é do emitente da nota");
    expect(() => lerNFe(troca("<mod>55</mod>", "<mod>65</mod>"))).toThrow("a nota é do modelo 65; só o modelo 55 é aceito");
    expect(() => lerNFe(troca("<xNome>Distribuidora Fictícia de Alimentos Ltda</xNome>", "<xNome> </xNome>"))).toThrow("emitente sem nome");
    expect(() => lerNFe(troca("<emit><CNPJ>11222333000181</CNPJ>", "<emit><CNPJ>11222333000182</CNPJ>"))).toThrow("CNPJ ou CPF do emitente inválido");
  });

  it("item sem descrição ou com quantidade zero é recusado", () => {
    expect(() => lerNFe(troca("<xProd>Açúcar cristal 1 kg</xProd>", "<xProd></xProd>"))).toThrow("o item 2 não tem descrição");
    expect(() => lerNFe(troca("<qCom>20</qCom>", "<qCom>0</qCom>"))).toThrow("o item 1 tem quantidade zero");
  });

  it("totais que não fecham com os itens são recusados", () => {
    expect(() => lerNFe(troca("<vProd>385.00</vProd>", "<vProd>386.00</vProd>"))).toThrow("a soma dos produtos dos itens (R$ 385,00) é diferente do total de produtos da nota (R$ 386,00)");
    expect(() => lerNFe(troca("<vDesc>5.00</vDesc><vII>", "<vDesc>6.00</vDesc><vII>"))).toThrow("a soma dos descontos dos itens (R$ 5,00) é diferente do desconto da nota (R$ 6,00)");
    expect(() => lerNFe(troca("<vNF>415.00</vNF>", "<vNF>415.50</vNF>"))).toThrow("o total da nota (R$ 415,50) não fecha com produtos − descontos + IPI, ST, frete, seguro e outras despesas (R$ 415,00)");
  });

  it("vNF com ST, seguro e outras despesas fecha; diferença de 1 centavo de arredondamento passa", () => {
    // B2: o vICMSDeson do total só reduz o vNF quando o item tem indDeduzDeson = 1 (teste em nfe-revisao.test.ts)
    const completa = troca("<vICMSDeson>0.00</vICMSDeson><vST>0.00</vST>", "<vICMSDeson>3.00</vICMSDeson><vST>10.00</vST>")
      .replace("<vSeg>0.00</vSeg>", "<vSeg>5.00</vSeg>")
      .replace("<vOutro>0.00</vOutro>", "<vOutro>2.00</vOutro>")
      .replace("<vNF>415.00</vNF>", "<vNF>432.00</vNF>");
    expect(lerNFe(completa).totais.nota).toBe(43_200);
    expect(lerNFe(troca("<vNF>415.00</vNF>", "<vNF>415.01</vNF>")).totais.nota).toBe(41_501);
  });
});

describe("crédito de ICMS, PIS e COFINS nas linhas da conta [X11]", () => {
  it("a alíquota de compra diz quais impostos dão crédito", () => {
    expect(impostosComCredito({ kind: "PURCHASES", components: [{ name: "ICMS a recuperar" }] })).toEqual(["ICMS"]);
    expect(impostosComCredito({ kind: "PURCHASES", components: [{ name: "COFINS a recuperar" }, { name: "ICMS" }, { name: "PIS" }] })).toEqual(["ICMS", "PIS", "COFINS"]);
    expect(impostosComCredito({ kind: "PURCHASES", components: [] })).toEqual([]);
    expect(impostosComCredito({ kind: "SALES", components: [{ name: "ICMS" }] })).toEqual([]);
    expect(impostosComCredito(null)).toEqual([]);
  });

  it("S3: PIS e COFINS do comprador (não cumulativo): percentual da alíquota de compra, 1,65% e 7,6% por padrão; cumulativo não credita", () => {
    const tres = { kind: "PURCHASES", components: [{ name: "ICMS a recuperar", rate: 12 }, { name: "PIS a recuperar", rate: 1.65 }, { name: "COFINS a recuperar", rate: 7.6 }] };
    expect(creditoDaAliquota(tres)).toEqual({ icms: true, pis: 1.65, cofins: 7.6, ipi: false });
    expect(creditoDaAliquota({ kind: "PURCHASES", components: [{ name: "PIS", rate: 0 }, { name: "COFINS", rate: 0 }] })).toEqual({ icms: false, pis: 1.65, cofins: 7.6, ipi: false });
    expect(creditoDaAliquota({ kind: "PURCHASES", components: [{ name: "PIS a recuperar", rate: 0.65 }] })).toEqual({ icms: false, pis: 0.65, cofins: 0, ipi: false });
    expect(creditoDaAliquota(tres, "CUMULATIVO")).toEqual({ icms: true, pis: 0, cofins: 0, ipi: false });
    expect(creditoDaAliquota(null)).toEqual({ icms: false, pis: 0, cofins: 0, ipi: false });
  });

  it("com crédito dos três: ICMS da nota; PIS e COFINS pelo percentual sobre o custo de aquisição do item (S7)", () => {
    // base = item − desconto − ICMS destacado + IPI não recuperável + frete do item
    // café: 300,00 − 36,00 + 15,00 (IPI) + 20,00 (frete) = 299,00 → PIS 4,93 e COFINS 22,72
    // açúcar: 85,00 − 5,00 − 9,60 = 70,40 → PIS 1,16 e COFINS 5,35
    const linhas = linhasDaNFe(lerNFe(NFE_COM_IMPOSTOS), { icms: true, pis: 1.65, cofins: 7.6 });
    expect(linhas).toEqual([
      { descricao: "Café torrado 500 g (20 × R$ 15,00)", quantidade: 1, precoUnitario: 23_635 },
      { descricao: "Açúcar cristal 1 kg (10 × R$ 8,50)", quantidade: 1, precoUnitario: 6_389 },
      { descricao: "ICMS a recuperar da NF-e 4321", quantidade: 1, precoUnitario: 4_560, credito: "ICMS" },
      { descricao: "PIS a recuperar da NF-e 4321", quantidade: 1, precoUnitario: 609, credito: "PIS" },
      { descricao: "COFINS a recuperar da NF-e 4321", quantidade: 1, precoUnitario: 2_807, credito: "COFINS" },
      { descricao: "IPI, frete e outros acréscimos da nota", quantidade: 1, precoUnitario: 3_500 },
    ]);
    expect(linhas.reduce((s, l) => s + l.quantidade * l.precoUnitario, 0)).toBe(41_500);
  });

  it("só ICMS: PIS e COFINS ficam no custo do item", () => {
    expect(linhasDaNFe(lerNFe(NFE_COM_IMPOSTOS), { icms: true, pis: 0, cofins: 0 })).toEqual([
      { descricao: "Café torrado 500 g", quantidade: 20, precoUnitario: 1_320 },
      { descricao: "Açúcar cristal 1 kg", quantidade: 10, precoUnitario: 704 },
      { descricao: "ICMS a recuperar da NF-e 4321", quantidade: 1, precoUnitario: 4_560, credito: "ICMS" },
      { descricao: "IPI, frete e outros acréscimos da nota", quantidade: 1, precoUnitario: 3_500 },
    ]);
  });

  it("sem crédito: as linhas de antes, sem linha de imposto", () => {
    const n = lerNFe(NFE_COM_IMPOSTOS);
    expect(linhasDaNFe(n, { icms: false, pis: 0, cofins: 0 })).toEqual(linhasDaNFe(n));
    expect(linhasDaNFe(n).some((l) => l.credito)).toBe(false);
  });
});

describe("S9: seguro e outras despesas na base de PIS/COFINS; IPI recuperável da empresa industrial", () => {
  // Nota com impostos + seguro (3,00) e outras despesas (2,00) no café; vNF 420,00
  const NFE_SEGURO_OUTROS = NFE_COM_IMPOSTOS.replace("<vFrete>20.00</vFrete></prod>", "<vFrete>20.00</vFrete><vSeg>3.00</vSeg><vOutro>2.00</vOutro></prod>")
    .replace("<vSeg>0.00</vSeg>", "<vSeg>3.00</vSeg>")
    .replace("<vOutro>0.00</vOutro>", "<vOutro>2.00</vOutro>")
    .replace("<vNF>415.00</vNF>", "<vNF>420.00</vNF>");
  const tres = { kind: "PURCHASES", components: [{ name: "ICMS a recuperar", rate: 12 }, { name: "PIS a recuperar", rate: 1.65 }, { name: "COFINS a recuperar", rate: 7.6 }] };
  const soma = (ls: { quantidade: number; precoUnitario: number }[]) => ls.reduce((s, l) => s + l.quantidade * l.precoUnitario, 0);

  it("lê vSeg e vOutro de cada item", () => {
    const n = lerNFe(NFE_SEGURO_OUTROS);
    expect(n.itens.map((i) => [i.seguro, i.outros])).toEqual([[300, 200], [0, 0]]);
  });

  it("sem IPI recuperável: seguro e outras despesas entram na base; o IPI também (custo de aquisição)", () => {
    // café: 300 + 15 (IPI) + 20 (frete) + 3 (seguro) + 2 (outros) − 36 (ICMS) = 304,00 → PIS 5,02 e COFINS 23,10
    // açúcar: 85 − 5 − 9,60 = 70,40 → PIS 1,16 e COFINS 5,35
    const linhas = linhasDaNFe(lerNFe(NFE_SEGURO_OUTROS), creditoDaAliquota(tres));
    expect(linhas).toEqual([
      { descricao: "Café torrado 500 g (20 × R$ 15,00)", quantidade: 1, precoUnitario: 23_588 },
      { descricao: "Açúcar cristal 1 kg (10 × R$ 8,50)", quantidade: 1, precoUnitario: 6_389 },
      { descricao: "ICMS a recuperar da NF-e 4321", quantidade: 1, precoUnitario: 4_560, credito: "ICMS" },
      { descricao: "PIS a recuperar da NF-e 4321", quantidade: 1, precoUnitario: 618, credito: "PIS" },
      { descricao: "COFINS a recuperar da NF-e 4321", quantidade: 1, precoUnitario: 2_845, credito: "COFINS" },
      { descricao: "IPI, frete e outros acréscimos da nota", quantidade: 1, precoUnitario: 4_000 },
    ]);
    expect(soma(linhas)).toBe(42_000);
  });

  it("com IPI recuperável: o IPI vira crédito e sai da base de PIS/COFINS", () => {
    expect(creditoDaAliquota(tres, "NAO_CUMULATIVO", true)).toEqual({ icms: true, pis: 1.65, cofins: 7.6, ipi: true });
    expect(creditoDaAliquota(null, "NAO_CUMULATIVO", true)).toEqual({ icms: false, pis: 0, cofins: 0, ipi: false });
    // café: 300 + 20 + 3 + 2 − 36 = 289,00 → PIS 4,77 e COFINS 21,96; açúcar igual
    const linhas = linhasDaNFe(lerNFe(NFE_SEGURO_OUTROS), creditoDaAliquota(tres, "NAO_CUMULATIVO", true));
    expect(linhas).toEqual([
      { descricao: "Café torrado 500 g (20 × R$ 15,00)", quantidade: 1, precoUnitario: 23_727 },
      { descricao: "Açúcar cristal 1 kg (10 × R$ 8,50)", quantidade: 1, precoUnitario: 6_389 },
      { descricao: "ICMS a recuperar da NF-e 4321", quantidade: 1, precoUnitario: 4_560, credito: "ICMS" },
      { descricao: "PIS a recuperar da NF-e 4321", quantidade: 1, precoUnitario: 593, credito: "PIS" },
      { descricao: "COFINS a recuperar da NF-e 4321", quantidade: 1, precoUnitario: 2_731, credito: "COFINS" },
      { descricao: "IPI a recuperar da NF-e 4321", quantidade: 1, precoUnitario: 1_500, credito: "IPI" },
      { descricao: "Frete, seguro e outros acréscimos da nota", quantidade: 1, precoUnitario: 2_500 },
    ]);
    expect(soma(linhas)).toBe(42_000);
  });
});

describe("S10: IPI recuperável só com alíquota de compra com crédito", () => {
  it("“Compras sem crédito” (sem componente creditável) não credita nada, nem com IPI recuperável", () => {
    const semCredito = { kind: "PURCHASES", components: [] };
    expect(creditoDaAliquota(semCredito, "NAO_CUMULATIVO", true)).toEqual({ icms: false, pis: 0, cofins: 0, ipi: false });
    const n = lerNFe(NFE_COM_IMPOSTOS);
    expect(linhasDaNFe(n, creditoDaAliquota(semCredito, "NAO_CUMULATIVO", true))).toEqual(linhasDaNFe(n));
  });

  it("alíquota com crédito (só ICMS) e IPI recuperável: credita o IPI", () => {
    expect(creditoDaAliquota({ kind: "PURCHASES", components: [{ name: "ICMS a recuperar", rate: 12 }] }, "NAO_CUMULATIVO", true)).toEqual({ icms: true, pis: 0, cofins: 0, ipi: true });
  });
});
