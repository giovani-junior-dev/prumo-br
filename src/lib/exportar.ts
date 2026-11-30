import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { Report } from "@/lib/servicos/relatorios";
import { formatBRL, formatNum } from "@/lib/contabil/dinheiro";
import { paraWinAnsi } from "@/lib/pdf-texto";
import { barrasI25, type FichaBoleto } from "@/lib/contabil/boleto";
import { protegerFormula } from "@/lib/contabil/csv";

// ---------- CSV (padrão brasileiro: ; e vírgula decimal, com BOM para o Excel) ----------
// Texto que viraria fórmula na planilha sai com o prefixo ' — regra única em protegerFormula
// (src/lib/contabil/csv.ts); número formatado no padrão pt-BR continua número.

function csvCell(v: string | number | null): string {
  if (v === null || v === undefined) return "";
  let s = typeof v === "number" ? formatNum(v) : String(v);
  if (typeof v !== "number") s = protegerFormula(s);
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(columns: string[], rows: (string | number | null)[][]): string {
  return "﻿" + [columns, ...rows].map((r) => r.map(csvCell).join(";")).join("\r\n");
}

export function reportToCsv(r: Report): string {
  return toCsv(r.columns, r.rows.filter((x) => x.kind !== "blank").map((x) => x.cells));
}

/**
 * Cabeçalho Content-Disposition único para respostas com arquivo: filename em ASCII seguro
 * (sem aspas, barra ou controle, até 150) e filename* com o nome original em UTF-8.
 */
export function contentDisposition(tipo: "inline" | "attachment", nome: string): string {
  const ascii = nome.replace(/[^\x20-\x7e]/g, "_").replace(/["\\\/]/g, "_").replace(/_+/g, "_").slice(0, 150) || "arquivo";
  return `${tipo}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(nome)}`;
}

export function csvResponse(body: string, name: string) {
  return new Response(body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": contentDisposition("attachment", `${name}.csv`) } });
}

export function pdfResponse(bytes: Uint8Array, name: string) {
  return new Response(Buffer.from(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": contentDisposition("inline", `${name}.pdf`) } });
}

// ---------- PDF ----------
export const A4: [number, number] = [595.28, 841.89];
export const M = 40;
const BRAND = rgb(0.07, 0.4, 0.34);
export const GREY = rgb(0.4, 0.45, 0.5);

/** Fontes padrão do PDF por nome do tema (spec 05). */
const FONTES_PDF: Record<string, [StandardFonts, StandardFonts]> = {
  HELVETICA: [StandardFonts.Helvetica, StandardFonts.HelveticaBold],
  TIMES: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold],
  COURIER: [StandardFonts.Courier, StandardFonts.CourierBold],
};

export class Writer {
  doc!: PDFDocument;
  page!: PDFPage;
  font!: PDFFont;
  bold!: PDFFont;
  y = 0;
  static async create(fonte = "HELVETICA") {
    const w = new Writer();
    const [normal, negrito] = FONTES_PDF[fonte] ?? FONTES_PDF.HELVETICA;
    w.doc = await PDFDocument.create();
    w.font = await w.doc.embedFont(normal);
    w.bold = await w.doc.embedFont(negrito);
    w.newPage();
    return w;
  }
  newPage() {
    this.page = this.doc.addPage(A4);
    this.y = A4[1] - M;
  }
  ensure(h: number) {
    if (this.y - h < M) this.newPage();
  }
  /** Texto que as fontes padrão do PDF codificam (src/lib/pdf-texto.ts). */
  safe(t: string): string {
    return paraWinAnsi(t);
  }
  text(t: string, x: number, size = 9, opts: { bold?: boolean; color?: ReturnType<typeof rgb>; right?: number; maxWidth?: number } = {}) {
    const f = opts.bold ? this.bold : this.font;
    let s = this.safe(t);
    if (opts.maxWidth) while (s.length > 1 && f.widthOfTextAtSize(s, size) > opts.maxWidth) s = s.slice(0, -2) + "…";
    const w = f.widthOfTextAtSize(s, size);
    this.page.drawText(s, { x: opts.right !== undefined ? opts.right - w : x, y: this.y, size, font: f, color: opts.color ?? rgb(0.12, 0.15, 0.2) });
  }
  line(y: number, thick = 0.5, color = rgb(0.8, 0.82, 0.85)) {
    this.page.drawLine({ start: { x: M, y }, end: { x: A4[0] - M, y }, thickness: thick, color });
  }
}

/**
 * PDF do relatório. Com `r.logo` (layout personalizado), mostra a imagem do logo da empresa (PNG ou JPEG,
 * spec 03) ao lado do nome; sem imagem cadastrada, o nome em destaque.
 */
export async function reportToPdf(r: Report, company: string, logo?: { mime: string; bytes: Uint8Array } | null): Promise<Uint8Array> {
  const w = await Writer.create();
  if (r.logo) {
    const img = logo?.mime === "image/png" ? await w.doc.embedPng(logo.bytes) : logo?.mime === "image/jpeg" ? await w.doc.embedJpg(logo.bytes) : null;
    let x = M;
    if (img) {
      const h = 32;
      const largura = Math.min(140, (img.width / img.height) * h);
      w.page.drawImage(img, { x: M, y: w.y - h + 12, width: largura, height: (largura / img.width) * img.height });
      x = M + largura + 10;
      w.y -= h - 16;
    }
    w.text(company, x, 15, { bold: true, color: BRAND });
  } else w.text(company, M, 9, { color: GREY });
  w.y -= 22;
  w.text(r.title, M, 16, { bold: true });
  w.y -= 15;
  w.text(r.subtitle, M, 9, { color: GREY });
  w.y -= 22;
  const width = A4[0] - 2 * M;
  const numeric = r.columns.map((_, i) => r.rows.some((x) => typeof x.cells[i] === "number"));
  const nNum = numeric.filter(Boolean).length;
  const numW = Math.min(95, (width * 0.6) / Math.max(1, nNum));
  const textCols = r.columns.length - nNum;
  const textW = (width - numW * nNum) / Math.max(1, textCols);
  const xs: { x: number; w: number }[] = [];
  let x = M;
  r.columns.forEach((_, i) => {
    const cw = numeric[i] ? numW : textW;
    xs.push({ x, w: cw });
    x += cw;
  });
  const header = () => {
    r.columns.forEach((c, i) => w.text(c, xs[i].x, 8, { bold: true, color: GREY, right: numeric[i] ? xs[i].x + xs[i].w - 2 : undefined, maxWidth: xs[i].w - 4 }));
    w.line(w.y - 4, 1, rgb(0.6, 0.62, 0.65));
    w.y -= 16;
  };
  header();
  for (const row of r.rows) {
    if (row.kind === "blank") {
      w.y -= 6;
      continue;
    }
    if (w.y < M + 20) {
      w.newPage();
      header();
    }
    if (row.kind === "text") {
      w.text(String(row.cells[0] ?? ""), M, 8.5, { color: GREY, maxWidth: width });
      w.y -= 14;
      continue;
    }
    const bold = row.kind !== "line";
    row.cells.forEach((c, i) => {
      if (c === null || c === "") return;
      const s = typeof c === "number" ? formatBRL(c) : String(c);
      w.text(s, xs[i].x + (i === 0 && row.kind === "line" ? 8 : 0), 8.5, { bold, right: numeric[i] ? xs[i].x + xs[i].w - 2 : undefined, maxWidth: xs[i].w - 6 });
    });
    if (row.kind === "grand") w.line(w.y - 4, 1, rgb(0.5, 0.52, 0.55));
    else if (row.kind === "total") w.line(w.y - 4, 0.6);
    w.y -= 14;
  }
  if (r.note) {
    w.y -= 8;
    w.text(r.note, M, 8, { color: GREY });
  }
  if (r.footer) {
    const pages = w.doc.getPages();
    pages.forEach((page, i) => {
      w.page = page;
      w.y = M - 18;
      w.text(r.footer!, M, 8, { color: GREY, maxWidth: A4[0] - 2 * M - 60 });
      w.text(`${i + 1}/${pages.length}`, M, 8, { color: GREY, right: A4[0] - M });
    });
  }
  return w.doc.save();
}

export interface PdfDocInput {
  title: string;
  number: string;
  status: string;
  company: { name: string; cnpj: string; address: string; email: string; phone: string; color: string; footer: string; paymentInfo: string; logo?: { bytes: Uint8Array; mime: string } | null };
  contact: { name: string; document: string; address: string; email: string };
  issueDate: string;
  dueDate: string;
  dueLabel: string;
  reference: string;
  lines: { description: string; quantity: string; unitPrice: number; discount: string; taxAmount: number; amount: number }[];
  subtotal: number;
  taxes: { label: string; amount: number }[];
  total: number;
  paid: number;
  due: number;
  terms: string;
  /** H3: observação do rateio de centavos das horas (separada das observações do documento e do tema). */
  observacao?: string;
  inclusive: boolean;
  /** spec 05 [V17]: tema (layout, fonte, coluna de imposto). Sem tema, o clássico. */
  tema?: { layout: string; font: string; showTaxColumn: boolean };
  /** spec 05: logo da empresa (PNG ou JPG). */
  logo?: { bytes: Uint8Array; mime: string } | null;
  /** spec 05 [V28]: Pix copia e cola e a imagem PNG do QR Code. */
  pix?: { payload: string; png: Uint8Array } | null;
  /** spec 13 [Z2]: ficha de compensação do boleto. */
  boleto?: FichaBoleto | null;
  /** spec 13 [C1]: aviso no lugar da ficha enquanto o banco não confirma o registro. */
  boletoAviso?: string;
  /** Aviso em destaque (ex.: documento anulado). */
  aviso?: string;
}

function hexToRgb(hex: string) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  return m ? rgb(parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255) : BRAND;
}

/** Quebra o texto em linhas que cabem na largura (por palavra; palavra longa é cortada). */
function quebrar(w: Writer, texto: string, size: number, largura: number): string[] {
  const out: string[] = [];
  for (const par of texto.split(/\r?\n/)) {
    let linha = "";
    for (const palavra of par.split(/\s+/)) {
      let p = palavra;
      while (w.font.widthOfTextAtSize(w.safe(p), size) > largura) {
        let n = p.length;
        while (n > 1 && w.font.widthOfTextAtSize(w.safe(p.slice(0, n)), size) > largura) n--;
        if (linha) out.push(linha);
        out.push(p.slice(0, n));
        linha = "";
        p = p.slice(n);
      }
      const tentativa = linha ? `${linha} ${p}` : p;
      if (w.font.widthOfTextAtSize(w.safe(tentativa), size) > largura) {
        out.push(linha);
        linha = p;
      } else linha = tentativa;
    }
    out.push(linha);
  }
  return out;
}

/**
 * PDF de fatura, nota de crédito, orçamento, pedido ou conta a pagar. Layouts do tema [V17]:
 * CLASSICO (faixa fina no topo), MODERNO (cabeçalho cheio na cor do tema) e COMPACTO (letras e
 * linhas menores). Logo da empresa e QR Code Pix quando informados.
 */
export async function documentToPdf(d: PdfDocInput): Promise<Uint8Array> {
  const layout = d.tema?.layout ?? "CLASSICO";
  const compacto = layout === "COMPACTO";
  const k = compacto ? 0.88 : 1;
  const w = await Writer.create(d.tema?.font);
  const color = hexToRgb(d.company.color);
  const branco = rgb(1, 1, 1);
  const right = A4[0] - M;
  // Logo do tema (spec 05) ou da empresa (spec 03); só PNG e JPG entram no PDF.
  const arqLogo = d.logo ?? d.company.logo;
  const logo = arqLogo && ["image/png", "image/jpeg"].includes(arqLogo.mime) ? await (arqLogo.mime === "image/png" ? w.doc.embedPng(arqLogo.bytes) : w.doc.embedJpg(arqLogo.bytes)).catch(() => null) : null;

  if (layout === "MODERNO") {
    const h = 96;
    w.page.drawRectangle({ x: 0, y: A4[1] - h, width: A4[0], height: h, color });
    if (logo) {
      const s = logo.scaleToFit(130, 52);
      w.page.drawImage(logo, { x: M, y: A4[1] - h / 2 - s.height / 2, width: s.width, height: s.height });
    } else {
      w.y = A4[1] - 44;
      w.text(d.company.name, M, 14, { bold: true, color: branco, maxWidth: 260 });
    }
    w.y = A4[1] - 44;
    w.text(d.title.toUpperCase(), 0, 20, { bold: true, color: branco, right });
    w.y -= 18;
    w.text(`Nº ${d.number} · ${d.status}`, 0, 10, { color: branco, right });
    w.y = A4[1] - h - 24;
    w.text(d.company.name, M, 10, { bold: true });
    w.text(`CNPJ ${d.company.cnpj}`, 0, 8.5, { right, color: GREY });
    w.y -= 12;
    w.text(d.company.address, M, 8.5, { color: GREY, maxWidth: 330 });
    w.text(`${d.company.email} · ${d.company.phone}`, 0, 8.5, { right, color: GREY });
    w.y -= 28;
  } else {
    w.page.drawRectangle({ x: 0, y: A4[1] - (compacto ? 4 : 8), width: A4[0], height: compacto ? 4 : 8, color });
    if (logo) {
      const s = logo.scaleToFit(compacto ? 100 : 130, compacto ? 36 : 48);
      w.page.drawImage(logo, { x: M, y: A4[1] - M - s.height + 10, width: s.width, height: s.height });
      w.y -= s.height + 4;
    } else w.y -= 10;
    w.text(d.title.toUpperCase(), M, 20 * k, { bold: true, color });
    w.text(d.company.name, 0, 11 * k, { bold: true, right });
    w.y -= 14 * k;
    w.text(`Nº ${d.number}`, M, 10 * k, { bold: true });
    w.text(`CNPJ ${d.company.cnpj}`, 0, 8.5 * k, { right, color: GREY });
    w.y -= 12 * k;
    w.text(d.status, M, 8.5 * k, { color: GREY });
    w.text(d.company.address, 0, 8.5 * k, { right, color: GREY });
    w.y -= 12 * k;
    w.text(`${d.company.email} · ${d.company.phone}`, 0, 8.5 * k, { right, color: GREY });
    w.y -= compacto ? 18 : 26;
  }

  if (d.aviso) {
    w.page.drawRectangle({ x: M, y: w.y - 8, width: A4[0] - 2 * M, height: 22, color: rgb(0.99, 0.91, 0.91) });
    w.text(d.aviso, M + 8, 10, { bold: true, color: rgb(0.7, 0.1, 0.1) });
    w.y -= 30;
  }

  const col2 = 330;
  w.text("PARA", M, 7.5, { bold: true, color: GREY });
  w.text("EMISSÃO", col2, 7.5, { bold: true, color: GREY });
  w.text(d.dueLabel.toUpperCase(), col2 + 80, 7.5, { bold: true, color: GREY });
  w.text("REFERÊNCIA", col2 + 160, 7.5, { bold: true, color: GREY });
  w.y -= 12;
  w.text(d.contact.name, M, 10 * k, { bold: true, maxWidth: 270 });
  w.text(d.issueDate, col2, 9.5 * k);
  w.text(d.dueDate || "—", col2 + 80, 9.5 * k);
  w.text(d.reference || "—", col2 + 160, 9.5 * k, { maxWidth: 70 });
  for (const l of [d.contact.document && `CPF/CNPJ ${d.contact.document}`, d.contact.address, d.contact.email].filter(Boolean) as string[]) {
    w.y -= 11 * k;
    w.text(l, M, 8.5 * k, { color: GREY, maxWidth: 270 });
  }
  w.y -= compacto ? 20 : 28;

  const comImposto = d.tema?.showTaxColumn ?? true;
  const cols = comImposto
    ? [
        { label: "Qtd.", r: 330 },
        { label: "Preço", r: 395 },
        { label: "Desc.", r: 430 },
        { label: "Imposto", r: 480 },
        { label: "Valor", r: right },
      ]
    : [
        { label: "Qtd.", r: 370 },
        { label: "Preço", r: 440 },
        { label: "Desc.", r: 480 },
        { label: "Valor", r: right },
      ];
  const descW = cols[0].r - 50 - M;
  if (layout === "MODERNO") w.page.drawRectangle({ x: M, y: w.y - 6, width: A4[0] - 2 * M, height: 18, color: rgb(0.95, 0.96, 0.97) });
  w.text("Descrição", M + (layout === "MODERNO" ? 4 : 0), 8, { bold: true, color: GREY });
  cols.forEach((c) => w.text(c.label, 0, 8, { bold: true, color: GREY, right: c.r }));
  w.line(w.y - 5, 1, rgb(0.6, 0.62, 0.65));
  const passo = compacto ? 14 : 18;
  w.y -= passo;
  for (const l of d.lines) {
    w.ensure(30);
    w.text(l.description.split("\n")[0], M, 9 * k, { maxWidth: descW });
    const valores = comImposto ? [l.quantity, formatNum(l.unitPrice), l.discount, formatNum(l.taxAmount), formatNum(l.amount)] : [l.quantity, formatNum(l.unitPrice), l.discount, formatNum(l.amount)];
    valores.forEach((v, i) => w.text(v, 0, 9 * k, { right: cols[i].r }));
    w.line(w.y - 6 * k, 0.4);
    w.y -= passo;
  }
  w.y -= 6;
  const tl = 380;
  const row = (label: string, v: number, bold = false, size = 9) => {
    w.ensure(20);
    w.text(label, tl, size * k, { bold });
    w.text(formatBRL(v), 0, size * k, { bold, right });
    w.y -= size * k + 6;
  };
  row("Subtotal", d.subtotal);
  for (const t of d.taxes) row(`${d.inclusive ? "Inclui" : "Mais"} ${t.label}`, t.amount);
  w.page.drawLine({ start: { x: tl, y: w.y + 8 }, end: { x: right, y: w.y + 8 }, thickness: 1.2, color: layout === "MODERNO" ? color : rgb(0.5, 0.52, 0.55) });
  w.y -= 4;
  row("TOTAL", d.total, true, 13);
  if (d.paid) {
    row("Pago", d.paid);
    row("Saldo devido", d.due, true, 10);
  }
  w.y -= compacto ? 12 : 18;
  if (d.terms) {
    w.ensure(30);
    w.text("Observações", M, 8, { bold: true, color: GREY });
    for (const t of quebrar(w, d.terms, 8.5 * k, A4[0] - 2 * M)) {
      w.y -= 11 * k;
      w.ensure(14);
      w.text(t, M, 8.5 * k);
    }
    w.y -= 16;
  }
  // H3: observação do rateio de centavos das horas, à parte das observações do documento e do tema
  if (d.observacao) {
    w.ensure(14);
    w.text(d.observacao, M, 8 * k, { color: GREY });
    w.y -= 16;
  }
  if (d.company.paymentInfo) {
    const linhas = quebrar(w, d.company.paymentInfo, 8.5 * k, A4[0] - 2 * M - 20);
    const alto = 22 + linhas.length * 11;
    w.ensure(alto + 10);
    w.page.drawRectangle({ x: M, y: w.y - alto + 12, width: A4[0] - 2 * M, height: alto, color: rgb(0.95, 0.97, 0.97) });
    w.text("Como pagar", M + 10, 8, { bold: true, color });
    for (const t of linhas) {
      w.y -= 11;
      w.text(t, M + 10, 8.5 * k);
    }
    w.y -= 24;
  }
  if (d.pix) {
    const tamanho = 96;
    const texto = quebrar(w, d.pix.payload, 7, A4[0] - 2 * M - tamanho - 20);
    w.ensure(tamanho + 20);
    const qr = await w.doc.embedPng(d.pix.png);
    w.page.drawImage(qr, { x: M, y: w.y - tamanho + 8, width: tamanho, height: tamanho });
    w.text("Pague com Pix", M + tamanho + 14, 10, { bold: true, color });
    w.y -= 14;
    w.text("Aponte a câmera do aplicativo do banco ou use o Pix copia e cola:", M + tamanho + 14, 8, { color: GREY });
    for (const t of texto) {
      w.y -= 10;
      w.text(t, M + tamanho + 14, 7);
    }
    w.y -= tamanho - 24 - texto.length * 10 > 0 ? tamanho - 24 - texto.length * 10 : 8;
  }
  if (d.boleto) fichaDeCompensacao(w, d.boleto);
  else if (d.boletoAviso) {
    // spec 13 [C1]: sem registro confirmado pelo banco, nada de linha digitável
    const linhas = quebrar(w, d.boletoAviso, 8.5, A4[0] - 2 * M - 20);
    const alto = 22 + linhas.length * 11;
    w.ensure(alto + 10);
    w.page.drawRectangle({ x: M, y: w.y - alto + 12, width: A4[0] - 2 * M, height: alto, color: rgb(0.99, 0.96, 0.89) });
    w.text("Boleto", M + 10, 8, { bold: true });
    for (const t of linhas) {
      w.y -= 11;
      w.text(t, M + 10, 8.5);
    }
    w.y -= 24;
  }
  if (d.company.footer) {
    w.y = M;
    w.text(d.company.footer, M, 7.5, { color: GREY, maxWidth: A4[0] - 2 * M });
  }
  return w.doc.save();
}

/** Altura da ficha de compensação, do traço de recorte ao fim do código de barras. */
const ALTURA_FICHA = 300;

/**
 * Spec 13 [Z2]: ficha de compensação do boleto (FEBRABAN) no fim do documento, com o código de
 * barras Intercalado 2 de 5 desenhado em retângulos: 103 mm de largura e 13 mm de altura.
 */
function fichaDeCompensacao(w: Writer, f: FichaBoleto) {
  if (w.y - ALTURA_FICHA < M + 24) w.newPage();
  const preto = rgb(0, 0, 0);
  const largura = A4[0] - 2 * M;
  const direita = 140;
  const esquerda = largura - direita;
  let topo = w.y - 14; // folga depois do Pix: o recorte não encosta no QR Code
  // traço de recorte
  for (let x = M; x < A4[0] - M; x += 6) w.page.drawLine({ start: { x, y: topo }, end: { x: x + 3, y: topo }, thickness: 0.5, color: GREY });
  topo -= 22;
  w.y = topo + 6;
  w.text(f.bancoNome, M, 10, { bold: true, color: preto, maxWidth: 120 });
  w.text(f.banco, M + 128, 13, { bold: true, color: preto });
  w.text(f.linhaDigitavel, 0, 10.5, { bold: true, color: preto, right: A4[0] - M });
  w.page.drawLine({ start: { x: M, y: topo }, end: { x: A4[0] - M, y: topo }, thickness: 1.2, color: preto });
  const caixa = (x: number, y: number, larg: number, alto: number, rotulo: string, valor: string, opts: { direita?: boolean; negrito?: boolean } = {}) => {
    w.page.drawRectangle({ x, y: y - alto, width: larg, height: alto, borderColor: preto, borderWidth: 0.4 });
    w.y = y - 7;
    w.text(rotulo, x + 3, 5.5, { color: GREY });
    w.y = y - alto + 4;
    w.text(valor, x + 3, 8, { color: preto, bold: opts.negrito, maxWidth: larg - 6, ...(opts.direita ? { right: x + larg - 3 } : {}) });
  };
  const alto = 22;
  let y = topo;
  caixa(M, y, esquerda, alto, "Local de pagamento", f.localPagamento);
  caixa(M + esquerda, y, direita, alto, "Vencimento", f.vencimento, { direita: true, negrito: true });
  y -= alto;
  caixa(M, y, esquerda, alto, "Beneficiário", `${f.beneficiario.nome}${f.beneficiario.documento ? ` · CNPJ ${f.beneficiario.documento}` : ""}`);
  caixa(M + esquerda, y, direita, alto, "Agência/Código do beneficiário", f.agenciaCodigo, { direita: true });
  y -= alto;
  const linha3: [number, string, string][] = [
    [80, "Data do documento", f.dataDocumento],
    [100, "Nº do documento", f.numeroDocumento],
    [55, "Espécie doc.", "DS"],
    [40, "Aceite", "N"],
    [esquerda - 275, "Data do processamento", f.dataProcessamento],
  ];
  let x = M;
  for (const [larg, r, v] of linha3) {
    caixa(x, y, larg, alto, r, v);
    x += larg;
  }
  caixa(M + esquerda, y, direita, alto, "Nosso número", f.nossoNumero, { direita: true });
  y -= alto;
  const linha4: [number, string, string][] = [
    [80, "Uso do banco", ""],
    [60, "Carteira", f.carteira],
    [55, "Espécie", "R$"],
    [80, "Quantidade", ""],
    [esquerda - 275, "Valor", ""],
  ];
  x = M;
  for (const [larg, r, v] of linha4) {
    caixa(x, y, larg, alto, r, v);
    x += larg;
  }
  caixa(M + esquerda, y, direita, alto, "(=) Valor do documento", formatBRL(f.valor), { direita: true, negrito: true });
  y -= alto;
  const altoInstr = alto * 3;
  caixa(M, y, esquerda, altoInstr, "Instruções (texto de responsabilidade do beneficiário)", "");
  w.y = y - 18;
  for (const t of quebrar(w, f.instrucoes, 7.5, esquerda - 8).slice(0, 4)) {
    w.text(t, M + 3, 7.5, { color: preto });
    w.y -= 9;
  }
  caixa(M + esquerda, y, direita, alto, "(-) Desconto/Abatimento", "");
  caixa(M + esquerda, y - alto, direita, alto, "(+) Juros/Multa", "");
  caixa(M + esquerda, y - 2 * alto, direita, alto, "(=) Valor cobrado", "");
  y -= altoInstr;
  const altoPag = 34;
  w.page.drawRectangle({ x: M, y: y - altoPag, width: largura, height: altoPag, borderColor: preto, borderWidth: 0.4 });
  w.y = y - 7;
  w.text("Pagador", M + 3, 5.5, { color: GREY });
  w.y = y - 16;
  w.text(`${f.pagador.nome}${f.pagador.documento ? ` · CPF/CNPJ ${f.pagador.documento}` : ""}`, M + 3, 8, { color: preto, maxWidth: largura - 6 });
  w.y = y - 27;
  w.text(f.pagador.endereco, M + 3, 7.5, { color: preto, maxWidth: largura - 6 });
  y -= altoPag;
  w.y = y - 9;
  w.text("Autenticação mecânica · Ficha de compensação", 0, 6.5, { color: GREY, right: A4[0] - M });
  // Código de barras: 103 mm × 13 mm (1 mm = 72/25,4 pt).
  const larguras = barrasI25(f.codigoBarras);
  const modulo = (103 * 72) / 25.4 / larguras.reduce((a, n) => a + n, 0);
  const alturaBarras = (13 * 72) / 25.4;
  let bx = M;
  const base = y - 14 - alturaBarras;
  larguras.forEach((n, i) => {
    if (i % 2 === 0) w.page.drawRectangle({ x: bx, y: base, width: n * modulo, height: alturaBarras, color: preto });
    bx += n * modulo;
  });
  w.y = base - 12;
}
