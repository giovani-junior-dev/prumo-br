// Código IBGE de município (7 dígitos): as duas primeiras são o código da UF (IBGE 00).
// fiscal-reforma: local do fato gerador de CBS/IBS.

const UF_PELO_CODIGO: Record<string, string> = {
  "11": "RO",
  "12": "AC", "13": "AM", "14": "RR", "15": "PA", "16": "AP", "17": "TO",
  "21": "MA", "22": "PI", "23": "CE", "24": "RN", "25": "PB", "26": "PE",
  "27": "AL", "28": "SE", "29": "BA",
  "31": "MG", "32": "ES", "33": "RJ", "35": "SP",
  "41": "PR", "42": "SC", "43": "RS",
  "50": "MS", "51": "MT", "52": "GO", "53": "DF",
};

/** "4314902" → "RS"; código fora do formato ou com UF desconhecida → null. */
export function ufDoMunicipio(codigoIbge: string): string | null {
  if (!/^\d{7}$/.test(codigoIbge)) return null;
  return UF_PELO_CODIGO[codigoIbge.slice(0, 2)] ?? null;
}

/** 7 dígitos com prefixo de UF conhecida. */
export function municipioValido(codigoIbge: string): boolean {
  return ufDoMunicipio(codigoIbge) !== null;
}
