// Modelos de e-mail: textos padrão e render puro com placeholders {contato} {numero} {valor}
// {vencimento} {link} {empresa}. Placeholder desconhecido ou sem valor vira texto vazio.

export const CHAVES_MODELO = ["INVOICE", "QUOTE", "CREDIT_NOTE", "STATEMENT", "REMINDER_1", "REMINDER_2", "REMINDER_3", "PURCHASE_ORDER", "REMITTANCE", "INVITE", "REPORT", "RESET"] as const;
export type ChaveModelo = (typeof CHAVES_MODELO)[number];

export interface Modelo {
  subject: string;
  body: string;
}

export const PLACEHOLDERS = ["contato", "numero", "valor", "vencimento", "link", "empresa"] as const;
export type VariaveisModelo = Partial<Record<(typeof PLACEHOLDERS)[number], string>> & Record<string, string | undefined>;

export const ROTULO_MODELO: Record<ChaveModelo, string> = {
  INVOICE: "Fatura",
  QUOTE: "Orçamento",
  CREDIT_NOTE: "Nota de crédito",
  STATEMENT: "Extrato do cliente",
  REMINDER_1: "Lembrete de cobrança 1",
  REMINDER_2: "Lembrete de cobrança 2",
  REMINDER_3: "Lembrete de cobrança 3",
  PURCHASE_ORDER: "Pedido de compra",
  REMITTANCE: "Aviso de pagamento",
  INVITE: "Convite de usuário",
  REPORT: "Relatório",
  RESET: "Redefinição de senha",
};

export const MODELOS_PADRAO: Record<ChaveModelo, Modelo> = {
  INVOICE: {
    subject: "Fatura {numero} · {empresa}",
    body: "Olá, {contato}.\n\nSegue a fatura {numero}, no valor de {valor}, com vencimento em {vencimento}.\nVocê pode ver e baixar o documento em {link}.\n\nQualquer dúvida, é só responder este e-mail.\n{empresa}",
  },
  QUOTE: {
    subject: "Orçamento {numero} · {empresa}",
    body: "Olá, {contato}.\n\nSegue o orçamento {numero}, no valor de {valor}, válido até {vencimento}.\nDetalhes em {link}.\n\nFicamos à disposição.\n{empresa}",
  },
  CREDIT_NOTE: {
    subject: "Nota de crédito {numero} · {empresa}",
    body: "Olá, {contato}.\n\nEmitimos a nota de crédito {numero}, no valor de {valor}.\nDocumento em {link}.\n\n{empresa}",
  },
  STATEMENT: {
    subject: "Extrato de lançamentos · {empresa}",
    body: "Olá, {contato}.\n\nSegue o seu extrato com a {empresa}. O saldo em aberto é de {valor}.\nDetalhes em {link}.\n\n{empresa}",
  },
  REMINDER_1: {
    subject: "Lembrete: fatura {numero} vence em {vencimento}",
    body: "Olá, {contato}.\n\nPassando para lembrar que a fatura {numero}, de {valor}, vence em {vencimento}.\nSe já pagou, desconsidere esta mensagem.\n\n{empresa}",
  },
  REMINDER_2: {
    subject: "Fatura {numero} em atraso",
    body: "Olá, {contato}.\n\nNão identificamos o pagamento da fatura {numero}, de {valor}, vencida em {vencimento}.\nSegunda via em {link}.\n\n{empresa}",
  },
  REMINDER_3: {
    subject: "Último aviso: fatura {numero} em atraso",
    body: "Olá, {contato}.\n\nA fatura {numero}, de {valor}, segue em aberto desde {vencimento}.\nPedimos que regularize ou fale conosco para combinar o pagamento.\nSegunda via em {link}.\n\n{empresa}",
  },
  PURCHASE_ORDER: {
    subject: "Pedido de compra {numero} · {empresa}",
    body: "Olá, {contato}.\n\nSegue o pedido de compra {numero}, no valor de {valor}, com entrega prevista para {vencimento}.\nDetalhes em {link}.\n\n{empresa}",
  },
  REMITTANCE: {
    subject: "Pagamento realizado · {numero}",
    body: "Olá, {contato}.\n\nRealizamos o pagamento de {valor} referente a {numero}.\nComprovante em {link}.\n\n{empresa}",
  },
  INVITE: {
    subject: "Convite para acessar o Prummo · {empresa}",
    body: "Olá, {contato}.\n\nVocê foi convidado para acessar o sistema financeiro da {empresa}.\nPara entrar, use o endereço {link}.\n\n{empresa}",
  },
  REPORT: {
    subject: "Relatório · {empresa}",
    body: "Olá, {contato}.\n\nSegue o relatório solicitado.\nTambém disponível em {link}.\n\n{empresa}",
  },
  RESET: {
    subject: "Redefinição de senha · {empresa}",
    body: "Olá, {contato}.\n\nRecebemos um pedido para redefinir a sua senha. Para criar uma nova, use o endereço {link}.\nO link vale por 1 hora. Se você não pediu, ignore este e-mail.\n\n{empresa}",
  },
};

const ESCAPE: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escaparHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESCAPE[c]);

const trocar = (texto: string, vars: VariaveisModelo) => texto.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? "");

/** Assunto e texto com os valores; HTML escapado, com quebras de linha em <br>. */
export function renderModelo(tpl: Modelo, vars: VariaveisModelo): { subject: string; text: string; html: string } {
  const text = trocar(tpl.body, vars);
  const html = escaparHtml(text).replace(/\r?\n/g, "<br>\n");
  return { subject: trocar(tpl.subject, vars).replace(/\s+/g, " ").trim(), text, html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5">${html}</div>` };
}
