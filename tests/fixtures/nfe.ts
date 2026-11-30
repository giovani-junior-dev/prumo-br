// XMLs de NF-e gerados para os testes da spec 07 (sem dados reais): CNPJ e chave fictícios.

/** Nota processada (nfeProc) com 1 item, ICMS e 1 duplicata. Emitente com CNPJ. */
export const NFE_SIMPLES = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe">
  <NFe xmlns="http://www.portalfiscal.inf.br/nfe">
    <infNFe Id="NFe35261100000000000191550010000012341000012345" versao="4.00">
      <ide><cUF>35</cUF><natOp>Venda de mercadoria</natOp><mod>55</mod><serie>1</serie><nNF>1234</nNF><dhEmi>2026-11-03T10:15:00-03:00</dhEmi></ide>
      <emit>
        <CNPJ>00000000000191</CNPJ>
        <xNome>Papelaria Teste &amp; Cia Ltda</xNome>
        <enderEmit><xLgr>Rua Um</xLgr><nro>10</nro><xMun>Campinas</xMun><UF>SP</UF><CEP>13000000</CEP></enderEmit>
      </emit>
      <dest><CNPJ>11111111000111</CNPJ><xNome>Empresa Destino</xNome></dest>
      <det nItem="1">
        <prod><cProd>P-01</cProd><xProd>Papel sulfite A4 (caixa)</xProd><NCM>48025610</NCM><CFOP>5102</CFOP><uCom>CX</uCom><qCom>10.0000</qCom><vUnCom>25.5000000000</vUnCom><vProd>255.00</vProd></prod>
        <imposto><ICMS><ICMS00><vICMS>45.90</vICMS></ICMS00></ICMS></imposto>
      </det>
      <total><ICMSTot><vBC>255.00</vBC><vICMS>45.90</vICMS><vProd>255.00</vProd><vDesc>0.00</vDesc><vIPI>0.00</vIPI><vPIS>0.00</vPIS><vCOFINS>0.00</vCOFINS><vNF>255.00</vNF></ICMSTot></total>
      <cobr><fat><nFat>1234</nFat><vOrig>255.00</vOrig><vLiq>255.00</vLiq></fat><dup><nDup>001</nDup><dVenc>2026-12-03</dVenc><vDup>255.00</vDup></dup></cobr>
    </infNFe>
  </NFe>
  <protNFe versao="4.00"><infProt><chNFe>35261100000000000191550010000012341000012345</chNFe><nProt>135260000000001</nProt><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe>
</nfeProc>`;

/** Só a NFe (sem protocolo), com prefixo de namespace, 2 itens com desconto, IPI, PIS, COFINS e 3 duplicatas. Emitente com CPF. */
export const NFE_PARCELADA = `<?xml version="1.0" encoding="UTF-8"?>
<!-- nota de teste -->
<nfe:NFe xmlns:nfe="http://www.portalfiscal.inf.br/nfe">
  <nfe:infNFe Id="NFe41261000012345678909550020000098761000098765" versao="4.00">
    <nfe:ide><nfe:serie>2</nfe:serie><nfe:nNF>9876</nfe:nNF><nfe:dhEmi>2026-10-20T08:00:00-03:00</nfe:dhEmi></nfe:ide>
    <nfe:emit><nfe:CPF>12345678909</nfe:CPF><nfe:xNome><![CDATA[Produtor Rural João <Teste>]]></nfe:xNome></nfe:emit>
    <nfe:det nItem="1"><nfe:prod><nfe:xProd>Milho em grão</nfe:xProd><nfe:NCM>10059010</nfe:NCM><nfe:qCom>100</nfe:qCom><nfe:vUnCom>12.34</nfe:vUnCom><nfe:vProd>1234.00</nfe:vProd><nfe:vDesc>34.00</nfe:vDesc></nfe:prod></nfe:det>
    <nfe:det nItem="2"><nfe:prod><nfe:xProd>Frete do milho</nfe:xProd><nfe:NCM>00000000</nfe:NCM><nfe:qCom>1.5</nfe:qCom><nfe:vUnCom>200.00</nfe:vUnCom><nfe:vProd>300.00</nfe:vProd></nfe:prod></nfe:det>
    <nfe:total><nfe:ICMSTot><nfe:vICMS>0.00</nfe:vICMS><nfe:vProd>1534.00</nfe:vProd><nfe:vDesc>34.00</nfe:vDesc><nfe:vIPI>15.00</nfe:vIPI><nfe:vPIS>9.75</nfe:vPIS><nfe:vCOFINS>45.00</nfe:vCOFINS><nfe:vNF>1515.00</nfe:vNF></nfe:ICMSTot></nfe:total>
    <nfe:cobr>
      <nfe:dup><nfe:nDup>001</nfe:nDup><nfe:dVenc>2026-11-20</nfe:dVenc><nfe:vDup>505.00</nfe:vDup></nfe:dup>
      <nfe:dup><nfe:nDup>002</nfe:nDup><nfe:dVenc>2026-12-20</nfe:dVenc><nfe:vDup>505.00</nfe:vDup></nfe:dup>
      <nfe:dup><nfe:nDup>003</nfe:nDup><nfe:dVenc>2027-01-20</nfe:dVenc><nfe:vDup>505.00</nfe:vDup></nfe:dup>
    </nfe:cobr>
  </nfe:infNFe>
</nfe:NFe>`;

/**
 * Spec 13: nota com ICMS, PIS, COFINS e IPI por item, frete e 2 duplicatas; chave com DV certo, totais que
 * fecham (vNF = vProd − vDesc + vIPI + vFrete). Emitente com CNPJ fictício.
 */
export const NFE_COM_IMPOSTOS = `<?xml version="1.0" encoding="UTF-8"?>
<NFe xmlns="http://www.portalfiscal.inf.br/nfe">
  <infNFe Id="NFe35261111222333000181550010000043211123456781" versao="4.00">
    <ide><cUF>35</cUF><natOp>Venda</natOp><mod>55</mod><serie>1</serie><nNF>4321</nNF><dhEmi>2026-11-05T09:00:00-03:00</dhEmi></ide>
    <emit><CNPJ>11222333000181</CNPJ><xNome>Distribuidora Fictícia de Alimentos Ltda</xNome></emit>
    <dest><CNPJ>11111111000111</CNPJ><xNome>Empresa Destino</xNome></dest>
    <det nItem="1">
      <prod><cProd>CF-1</cProd><xProd>Café torrado 500 g</xProd><NCM>09012100</NCM><qCom>20</qCom><vUnCom>15.00</vUnCom><vProd>300.00</vProd><vFrete>20.00</vFrete></prod>
      <imposto>
        <ICMS><ICMS00><orig>0</orig><CST>00</CST><vBC>300.00</vBC><pICMS>12.00</pICMS><vICMS>36.00</vICMS></ICMS00></ICMS>
        <IPI><IPITrib><vIPI>15.00</vIPI></IPITrib></IPI>
        <PIS><PISAliq><CST>01</CST><vPIS>4.95</vPIS></PISAliq></PIS>
        <COFINS><COFINSAliq><CST>01</CST><vCOFINS>22.80</vCOFINS></COFINSAliq></COFINS>
      </imposto>
    </det>
    <det nItem="2">
      <prod><cProd>AC-1</cProd><xProd>Açúcar cristal 1 kg</xProd><NCM>17019900</NCM><qCom>10</qCom><vUnCom>8.50</vUnCom><vProd>85.00</vProd><vDesc>5.00</vDesc></prod>
      <imposto>
        <ICMS><ICMS00><orig>0</orig><CST>00</CST><vBC>80.00</vBC><pICMS>12.00</pICMS><vICMS>9.60</vICMS></ICMS00></ICMS>
        <PIS><PISAliq><CST>01</CST><vPIS>1.32</vPIS></PISAliq></PIS>
        <COFINS><COFINSAliq><CST>01</CST><vCOFINS>6.08</vCOFINS></COFINSAliq></COFINS>
      </imposto>
    </det>
    <total><ICMSTot><vBC>380.00</vBC><vICMS>45.60</vICMS><vICMSDeson>0.00</vICMSDeson><vST>0.00</vST><vProd>385.00</vProd><vFrete>20.00</vFrete><vSeg>0.00</vSeg><vDesc>5.00</vDesc><vII>0.00</vII><vIPI>15.00</vIPI><vPIS>6.27</vPIS><vCOFINS>28.88</vCOFINS><vOutro>0.00</vOutro><vNF>415.00</vNF></ICMSTot></total>
    <cobr>
      <dup><nDup>001</nDup><dVenc>2026-12-05</dVenc><vDup>207.50</vDup></dup>
      <dup><nDup>002</nDup><dVenc>2027-01-05</dVenc><vDup>207.50</vDup></dup>
    </cobr>
  </infNFe>
</NFe>`;

/**
 * Spec 13: a nota (NFe, assinada ou não) dentro do nfeProc com o protocolo da SEFAZ (cStat 100 = uso autorizado).
 * O digVal do protocolo é o DigestValue da assinatura da nota (M1); `digVal` troca esse valor (protocolo forjado).
 */
export function comProtocolo(xml: string, cStat = "100", motivo = "Autorizado o uso da NF-e", digVal?: string): string {
  const chave = /Id="NFe([0-9A-Z]{44})"/.exec(xml)![1];
  const corpo = xml.replace(/^<\?xml[^>]*>\s*/, "");
  const dig = digVal ?? /<DigestValue>([^<]+)</.exec(xml)?.[1];
  return `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">${corpo}<protNFe versao="4.00"><infProt Id="ID135260000004321"><tpAmb>1</tpAmb><chNFe>${chave}</chNFe><dhRecbto>2026-11-05T09:01:00-03:00</dhRecbto><nProt>135260000004321</nProt>${dig ? `<digVal>${dig}</digVal>` : ""}<cStat>${cStat}</cStat><xMotivo>${motivo}</xMotivo></infProt></protNFe></nfeProc>`;
}

/** Revisão B4: nota de R$ 1.000,00 com ICMS de R$ 120,00 e só 3 duplicatas de R$ 50,00 (soma diferente do vNF). */
export const NFE_MIL_TRES_DUPLICATAS = `<?xml version="1.0" encoding="UTF-8"?>
<NFe xmlns="http://www.portalfiscal.inf.br/nfe">
  <infNFe Id="NFe35261111222333000181550010000043211123456781" versao="4.00">
    <ide><cUF>35</cUF><natOp>Venda</natOp><mod>55</mod><serie>1</serie><nNF>4321</nNF><dhEmi>2026-11-05T09:00:00-03:00</dhEmi></ide>
    <emit><CNPJ>11222333000181</CNPJ><xNome>Distribuidora Fictícia de Alimentos Ltda</xNome></emit>
    <det nItem="1">
      <prod><cProd>EQ-1</cProd><xProd>Equipamento</xProd><NCM>84000000</NCM><qCom>1</qCom><vUnCom>1000.00</vUnCom><vProd>1000.00</vProd></prod>
      <imposto><ICMS><ICMS00><orig>0</orig><CST>00</CST><vBC>1000.00</vBC><pICMS>12.00</pICMS><vICMS>120.00</vICMS></ICMS00></ICMS></imposto>
    </det>
    <total><ICMSTot><vBC>1000.00</vBC><vICMS>120.00</vICMS><vProd>1000.00</vProd><vDesc>0.00</vDesc><vNF>1000.00</vNF></ICMSTot></total>
    <cobr>
      <dup><nDup>001</nDup><dVenc>2026-12-05</dVenc><vDup>50.00</vDup></dup>
      <dup><nDup>002</nDup><dVenc>2027-01-05</dVenc><vDup>50.00</vDup></dup>
      <dup><nDup>003</nDup><dVenc>2027-02-05</dVenc><vDup>50.00</vDup></dup>
    </cobr>
  </infNFe>
</NFe>`;
