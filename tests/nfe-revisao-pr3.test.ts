// Spec 14 (R9): o leitor próprio do XML (lerXml) não pode ler a nota de um jeito e a assinatura de outro.
// Instrução de processamento fecha só em "?>" e só vale no prólogo; "<!" só como comentário ou CDATA.
// Ataques da revisão do PR #3 (sondas xsw-prot e xsw-inf).
import { describe, expect, it } from "vitest";
import { achar, avisosDaNFe, lerNFe, lerXml } from "@/lib/contabil/nfe";
import { gerarCadeiaDeTeste } from "./fixtures/certificado";
import { assinarNFe, assinarProtocolo } from "./fixtures/nfe-assinada";
import { comProtocolo, NFE_COM_IMPOSTOS } from "./fixtures/nfe";

const cadeia = gerarCadeiaDeTeste();
const sefazSp = gerarCadeiaDeTeste({ cn: "SECRETARIA DA FAZENDA E PLANEJAMENTO:46377222000129" });
const confianca = { raizes: [...cadeia.confianca.raizes, ...sefazSp.confianca.raizes], intermediarias: [...cadeia.confianca.intermediarias, ...sefazSp.confianca.intermediarias] };
const ler = (xml: string) => lerNFe(xml, { confianca });

describe("R9: lerXml lê instrução de processamento e declarações como o parser padrão", () => {
  it("instrução de processamento no prólogo fecha só em ?>, mesmo com > e marcação dentro", () => {
    const raiz = lerXml('<?xml version="1.0"?><?estilo a="1" <x>y</x> ?><r>1</r>');
    expect(raiz.filhos.map((f) => f.nome)).toEqual(["r"]);
    expect(achar(raiz, "r")?.texto).toBe("1");
  });

  it("instrução de processamento fora do prólogo é recusada (dentro ou depois do elemento raiz)", () => {
    expect(() => lerXml("<r><?pi x?><a>1</a></r>")).toThrow("instrução de processamento fora do prólogo");
    expect(() => lerXml("<r><a>1</a></r><?pi x?>")).toThrow("instrução de processamento fora do prólogo");
  });

  it('"<!" que não é comentário nem CDATA é recusado; comentário e CDATA continuam aceitos', () => {
    expect(() => lerXml("<r><!ELEMENT a ANY><a>1</a></r>")).toThrow('declaração "<!" que não é comentário nem CDATA');
    expect(() => lerXml("<!ATTLIST r x CDATA #IMPLIED><r/>")).toThrow('declaração "<!" que não é comentário nem CDATA');
    expect(achar(lerXml("<r><!-- nota --><a><![CDATA[1<2]]></a></r>"), "a")?.texto).toBe("1<2");
  });
});

describe("R9: ataques da revisão (XML que a assinatura lê de um jeito e o Prumo de outro)", () => {
  const assinada = assinarNFe(NFE_COM_IMPOSTOS, cadeia.emitente);
  const chave = /Id="NFe([0-9A-Z]{44})"/.exec(assinada)![1];
  // a SEFAZ-SP denega o uso (cStat 302) e assina o protocolo
  const denegada = assinarProtocolo(comProtocolo(assinada, "302", "Uso Denegado"), sefazSp.emitente);

  it("protocolo denegado verdadeiro fica NAO_AUTORIZADA com o aviso", () => {
    const n = ler(denegada);
    expect(n.protocolo).toMatchObject({ situacao: "NAO_AUTORIZADA", cStat: "302", motivo: "Uso Denegado" });
    expect(avisosDaNFe(n)).toEqual(["O protocolo da SEFAZ não autoriza o uso desta NF-e (cStat 302: Uso Denegado). Confira a situação da nota no portal da SEFAZ antes de pagar."]);
  });

  it("protocolo 302 com infProt falso (cStat 100) escondido em instrução de processamento: recusa", () => {
    const falso = `<?a x><infProt Id="IDX"><chNFe>${chave}</chNFe><nProt>1</nProt><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt><?b ?>`;
    const atacado = denegada.replace('<protNFe versao="4.00">', `<protNFe versao="4.00">${falso}`);
    expect(atacado).not.toBe(denegada);
    expect(() => ler(atacado)).toThrow("instrução de processamento fora do prólogo");
  });

  it("duplicata falsa escondida em instrução de processamento dentro do infNFe assinado: recusa", () => {
    const falsa = `<?a x><cobr><dup><nDup>001</nDup><dVenc>2026-12-05</dVenc><vDup>9999.00</vDup></dup></cobr><?b ?>`;
    const xml = assinarNFe(NFE_COM_IMPOSTOS.replace("<cobr>", `${falsa}<cobr>`), cadeia.emitente);
    expect(xml).toContain("<?a x><cobr>");
    expect(() => ler(xml)).toThrow("instrução de processamento fora do prólogo");
  });
});

describe("Revisão da frente B, F2 (R9): o leitor próprio ignora namespace; elemento ou atributo de outro namespace é recusado", () => {
  const assinada = assinarNFe(NFE_COM_IMPOSTOS, cadeia.emitente);
  const chave = /Id="NFe([0-9A-Z]{44})"/.exec(assinada)![1];
  const denegada = assinarProtocolo(comProtocolo(assinada, "302", "Uso Denegado"), sefazSp.emitente);
  const recusa = "A NF-e tem elemento ou atributo de outro namespace";

  it("duplicata de outro namespace dentro do cobr assinado (o Prumo lia 9.999,00): recusa", () => {
    const evDup = '<ev:dup xmlns:ev="urn:evil"><nDup>9</nDup><dVenc>2026-12-05</dVenc><vDup>9999.00</vDup></ev:dup>';
    const xml = assinarProtocolo(comProtocolo(assinarNFe(NFE_COM_IMPOSTOS.replace("<cobr>", `<cobr>${evDup}`), cadeia.emitente)), sefazSp.emitente);
    expect(() => ler(xml)).toThrow(`${recusa} (ev:dup, urn:evil)`);
  });

  it("atributo prefixado de outro namespace no infNFe (x:Id): recusa", () => {
    const xml = assinarNFe(NFE_COM_IMPOSTOS.replace("<infNFe ", '<infNFe xmlns:x="urn:x" x:Id="NFe00" '), cadeia.emitente);
    expect(() => ler(xml)).toThrow(`${recusa} (x:Id, urn:x)`);
  });

  it("infProt de outro namespace antes do verdadeiro (denegado): recusa", () => {
    const falso = `<ev:infProt xmlns:ev="urn:evil" Id="IDY"><chNFe>${chave}</chNFe><nProt>1</nProt><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></ev:infProt>`;
    expect(() => ler(denegada.replace('<protNFe versao="4.00">', `<protNFe versao="4.00">${falso}`))).toThrow(`${recusa} (ev:infProt, urn:evil)`);
  });

  it("dois protNFe no nfeProc (um falso sem assinatura antes do denegado): recusa", () => {
    const dig = /<digVal>([^<]+)</.exec(denegada)![1];
    const falso = `<protNFe versao="4.00"><infProt Id="IDZ"><chNFe>${chave}</chNFe><nProt>1</nProt><digVal>${dig}</digVal><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe>`;
    expect(() => ler(denegada.replace('<protNFe versao="4.00">', `${falso}<protNFe versao="4.00">`))).toThrow("A NF-e tem mais de um protocolo da SEFAZ");
  });

  it("namespaces da NF-e e da assinatura, com ou sem prefixo, continuam aceitos", () => {
    expect(ler(assinarProtocolo(comProtocolo(assinada), sefazSp.emitente)).protocolo.situacao).toBe("AUTORIZADA");
    expect(ler(denegada).protocolo.situacao).toBe("NAO_AUTORIZADA");
  });
});

describe("Revisão 2 da frente B, G1 (R9): o namespace da assinatura só vale dentro da Signature", () => {
  const DSIG = "http://www.w3.org/2000/09/xmldsig#";
  const dupFalsa = (tag: string, decl: string) => `<${tag} ${decl}><nDup>9</nDup><dVenc>2026-12-05</dVenc><vDup>9999.00</vDup></${tag}>`;
  const comDup = (dup: string) => assinarProtocolo(comProtocolo(assinarNFe(NFE_COM_IMPOSTOS.replace("<cobr>", `<cobr>${dup}`), cadeia.emitente)), sefazSp.emitente);

  it("ds:dup (prefixo da assinatura) e dup com xmlns da assinatura dentro do cobr assinado: recusa (antes, duplicata de 9.999,00)", () => {
    expect(() => ler(comDup(dupFalsa("ds:dup", `xmlns:ds="${DSIG}"`)))).toThrow(`A NF-e tem elemento ou atributo de outro namespace (ds:dup, ${DSIG})`);
    expect(() => ler(comDup(dupFalsa("dup", `xmlns="${DSIG}"`)))).toThrow(`A NF-e tem elemento ou atributo de outro namespace (dup, ${DSIG})`);
  });

  it("as assinaturas da nota e do protocolo continuam aceitas", () => {
    expect(ler(assinarProtocolo(comProtocolo(assinarNFe(NFE_COM_IMPOSTOS, cadeia.emitente)), sefazSp.emitente)).protocolo.situacao).toBe("AUTORIZADA");
  });
});

describe("Revisão 2 da frente B, G4: XML sem o namespace da NF-e tem mensagem própria", () => {
  it("NF-e de ERP sem xmlns: diz que o XML não está no namespace da NF-e", () => {
    expect(() => ler(NFE_COM_IMPOSTOS.replace(/ xmlns="[^"]*"/g, ""))).toThrow("O XML não está no namespace da NF-e (http://www.portalfiscal.inf.br/nfe).");
  });

  it("xsi: e xml: continuam recusados (decisão: a NF-e não usa)", () => {
    const comXsi = NFE_COM_IMPOSTOS.replace("<NFe ", '<NFe xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="x" ');
    expect(() => ler(comXsi)).toThrow("A NF-e tem elemento ou atributo de outro namespace (xsi:schemaLocation");
    expect(() => ler(NFE_COM_IMPOSTOS.replace('<det nItem="1">', '<det nItem="1" xml:lang="pt">'))).toThrow("A NF-e tem elemento ou atributo de outro namespace (xml:lang");
  });
});

describe("Revisão 3 da frente B, H1 e H2: Signature só nos dois lugares, uma em cada", () => {
  const DSIG = "http://www.w3.org/2000/09/xmldsig#";
  const dup = "<dup><nDup>9</nDup><dVenc>2026-12-05</dVenc><vDup>9999.00</vDup></dup>";
  const autorizada = assinarProtocolo(comProtocolo(assinarNFe(NFE_COM_IMPOSTOS, cadeia.emitente)), sefazSp.emitente);
  /** Tira o NFe de onde está e põe dentro do protNFe (a assinatura dele continua conferindo). */
  const nfeNoProtocolo = (proc: string) => {
    const nfe = /<NFe[\s\S]*<\/NFe>/.exec(proc)![0];
    return proc.replace(nfe, "").replace('<protNFe versao="4.00">', `<protNFe versao="4.00">${nfe}`);
  };

  it("H1: NFe movido para dentro do protNFe, com Signature falsa no cobr (antes AUTORIZADA e duplicata de 9.999,00): recusa", () => {
    const comSignatureNoCobr = assinarProtocolo(comProtocolo(assinarNFe(NFE_COM_IMPOSTOS.replace("<cobr>", `<cobr><Signature xmlns="${DSIG}">${dup}</Signature>`), cadeia.emitente)), sefazSp.emitente);
    expect(() => ler(nfeNoProtocolo(comSignatureNoCobr))).toThrow("NF-e inválida: a NFe precisa ser a raiz do arquivo ou filha direta do nfeProc");
  });

  it("H1: NFe legítima dentro do protNFe também é recusada (o NFe é filho direto do nfeProc)", () => {
    expect(() => ler(nfeNoProtocolo(autorizada))).toThrow("NF-e inválida: a NFe precisa ser a raiz do arquivo ou filha direta do nfeProc");
  });

  it("H2: segunda Signature dentro do protNFe, mesmo sem efeito: recusa", () => {
    expect(() => ler(autorizada.replace("</protNFe>", `<Signature xmlns="${DSIG}">${dup}</Signature></protNFe>`))).toThrow("A NF-e tem mais de uma assinatura digital no protocolo da SEFAZ");
  });

  it("nota com e sem protocolo, nos lugares certos, continua aceita", () => {
    expect(ler(autorizada).protocolo.situacao).toBe("AUTORIZADA");
    expect(ler(assinarNFe(NFE_COM_IMPOSTOS, cadeia.emitente)).assinatura.situacao).toBe("VALIDA");
  });
});

describe("Revisão 4 da frente B, I3: lote de envio (enviNFe) recusado com mensagem clara", () => {
  it("enviNFe > NFe assinada: diz para enviar o nfeProc ou a NF-e", () => {
    const nfe = assinarNFe(NFE_COM_IMPOSTOS, cadeia.emitente).replace(/^<\?xml[^>]*\?>\s*/, "");
    const lote = `<?xml version="1.0" encoding="UTF-8"?><enviNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><idLote>1</idLote><indSinc>1</indSinc>${nfe}</enviNFe>`;
    expect(() => ler(lote)).toThrow("Envie o XML da NF-e autorizada (nfeProc) ou a NF-e; lote de envio (enviNFe) não é aceito.");
  });
});
