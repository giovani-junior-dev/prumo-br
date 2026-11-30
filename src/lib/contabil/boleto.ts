// Boleto de cobrança [V28, S16] (spec 13, Z2): nosso número, código de barras de 44 dígitos (DV
// geral módulo 11), linha digitável de 47 dígitos (DVs dos campos módulo 10) e as barras do
// Intercalado 2 de 5, no padrão FEBRABAN. As 25 posições do campo livre são de cada banco: aqui
// estão Banco do Brasil (convênio de 7 dígitos), Santander, Caixa (SIGCB), Bradesco e Itaú.
// Código de barras: banco(3) moeda(1) DV(1) fator de vencimento(4) valor(10) campo livre(25).

const digitos = (s: string) => (s ?? "").replace(/\D/g, "");

export interface BancoBoleto {
  nome: string;
  /** dígito do código do banco, impresso na ficha ("341-7") */
  dv: string;
  /** dados da cobrança que o banco usa no campo livre */
  usa: ("agencia" | "conta" | "carteira" | "convenio")[];
  /** maior nosso número sequencial que cabe no campo livre */
  maxSequencial: number;
}

export const BANCOS_BOLETO: Record<string, BancoBoleto> = {
  "001": { nome: "Banco do Brasil", dv: "9", usa: ["agencia", "conta", "carteira", "convenio"], maxSequencial: 9_999_999_999 },
  "033": { nome: "Santander", dv: "7", usa: ["agencia", "carteira", "convenio"], maxSequencial: 999_999_999_999 },
  "104": { nome: "Caixa Econômica Federal", dv: "0", usa: ["agencia", "convenio"], maxSequencial: 999_999_999_999_999 },
  "237": { nome: "Bradesco", dv: "2", usa: ["agencia", "conta", "carteira"], maxSequencial: 99_999_999_999 },
  "341": { nome: "Itaú", dv: "7", usa: ["agencia", "conta", "carteira"], maxSequencial: 99_999_999 },
};

/** Dados de cobrança da conta bancária (spec 07: banco, agência, conta; spec 13: carteira e convênio). */
export interface DadosCobranca {
  banco: string;
  agencia: string;
  conta: string;
  carteira: string;
  convenio: string;
}

/** DV módulo 10 (pesos 2 e 1 da direita para a esquerda; produto acima de 9 soma os algarismos). */
export function modulo10(numero: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = numero.length - 1; i >= 0; i--) {
    const p = Number(numero[i]) * peso;
    soma += p > 9 ? Math.floor(p / 10) + (p % 10) : p;
    peso = peso === 2 ? 1 : 2;
  }
  return (10 - (soma % 10)) % 10;
}

/** Soma do módulo 11 com pesos de 2 até `base`, da direita para a esquerda. */
function soma11(numero: string, base = 9): number {
  let soma = 0;
  let peso = 2;
  for (let i = numero.length - 1; i >= 0; i--) {
    soma += Number(numero[i]) * peso;
    peso = peso === base ? 2 : peso + 1;
  }
  return soma;
}

/** DV geral do código de barras (módulo 11, pesos 2 a 9): 0, 10 e 11 viram 1. */
export function modulo11Barras(numero: string): number {
  const dv = 11 - (soma11(numero) % 11);
  return dv === 0 || dv === 10 || dv === 11 ? 1 : dv;
}

const DIA = 86_400_000;
const BASE_FATOR = Date.UTC(1997, 9, 7);

/**
 * Fator de vencimento: dias desde 07/10/1997. Depois de 9999 (21/02/2025) a contagem recomeça em
 * 1000 (22/02/2025), como a FEBRABAN definiu.
 */
export function fatorVencimento(vencimento: Date): string {
  const dias = Math.round((Date.UTC(vencimento.getUTCFullYear(), vencimento.getUTCMonth(), vencimento.getUTCDate()) - BASE_FATOR) / DIA);
  if (dias < 1000) throw new Error("Vencimento do boleto anterior a 03/07/2000.");
  return String(dias > 9999 ? ((dias - 1000) % 9000) + 1000 : dias);
}

/** "1234-5" ou "12345" → número sem o dígito (o último algarismo é o dígito quando há hífen). */
function semDigito(s: string): string {
  const t = (s ?? "").trim();
  const m = /^(.*?)[-\s][0-9xX]$/.exec(t);
  return digitos(m ? m[1] : t);
}

const pad = (v: string | number, n: number) => {
  const d = typeof v === "number" ? String(v) : digitos(v);
  if (d.length > n) throw new Error(`"${v}" não cabe em ${n} dígitos do boleto.`);
  return d.padStart(n, "0");
};

/** DV do nosso número do Bradesco: módulo 11 base 7 sobre carteira + nosso número; resto 1 → P, 0 → 0. */
export function dvNossoNumeroBradesco(carteira: string, nossoNumero: string): string {
  const resto = soma11(pad(carteira, 2) + pad(nossoNumero, 11), 7) % 11;
  return resto === 0 ? "0" : resto === 1 ? "P" : String(11 - resto);
}

/** DV do nosso número do Santander: módulo 11 pesos 2 a 9; resto 0 ou 1 → 0, resto 10 → 1. */
export function dvNossoNumeroSantander(nossoNumero: string): string {
  const resto = soma11(pad(nossoNumero, 12)) % 11;
  return resto === 0 || resto === 1 ? "0" : resto === 10 ? "1" : String(11 - resto);
}

/** DV da Caixa (código do beneficiário e campo livre SIGCB): 11 − resto; acima de 9 vira 0. */
export function dvCaixa(numero: string): string {
  const dv = 11 - (soma11(numero) % 11);
  return String(dv > 9 ? 0 : dv);
}

/** DAC do Itaú (módulo 10) sobre agência + conta + carteira + nosso número. */
export function dacItau(agencia: string, conta: string, carteira: string, nossoNumero: string): string {
  // Carteiras escriturais e de cobrança direta: o DAC usa só carteira + nosso número.
  const base = ["126", "131", "146", "150", "168"].includes(pad(carteira, 3)) ? pad(carteira, 3) + pad(nossoNumero, 8) : pad(agencia, 4) + pad(conta, 5) + pad(carteira, 3) + pad(nossoNumero, 8);
  return String(modulo10(base));
}

/** O que falta nos dados de cobrança da conta; vazio = pode emitir. */
export function faltasCobranca(d: DadosCobranca): string[] {
  const banco = BANCOS_BOLETO[digitos(d.banco)];
  if (!banco) return [`Boleto do banco ${d.banco || "(sem código)"}: o campo livre deste banco não está no sistema. Bancos com boleto: ${Object.entries(BANCOS_BOLETO).map(([k, b]) => `${k} ${b.nome}`).join(", ")}.`];
  const faltas: string[] = [];
  if (banco.usa.includes("agencia") && !semDigito(d.agencia)) faltas.push("Informe a agência da conta de cobrança.");
  if (banco.usa.includes("conta") && !semDigito(d.conta)) faltas.push("Informe o número da conta de cobrança.");
  if (banco.usa.includes("carteira") && !digitos(d.carteira)) faltas.push("Informe a carteira de cobrança.");
  if (banco.usa.includes("convenio") && !digitos(d.convenio)) faltas.push(digitos(d.banco) === "001" ? "Informe o convênio de 7 dígitos do Banco do Brasil." : "Informe o código do beneficiário (convênio de cobrança).");
  if (digitos(d.banco) === "001" && digitos(d.convenio) && digitos(d.convenio).length !== 7) faltas.push("O boleto do Banco do Brasil usa convênio de 7 dígitos.");
  if (digitos(d.banco) === "104" && digitos(d.convenio).length > 6) faltas.push("O código do beneficiário da Caixa tem 6 dígitos.");
  if (digitos(d.banco) === "033" && digitos(d.convenio).length > 7) faltas.push("O código do beneficiário do Santander tem 7 dígitos.");
  return faltas;
}

export interface NossoNumero {
  /** sequencial com zeros, sem DV */
  numero: string;
  /** como sai na ficha (com DV quando o banco usa) */
  impresso: string;
  /** como vai no arquivo de remessa e volta no retorno (só dígitos e DV) */
  arquivo: string;
}

/** Nosso número do banco a partir do sequencial da conta de cobrança. */
export function nossoNumero(d: DadosCobranca, sequencial: number): NossoNumero {
  const banco = digitos(d.banco);
  const b = BANCOS_BOLETO[banco];
  if (!b) throw new Error(faltasCobranca(d)[0]);
  if (!Number.isInteger(sequencial) || sequencial < 1 || sequencial > b.maxSequencial) throw new Error("Nosso número fora da faixa do banco.");
  switch (banco) {
    case "001": {
      const n = pad(d.convenio, 7) + pad(sequencial, 10);
      return { numero: n, impresso: n, arquivo: n };
    }
    case "033": {
      const n = pad(sequencial, 12);
      const dv = dvNossoNumeroSantander(n);
      return { numero: n, impresso: `${n}-${dv}`, arquivo: n + dv };
    }
    case "104": {
      const n = "14" + pad(sequencial, 15);
      return { numero: n, impresso: n, arquivo: n };
    }
    case "237": {
      const n = pad(sequencial, 11);
      const dv = dvNossoNumeroBradesco(d.carteira, n);
      return { numero: n, impresso: `${pad(d.carteira, 2)}/${n}-${dv}`, arquivo: n + dv };
    }
    default: {
      // 341
      const n = pad(sequencial, 8);
      const dac = dacItau(semDigito(d.agencia), semDigito(d.conta), d.carteira, n);
      return { numero: n, impresso: `${pad(d.carteira, 3)}/${n}-${dac}`, arquivo: n + dac };
    }
  }
}

/** Campo livre (posições 20 a 44 do código de barras), no layout de cada banco. */
export function campoLivre(d: DadosCobranca, sequencial: number): string {
  const banco = digitos(d.banco);
  const nn = nossoNumero(d, sequencial);
  let campo: string;
  switch (banco) {
    case "001":
      campo = "000000" + nn.numero + pad(d.carteira, 2);
      break;
    case "033":
      campo = "9" + pad(d.convenio, 7) + nn.arquivo + "0" + pad(d.carteira || "101", 3);
      break;
    case "104": {
      const benef = pad(d.convenio, 6);
      const seq = nn.numero.slice(2);
      const semDv = benef + dvCaixa(benef) + seq.slice(0, 3) + "1" + seq.slice(3, 6) + "4" + seq.slice(6, 15);
      campo = semDv + dvCaixa(semDv);
      break;
    }
    case "237":
      campo = pad(semDigito(d.agencia), 4) + pad(d.carteira, 2) + nn.numero + pad(semDigito(d.conta), 7) + "0";
      break;
    default: {
      const ag = pad(semDigito(d.agencia), 4);
      const ct = pad(semDigito(d.conta), 5);
      campo = pad(d.carteira, 3) + nn.numero + dacItau(ag, ct, d.carteira, nn.numero) + ag + ct + String(modulo10(ag + ct)) + "000";
    }
  }
  if (campo.length !== 25) throw new Error(`Campo livre com ${campo.length} posições (esperado 25).`);
  return campo;
}

/** Código de barras de 44 dígitos: banco, moeda 9, DV geral, fator, valor em centavos e campo livre. */
export function codigoDeBarras(banco: string, vencimento: Date, valor: number, livre: string): string {
  if (!Number.isInteger(valor) || valor <= 0) throw new Error("O valor do boleto precisa ser maior que zero.");
  if (valor > 9_999_999_999) throw new Error("O valor passa do máximo do boleto (R$ 99.999.999,99).");
  if (!/^\d{25}$/.test(livre)) throw new Error("O campo livre do boleto tem 25 dígitos.");
  const semDv = pad(banco, 3) + "9" + fatorVencimento(vencimento) + pad(valor, 10) + livre;
  return semDv.slice(0, 4) + modulo11Barras(semDv) + semDv.slice(4);
}

/** Linha digitável (47 dígitos) do código de barras: três campos com DV módulo 10, DV geral, fator e valor. */
export function linhaDigitavel(codigo: string): string {
  if (!/^\d{44}$/.test(codigo)) throw new Error("O código de barras tem 44 dígitos.");
  const c1 = codigo.slice(0, 4) + codigo.slice(19, 24);
  const c2 = codigo.slice(24, 34);
  const c3 = codigo.slice(34, 44);
  return c1 + modulo10(c1) + c2 + modulo10(c2) + c3 + modulo10(c3) + codigo[4] + codigo.slice(5, 19);
}

/** "00190.50095 40144.816069 06809.350314 3 37370000000100" */
export function formatarLinha(linha: string): string {
  const l = digitos(linha);
  return `${l.slice(0, 5)}.${l.slice(5, 10)} ${l.slice(10, 15)}.${l.slice(15, 21)} ${l.slice(21, 26)}.${l.slice(26, 32)} ${l[32]} ${l.slice(33)}`;
}

/** Código de barras de volta a partir da linha digitável; erro se algum DV não confere. */
export function codigoDaLinha(linha: string): string {
  const l = digitos(linha);
  if (l.length !== 47) throw new Error("A linha digitável tem 47 dígitos.");
  const campos: [string, string][] = [
    [l.slice(0, 9), l[9]],
    [l.slice(10, 20), l[20]],
    [l.slice(21, 31), l[31]],
  ];
  if (campos.some(([c, dv]) => String(modulo10(c)) !== dv)) throw new Error("Linha digitável com dígito verificador errado.");
  const codigo = l.slice(0, 4) + l[32] + l.slice(33) + l.slice(4, 9) + l.slice(10, 20) + l.slice(21, 31);
  if (String(modulo11Barras(codigo.slice(0, 4) + codigo.slice(5))) !== codigo[4]) throw new Error("Linha digitável com dígito geral errado.");
  return codigo;
}

export interface BoletoMontado {
  nossoNumero: NossoNumero;
  codigoBarras: string;
  linhaDigitavel: string;
  /** "0001/12345-6" na ficha: agência e código do beneficiário */
  agenciaCodigo: string;
  /** "341-7" */
  bancoComDv: string;
}

/** Banco com o dígito ("341-7") e "agência/código do beneficiário" da ficha. */
export function identificacaoBeneficiario(d: DadosCobranca): { bancoComDv: string; agenciaCodigo: string } {
  const banco = digitos(d.banco);
  const b = BANCOS_BOLETO[banco];
  const codigoBenef = b?.usa.includes("convenio") && banco !== "001" ? digitos(d.convenio) : (d.conta ?? "").trim();
  return { bancoComDv: `${banco}-${b?.dv ?? ""}`, agenciaCodigo: `${(d.agencia ?? "").trim()}/${codigoBenef}` };
}

/** Boleto completo a partir dos dados de cobrança, do sequencial, do vencimento e do valor (centavos). */
export function montarBoleto(d: DadosCobranca, sequencial: number, vencimento: Date, valor: number): BoletoMontado {
  const faltas = faltasCobranca(d);
  if (faltas.length) throw new Error(faltas.join(" "));
  const codigo = codigoDeBarras(digitos(d.banco), vencimento, valor, campoLivre(d, sequencial));
  return { nossoNumero: nossoNumero(d, sequencial), codigoBarras: codigo, linhaDigitavel: linhaDigitavel(codigo), ...identificacaoBeneficiario(d) };
}

// Intercalado 2 de 5: cada dígito tem 5 elementos, 2 largos (L) e 3 estreitos (E). Em cada par, o
// primeiro dígito vai nas barras e o segundo nos espaços. Início EEEE, fim LEE.
const PADRAO_I25 = ["EELLE", "LEEEL", "ELEEL", "LLEEE", "EELEL", "LELEE", "ELLEE", "EEELL", "LEELE", "ELELE"];
/** Largura do elemento largo em módulos (o estreito vale 1). */
export const LARGO_I25 = 3;

/**
 * Larguras (em módulos) dos elementos do Intercalado 2 de 5, alternando barra e espaço e começando
 * por barra: início, pares de dígitos e fim.
 */
export function barrasI25(codigo: string): number[] {
  if (!/^\d+$/.test(codigo) || codigo.length % 2) throw new Error("O Intercalado 2 de 5 precisa de uma quantidade par de dígitos.");
  const w = (c: string) => (c === "L" ? LARGO_I25 : 1);
  const out = [1, 1, 1, 1];
  for (let i = 0; i < codigo.length; i += 2) {
    const barras = PADRAO_I25[Number(codigo[i])];
    const espacos = PADRAO_I25[Number(codigo[i + 1])];
    for (let k = 0; k < 5; k++) out.push(w(barras[k]), w(espacos[k]));
  }
  out.push(LARGO_I25, 1, 1);
  return out;
}

/** Ficha de compensação do boleto, como sai no PDF e na página pública. */
export interface FichaBoleto {
  /** "341-7" */
  banco: string;
  bancoNome: string;
  /** linha digitável formatada */
  linhaDigitavel: string;
  codigoBarras: string;
  vencimento: string;
  /** centavos */
  valor: number;
  nossoNumero: string;
  agenciaCodigo: string;
  carteira: string;
  numeroDocumento: string;
  dataDocumento: string;
  dataProcessamento: string;
  localPagamento: string;
  instrucoes: string;
  beneficiario: { nome: string; documento: string; endereco: string };
  pagador: { nome: string; documento: string; endereco: string };
}
