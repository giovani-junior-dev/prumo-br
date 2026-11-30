// Regras puras de contatos: CPF/CNPJ, chave Pix, links para sistemas externos e plano de mescla.

const digitos = (s: string) => s.replace(/\D/g, "");

/** CPF com os dois dígitos verificadores; aceita com ou sem pontuação. */
export function validarCpf(valor: string): boolean {
  const d = digitos(valor);
  if (!/^\d{11}$/.test(valor.replace(/[.\-\s]/g, "")) || /^(\d)\1{10}$/.test(d)) return false;
  const dv = (n: number) => {
    let soma = 0;
    for (let i = 0; i < n; i++) soma += Number(d[i]) * (n + 1 - i);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}

/**
 * CNPJ com os dois dígitos verificadores; aceita com ou sem pontuação e também o CNPJ alfanumérico
 * (letras nas 12 primeiras posições, valor = código ASCII − 48; os dígitos verificadores são números).
 */
export function validarCnpj(valor: string): boolean {
  const c = valor.toUpperCase().replace(/[./\-\s]/g, "");
  if (!/^[0-9A-Z]{12}\d{2}$/.test(c) || /^(\d)\1{13}$/.test(c)) return false;
  const v = (i: number) => c.charCodeAt(i) - 48;
  const dv = (n: number) => {
    let soma = 0;
    for (let i = 0; i < n; i++) soma += v(i) * (((n - 1 - i) % 8) + 2);
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === v(12) && dv(13) === v(13);
}

/** "CPF", "CNPJ" ou null quando o documento não é válido. */
export function tipoDocumento(valor: string): "CPF" | "CNPJ" | null {
  if (validarCpf(valor)) return "CPF";
  if (validarCnpj(valor)) return "CNPJ";
  return null;
}

/** Documento só com números e letras, para comparar e montar link. */
export const documentoLimpo = (valor: string) => valor.toUpperCase().replace(/[^0-9A-Z]/g, "");

// ---------- Chave Pix ----------


export const TIPOS_CHAVE_PIX = { CPF: "CPF", CNPJ: "CNPJ", EMAIL: "E-mail", TELEFONE: "Telefone", ALEATORIA: "Chave aleatória" } as const;
export type TipoChavePix = keyof typeof TIPOS_CHAVE_PIX;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Telefone da chave: +55, DDD e número (8 ou 9 dígitos), sem espaços nem traços. */
const telefonePix = (chave: string) => chave.replace(/[\s()\-.]/g, "");

/** Mensagem de erro da chave Pix para o tipo, ou null quando é válida. */
export function validarChavePix(tipo: string, chave: string): string | null {
  const v = chave.trim();
  if (!(tipo in TIPOS_CHAVE_PIX)) return "Escolha o tipo da chave Pix.";
  if (!v) return "Informe a chave Pix.";
  switch (tipo as TipoChavePix) {
    case "CPF":
      return validarCpf(v) ? null : "Chave Pix: CPF inválido.";
    case "CNPJ":
      return validarCnpj(v) ? null : "Chave Pix: CNPJ inválido.";
    case "EMAIL":
      return EMAIL.test(v) && v.length <= 77 ? null : "Chave Pix: e-mail inválido.";
    case "TELEFONE":
      return /^\+55[1-9]{2}\d{8,9}$/.test(telefonePix(v)) ? null : "Chave Pix: telefone deve ter +55, DDD e número.";
    case "ALEATORIA":
      return UUID.test(v) ? null : "Chave Pix: chave aleatória deve ter o formato 8-4-4-4-12.";
  }
}

/** Forma gravada da chave: CPF/CNPJ só com números, e-mail e aleatória em minúsculas, telefone +55DDDNÚMERO. */
export function normalizarChavePix(tipo: string, chave: string): string {
  const v = chave.trim();
  if (tipo === "CPF") return digitos(v);
  if (tipo === "CNPJ") return documentoLimpo(v);
  if (tipo === "TELEFONE") return telefonePix(v);
  if (tipo === "EMAIL" || tipo === "ALEATORIA") return v.toLowerCase();
  return v;
}

// ---------- Conta bancária ----------

export const TIPOS_CONTA_BANCARIA = { CC: "Conta corrente", CP: "Conta poupança" } as const;

// ---------- Links para sistemas externos ----------

export const MARCADORES_LINK = ["documento", "nome", "email"] as const;

export interface DadosLink {
  document: string;
  name: string;
  email: string;
}

const httpOuHttps = (url: string) => {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
};

/**
 * URL do link com {documento}, {nome} e {email} trocados e codificados. Null quando o resultado não
 * é http nem https (o modelo não pode virar javascript: ou data:).
 */
export function montarLink(modelo: string, c: DadosLink): string | null {
  const valores: Record<string, string> = { documento: documentoLimpo(c.document), nome: c.name, email: c.email };
  const url = modelo.trim().replace(/\{(documento|nome|email)\}/g, (_, k: string) => encodeURIComponent(valores[k] ?? ""));
  return /^https?:\/\//i.test(url) && httpOuHttps(url) ? url : null;
}

/** Erro do modelo de link, ou null quando serve. */
export function validarModeloLink(modelo: string): string | null {
  const m = modelo.trim();
  if (!/^https?:\/\//i.test(m)) return "O link precisa começar com http:// ou https://.";
  const desconhecidos = [...m.matchAll(/\{([^}]*)\}/g)].map((x) => x[1]).filter((k) => !(MARCADORES_LINK as readonly string[]).includes(k));
  if (desconhecidos.length) return `Marcador desconhecido: {${desconhecidos[0]}}. Use {documento}, {nome} ou {email}.`;
  return montarLink(m, { document: "00000000000", name: "Nome", email: "a@b.com" }) ? null : "Link inválido.";
}

// ---------- Mescla ----------

export interface ContagemMescla {
  documentos: number;
  lancamentos: number;
  notas: number;
  projetos: number;
  anexos: number;
}

const ROTULOS_MESCLA: [keyof ContagemMescla, string, string][] = [
  ["documentos", "documento", "documentos"],
  ["lancamentos", "linha do razão", "linhas do razão"],
  ["notas", "nota", "notas"],
  ["projetos", "projeto", "projetos"],
  ["anexos", "anexo", "anexos"],
];

/** O que vai mudar ao mesclar, uma linha por tipo de registro, na ordem de exibição. */
export function planoMescla(c: ContagemMescla): { chave: keyof ContagemMescla; quantidade: number; texto: string }[] {
  return ROTULOS_MESCLA.map(([chave, um, varios]) => ({ chave, quantidade: c[chave], texto: `${c[chave]} ${c[chave] === 1 ? um : varios}` }));
}
