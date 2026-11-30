// Spec 13 (M1): autorizadoras da NF-e (SEFAZ autorizadoras, SVAN, SVRS, SVC-AN, SVC-RS e Ambiente Nacional).
// O protocolo (protNFe) só vale como autorização quando assinado por certificado de uma delas. Fonte e data
// da coleta em src/lib/contabil/icp-brasil/ORIGEM.md.

export interface AutorizadoraNFe {
  /** base do CNPJ (8 posições) do titular do certificado */
  cnpjBase: string;
  nome: string;
  /** autorizadores do Portal Nacional da NF-e atendidos por este titular */
  autorizadores: string[];
}

export const AUTORIZADORAS_NFE: readonly AutorizadoraNFe[] = [
  { cnpjBase: "04312377", nome: "Secretaria de Estado da Fazenda do Amazonas", autorizadores: ["AM"] },
  { cnpjBase: "13937073", nome: "Secretaria da Fazenda do Estado da Bahia", autorizadores: ["BA"] },
  { cnpjBase: "01409655", nome: "Secretaria de Estado da Economia de Goiás", autorizadores: ["GO"] },
  { cnpjBase: "16907746", nome: "Secretaria de Estado de Fazenda de Minas Gerais", autorizadores: ["MG"] },
  { cnpjBase: "02935843", nome: "Secretaria de Estado de Fazenda de Mato Grosso do Sul", autorizadores: ["MS"] },
  { cnpjBase: "58290502", nome: "Secretaria de Estado de Fazenda de Mato Grosso", autorizadores: ["MT"] },
  { cnpjBase: "10572014", nome: "Secretaria da Fazenda de Pernambuco", autorizadores: ["PE"] },
  { cnpjBase: "76545011", nome: "CELEPAR, operadora da NF-e da Secretaria da Fazenda do Paraná", autorizadores: ["PR"] },
  { cnpjBase: "87958674", nome: "Secretaria da Fazenda do Rio Grande do Sul", autorizadores: ["RS", "SVRS", "SVC-RS"] },
  { cnpjBase: "87124582", nome: "PROCERGS, operadora da SEFAZ-RS, da SVRS e da SVC-RS", autorizadores: ["RS", "SVRS", "SVC-RS"] },
  { cnpjBase: "46377222", nome: "Secretaria da Fazenda e Planejamento de São Paulo", autorizadores: ["SP"] },
  { cnpjBase: "00394460", nome: "Ministério da Fazenda (Receita Federal), Ambiente Nacional", autorizadores: ["AN", "SVAN", "SVC-AN"] },
  { cnpjBase: "33683111", nome: "SERPRO, operador do Ambiente Nacional, da SVAN e da SVC-AN", autorizadores: ["AN", "SVAN", "SVC-AN"] },
];

/** Autorizadora pelo CNPJ (base de 8 posições) do certificado; undefined quando não é autorizadora. */
export function autorizadoraDoCnpj(cnpj: string): AutorizadoraNFe | undefined {
  const limpo = cnpj.toUpperCase().replace(/[^0-9A-Z]/g, "");
  if (limpo.length !== 14) return undefined;
  return AUTORIZADORAS_NFE.find((a) => a.cnpjBase === limpo.slice(0, 8));
}
