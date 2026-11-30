/* Seed da spec 07 (compras). Chamado por uma linha no fim de prisma/seed.ts (seed completo; o --minimo
 * dos testes não passa por aqui). Limpa as próprias tabelas antes. Grava com usuários do seed no
 * contexto, para a auditoria e o histórico terem nomes reais.
 */
import { prisma } from "../../src/lib/db";
import { comUsuario } from "../../src/lib/contexto";
import { addDays, dateOnly, today } from "../../src/lib/contabil/datas";
import { salvarRegraAprovacao } from "../../src/lib/servicos/aprovacao";
import { criarLote, definirDataPlanejada } from "../../src/lib/servicos/compras";
import { editarContaBancaria } from "../../src/lib/servicos/banco";
import { receberAdiantamento } from "../../src/lib/servicos/creditos";
import { aprovarDespesas, recusarDespesas, salvarDespesa } from "../../src/lib/servicos/despesas";
import { saveDocument } from "../../src/lib/servicos/documentos";

const D = (offset: number) => dateOnly(addDays(today(), offset));

export async function seedCompras() {
  await prisma.$transaction([prisma.approvalRule.deleteMany(), prisma.credit.deleteMany()]);
  const [admin, fin] = await Promise.all([prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } }), prisma.user.findFirstOrThrow({ where: { role: "FINANCEIRO" } })]);
  const comAdmin = <T>(fn: () => Promise<T>) => comUsuario({ id: admin.id, name: admin.name, role: "ADMIN" }, fn);
  const comFin = <T>(fn: () => Promise<T>) => comUsuario({ id: fin.id, name: fin.name, role: "FINANCEIRO" }, fn);

  // ---------- Conta bancária com os dados da remessa CNAB [X06] ----------
  const movimento = await prisma.bankAccount.findFirstOrThrow({ where: { account: { code: "1.1.01" } }, include: { account: true } });
  await comAdmin(() =>
    editarContaBancaria(movimento.id, { name: movimento.account.name, bankName: movimento.bankName, agency: "0001-9", number: movimento.number, bankCode: "341", cnabAgreement: "000123456", cnabCompanyCode: "AURORA01", pixKey: "" }),
  );

  // ---------- Regras de aprovação [X07] ----------
  await comAdmin(async () => {
    await salvarRegraAprovacao({ docType: "BILL", minAmount: 1_000_000, approverId: null, approverRole: "ADMIN" });
    await salvarRegraAprovacao({ docType: "PURCHASE_ORDER", minAmount: 500_000, approverId: admin.id, approverRole: null });
  });

  // ---------- Data planejada de pagamento [X08] ----------
  const abertas = await prisma.document.findMany({ where: { type: "BILL", status: "AUTHORISED", amountDue: { gt: 0 } }, orderBy: { dueDate: "asc" } });
  if (abertas.length >= 2) await comFin(() => definirDataPlanejada(abertas.slice(0, 2).map((d) => d.id), D(5), fin.name));

  // ---------- Pagamento em lote [X06]: fornecedores com Pix ou dados bancários (spec 04) ----------
  const comDados = await prisma.document.findMany({
    where: { type: "BILL", status: "AUTHORISED", amountDue: { gt: 0 }, currency: "BRL", contact: { OR: [{ pixKey: { not: "" } }, { bankAccount: { not: "" } }] } },
    orderBy: { dueDate: "asc" },
    take: 2,
  });
  if (comDados.length) {
    await comFin(() => criarLote({ bankAccountId: movimento.id, date: D(-1), reference: "Fornecedores da semana", itens: comDados.map((d) => ({ documentId: d.id, amount: d.amountDue })) }, fin.name));
  }

  // ---------- Créditos de contato [X09] ----------
  const [clienteCred, fornecedorCred] = await Promise.all([
    prisma.contact.findFirst({ where: { name: "Clube Baía Azul" } }),
    prisma.contact.findFirst({ where: { name: "Móveis ABC" } }),
  ]);
  if (clienteCred) await comFin(() => receberAdiantamento({ contactId: clienteCred.id, side: "AR", amount: 150_000, date: D(-3), bankAccountId: movimento.id, reference: "Sinal da reforma do salão" }, fin.name));
  if (fornecedorCred) await comFin(() => receberAdiantamento({ contactId: fornecedorCred.id, side: "AP", amount: 80_000, date: D(-6), bankAccountId: movimento.id, reference: "Adiantamento de móveis sob medida" }, fin.name));

  // ---------- Despesas: cartão corporativo, recusada com motivo e faturável a cliente [CP13–CP18] ----------
  // O seed da spec 03 (que marca as contas de despesas) roda depois deste; a 6.1.05 já entra marcada.
  const viagem = await prisma.account.update({ where: { code: "6.1.05" }, data: { showInExpenses: true } }).catch(() => null);
  const cartao = await prisma.account.findUnique({ where: { code: "2.1.05" } });
  const clienteRepasse = await prisma.contact.findFirst({ where: { name: "Universidade Serra Azul" } });
  if (viagem) {
    const autor = { id: fin.id, name: fin.name };
    await comFin(async () => {
      if (cartao) {
        const hotel = await salvarDespesa({ userId: admin.id, kind: "CARD", payee: "Hotel Centro", description: "Visita a cliente", date: D(-4), amount: 48_900, accountId: viagem.id, cardAccountId: cartao.id, intent: "submit" }, autor);
        await aprovarDespesas([hotel], fin.name);
      }
      const taxi = await salvarDespesa({ userId: fin.id, payee: "Táxi", description: "Sem recibo", date: D(-2), amount: 6_500, accountId: viagem.id, intent: "submit" }, autor);
      await recusarDespesas([taxi], "Anexe o recibo do táxi", fin.name);
      if (clienteRepasse) {
        const est = await salvarDespesa({ userId: fin.id, payee: "Estacionamento", description: "Reunião na universidade", date: D(-3), amount: 3_200, accountId: viagem.id, billable: true, contactId: clienteRepasse.id, intent: "submit" }, autor);
        await aprovarDespesas([est], fin.name);
      }
    });
  }
  const fornecedorFrete = await prisma.contact.findFirst({ where: { isSupplier: true, name: "Atacado Baía Azul" } });
  if (clienteRepasse && fornecedorFrete && viagem) {
    await comFin(() =>
      saveDocument(
        {
          type: "BILL",
          contactId: fornecedorFrete.id,
          issueDate: D(-5),
          dueDate: D(10),
          reference: "Frete de material",
          taxMode: "NONE",
          lines: [{ description: "Frete do material didático", quantity: 1, unitPrice: 25_000, accountId: viagem.id, billable: true, billableContactId: clienteRepasse.id }],
        },
        "approve",
        fin.name,
      ),
    );
  }
}
