/* Seed da spec 13 (frente A, Z2): boleto ligado na conta movimento (Itaú 341, carteira 109), uma
 * remessa de cobrança e um retorno com a entrada confirmada e a tarifa, para as telas de Vendas ›
 * Cobrança por boleto terem o que mostrar. Só no seed completo (o --minimo dos testes não passa aqui).
 */
import { prisma } from "../../src/lib/db";
import { comUsuario } from "../../src/lib/contexto";
import { gerarRemessa, importarRetorno, salvarCobranca } from "../../src/lib/servicos/boletos";
import { linkDoDocumento } from "../../src/lib/servicos/link-publico";

/** Linha de 240 posições com os campos nas posições do manual (1-based, inclusivas). */
function linha(campos: [number, string][]): string {
  const l = Array.from({ length: 240 }, () => " ");
  for (const [de, v] of campos) for (let i = 0; i < v.length; i++) l[de - 1 + i] = v[i];
  return l.join("");
}
const ddmmaaaa = (d: Date) => `${String(d.getUTCDate()).padStart(2, "0")}${String(d.getUTCMonth() + 1).padStart(2, "0")}${d.getUTCFullYear()}`;
const n = (v: number, t: number) => String(v).padStart(t, "0");

export async function seedBoletos() {
  const admin = await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } });
  const comAdmin = <T>(fn: () => Promise<T>) => comUsuario({ id: admin.id, name: admin.name, role: "ADMIN" }, fn);
  const movimento = await prisma.bankAccount.findFirstOrThrow({ where: { account: { code: "1.1.01" } } });
  if (movimento.bankCode !== "341") return;
  await prisma.$transaction([prisma.boletoOcorrencia.deleteMany(), prisma.boleto.deleteMany(), prisma.remessaCobranca.deleteMany(), prisma.retornoCobranca.deleteMany(), prisma.contaCobranca.deleteMany()]);
  await comAdmin(() => salvarCobranca({ ativo: true, bankAccountId: movimento.id, carteira: "109", convenio: "", instrucoes: "Não receber após 30 dias do vencimento. Dúvidas: financeiro@aurora.example" }));
  const remessa = await comAdmin(() => gerarRemessa(admin.name)).catch(() => null);
  if (!remessa) return;
  // Retorno do banco: entrada confirmada de cada boleto da remessa, com tarifa de registro de R$ 1,80.
  const enviados = await prisma.boleto.findMany({ where: { remessaId: remessa.id }, orderBy: { sequencial: "asc" } });
  const hoje = new Date();
  // Layout do Itaú: agência 54-57 e conta 66-70 no header; carteira 38-40 e nosso número com DAC 41-49 no T.
  const linhas = [linha([[1, "341"], [4, "0000"], [8, "0"], [54, "0001"], [66, "12345"], [143, "2"], [144, ddmmaaaa(hoje)], [158, n(1, 6)]]), linha([[1, "341"], [4, "0001"], [8, "1"], [9, "T"], [10, "01"]])];
  let seq = 0;
  for (const b of enviados) {
    const doc = await prisma.document.findUniqueOrThrow({ where: { id: b.documentId } });
    linhas.push(linha([[1, "341"], [4, "0001"], [8, "3"], [9, n(++seq, 5)], [14, "T"], [16, "02"], [38, "109"], [41, b.nossoNumeroArquivo], [59, doc.number], [74, ddmmaaaa(b.vencimento)], [82, n(b.valor, 15)], [199, n(180, 15)]]));
    linhas.push(linha([[1, "341"], [4, "0001"], [8, "3"], [9, n(++seq, 5)], [14, "U"], [16, "02"], [138, ddmmaaaa(hoje)], [146, ddmmaaaa(hoje)]]));
  }
  linhas.push(linha([[1, "341"], [4, "0001"], [8, "5"], [18, n(seq + 2, 6)]]));
  linhas.push(linha([[1, "341"], [4, "9999"], [8, "9"], [18, n(1, 6)], [24, n(linhas.length + 1, 6)]]));
  await comAdmin(() => importarRetorno("RET00001.ret", linhas.join("\r\n") + "\r\n", admin.name));
  // Link público da fatura com boleto registrado: Pix e boleto lado a lado.
  for (const b of enviados) await comAdmin(() => linkDoDocumento(b.documentId));
}
