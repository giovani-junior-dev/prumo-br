// PDF do extrato do cliente [V08]: cabeçalho da empresa, cliente, período e linhas com saldo corrente.
import { rgb } from "pdf-lib";
import { A4, GREY, M, Writer } from "@/lib/exportar";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { formatDate } from "@/lib/contabil/datas";
import type { Extrato } from "@/lib/contabil/cobranca";

export interface ExtratoPdf {
  empresa: { nome: string; cnpj: string; endereco: string; cor: string };
  cliente: { nome: string; documento: string; endereco: string };
  titulo: string;
  periodo: string;
  tipo: "ATIVIDADE" | "ABERTO";
  extrato: Extrato;
}

function cor(hex: string) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  return m ? rgb(parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255) : rgb(0.07, 0.4, 0.34);
}

export async function extratoToPdf(p: ExtratoPdf): Promise<Uint8Array> {
  const w = await Writer.create();
  const destaque = cor(p.empresa.cor);
  const right = A4[0] - M;
  w.page.drawRectangle({ x: 0, y: A4[1] - 8, width: A4[0], height: 8, color: destaque });
  w.y -= 10;
  w.text(p.titulo.toUpperCase(), M, 16, { bold: true, color: destaque });
  w.text(p.empresa.nome, 0, 11, { bold: true, right });
  w.y -= 14;
  w.text(p.periodo, M, 9.5, { color: GREY });
  w.text(`CNPJ ${p.empresa.cnpj}`, 0, 8.5, { right, color: GREY });
  w.y -= 12;
  w.text(p.empresa.endereco, 0, 8.5, { right, color: GREY });
  w.y -= 26;
  w.text("CLIENTE", M, 7.5, { bold: true, color: GREY });
  w.y -= 12;
  w.text(p.cliente.nome, M, 10.5, { bold: true });
  for (const l of [p.cliente.documento && `CPF/CNPJ ${p.cliente.documento}`, p.cliente.endereco].filter(Boolean) as string[]) {
    w.y -= 11;
    w.text(l, M, 8.5, { color: GREY });
  }
  w.y -= 26;

  const cols = { data: M, numero: M + 70, descricao: M + 150, valor: 440, saldo: right };
  const cabecalho = () => {
    w.text(p.tipo === "ABERTO" ? "Vencimento" : "Data", cols.data, 8, { bold: true, color: GREY });
    w.text("Número", cols.numero, 8, { bold: true, color: GREY });
    w.text("Descrição", cols.descricao, 8, { bold: true, color: GREY });
    w.text("Valor", 0, 8, { bold: true, color: GREY, right: cols.valor });
    w.text("Saldo", 0, 8, { bold: true, color: GREY, right: cols.saldo });
    w.line(w.y - 5, 1, rgb(0.6, 0.62, 0.65));
    w.y -= 18;
  };
  cabecalho();
  if (p.tipo === "ATIVIDADE") {
    w.text("Saldo anterior", cols.descricao, 9, { bold: true });
    w.text(formatBRL(p.extrato.saldoInicial), 0, 9, { bold: true, right: cols.saldo });
    w.y -= 16;
  }
  for (const l of p.extrato.linhas) {
    if (w.y < M + 40) {
      w.newPage();
      cabecalho();
    }
    w.text(formatDate(l.data), cols.data, 9);
    w.text(l.numero, cols.numero, 9, { maxWidth: 75 });
    w.text(l.descricao, cols.descricao, 9, { maxWidth: cols.valor - cols.descricao - 70 });
    w.text(formatBRL(l.valor), 0, 9, { right: cols.valor });
    w.text(formatBRL(l.saldo), 0, 9, { right: cols.saldo });
    w.line(w.y - 6, 0.4);
    w.y -= 17;
  }
  if (!p.extrato.linhas.length) {
    w.text("Nenhum movimento no período.", cols.descricao, 9, { color: GREY });
    w.y -= 17;
  }
  w.y -= 6;
  w.text(p.tipo === "ATIVIDADE" ? "Saldo final" : "Total em aberto", 360, 11, { bold: true });
  w.text(formatBRL(p.extrato.saldoFinal), 0, 11, { bold: true, right });
  return w.doc.save();
}
