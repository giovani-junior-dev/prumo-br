// Seed da spec 13 (frente B): alíquotas técnicas do crédito de ICMS, PIS e COFINS das NF-e em 1.1.20 (a
// mesma migração idempotente que roda na primeira NF-e com crédito) e o lote do seed da spec 07, que vai ao banco
// e volta com o retorno CNAB 240: um pagamento confirmado e outro rejeitado. Dados fictícios.
import { prisma } from "../../src/lib/db";
import { comUsuario } from "../../src/lib/contexto";
import { garantirCreditoDeImpostos, gerarRemessa, importarRetornoLote, marcarLoteEnviado } from "../../src/lib/servicos/compras";

/** Retorno que o banco devolveria para a remessa: código 2 e as ocorrências G059 em cada segmento A. */
function retornoDaRemessa(remessa: string, ocorrencias: Record<string, string>): string {
  const troca = (l: string, de: number, ate: number, v: string) => l.slice(0, de - 1) + v.padEnd(ate - de + 1, " ") + l.slice(ate);
  const linhas = remessa
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => {
      if (l[7] === "0") return troca(l, 143, 143, "2");
      if (l[7] !== "3" || l[13] !== "A") return l;
      const codigo = ocorrencias[l.slice(73, 93).trim()];
      if (!codigo) return l;
      const pago = codigo === "00";
      return troca(troca(troca(troca(l, 135, 154, pago ? `BCO${l.slice(8, 13)}` : ""), 155, 162, pago ? l.slice(93, 101) : "00000000"), 163, 177, pago ? l.slice(119, 134) : "0".repeat(15)), 231, 240, codigo);
    });
  return linhas.join("\r\n") + "\r\n";
}

/** CNPJ com dígitos verificadores certos a partir de 12 dígitos fictícios. */
function cnpjFicticio(base: string): string {
  const dv = (s: string) => {
    const pesos = s.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const r = [...s].reduce((t, d, i) => t + Number(d) * pesos[i], 0) % 11;
    return r < 2 ? "0" : String(11 - r);
  };
  const doze = base.slice(0, 12);
  const treze = doze + dv(doze);
  return treze + dv(treze);
}

export async function seedComprasBanco() {
  await prisma.batchReturn.deleteMany(); // itens saem em cascata; o wipe do seed não conhece os modelos da spec 13
  const fin = await prisma.user.findFirstOrThrow({ where: { role: "FINANCEIRO" } });
  const comFin = <T>(fn: () => Promise<T>) => comUsuario({ id: fin.id, name: fin.name, role: "FINANCEIRO" }, fn);
  await comFin(() => garantirCreditoDeImpostos());
  const lote = await prisma.batchPayment.findFirst({
    where: { reference: "Fornecedores da semana", status: "OPEN" },
    include: { payments: { include: { document: true }, orderBy: { document: { number: "asc" } } } },
  });
  if (!lote || lote.payments.length < 2) return;
  // A remessa exige CPF/CNPJ do favorecido: os fornecedores do lote sem documento ganham um CNPJ fictício.
  for (const [i, p] of lote.payments.entries()) {
    const c = await prisma.contact.findUniqueOrThrow({ where: { id: p.document.contactId } });
    if (!c.document.replace(/\D/g, "")) await prisma.contact.update({ where: { id: c.id }, data: { document: cnpjFicticio(`9913130000${String(i + 1).padStart(2, "0")}`) } });
  }
  const remessa = await comFin(() => gerarRemessa(lote.id, "CNAB"));
  await comFin(() => marcarLoteEnviado(lote.id, fin.name));
  const [pago, rejeitado] = lote.payments;
  const texto = retornoDaRemessa(remessa.conteudo, { [pago.document.number]: "00", [rejeitado.document.number]: "AN" });
  await comFin(() => importarRetornoLote(lote.id, `RETORNO-${lote.number}.ret`, texto, fin.name));
}
