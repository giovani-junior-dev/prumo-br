/* Seed da spec 04 (contatos): grupos a partir do texto antigo, dados bancários, links para sistemas
 * externos e listas inteligentes. Chamado por uma linha no fim de
 * prisma/seed.ts (seed completo; o --minimo dos testes não passa por aqui). Limpa as próprias tabelas
 * antes, para poder rodar de novo.
 */
import { prisma } from "../../src/lib/db";
import { migrarGrupos } from "../../src/lib/servicos/contatos";

export async function seedContatos() {
  await prisma.contactGroup.deleteMany();
  await prisma.contactLink.deleteMany();
  await prisma.$transaction((tx) => migrarGrupos(tx));

  // Dados bancários e Pix de fornecedores (a remessa de pagamentos da spec 07 usa estes campos).
  const bancarios: Record<string, object> = {
    "Móveis ABC": { document: "11.222.333/0001-81", bankCode: "341", bankAgency: "0457", bankAccount: "12345-6", bankAccountType: "CC", pixKeyType: "CNPJ", pixKey: "11222333000181" },
    "Net Conecta Telecom": { bankCode: "001", bankAgency: "1234-5", bankAccount: "98765-0", bankAccountType: "CC", pixKeyType: "EMAIL", pixKey: "faturas@netconecta.example", directDebitAuthorized: true, directDebitDate: new Date(Date.UTC(2026, 0, 15, 12)) },
    "Energia Direta": { bankCode: "237", bankAgency: "0001", bankAccount: "55555-1", bankAccountType: "CC", directDebitAuthorized: true, directDebitDate: new Date(Date.UTC(2025, 5, 2, 12)) },
    "Limpeza Brilho Serviços": { pixKeyType: "ALEATORIA", pixKey: "6f1c2a4e-8b3d-4c7a-9e21-3d5b7f9a0c12" },
  };
  for (const [name, data] of Object.entries(bancarios)) await prisma.contact.updateMany({ where: { name }, data });

  // Links para sistemas externos (Configurações → Links de contato).
  await prisma.contactLink.createMany({
    data: [
      { name: "Consultar CNPJ", urlTemplate: "https://www.receitaws.com.br/v1/cnpj/{documento}" },
      { name: "Buscar no Google", urlTemplate: "https://www.google.com/search?q={nome}" },
    ],
  });

  // Listas inteligentes (SavedView da lista "contatos"), compartilhadas pelo administrador.
  const admin = await prisma.user.findFirst({ where: { role: "ADMIN" } });
  const grandes = await prisma.contactGroup.findUnique({ where: { name: "Grandes contas" } });
  if (admin) {
    const listas = [
      { name: "Clientes com vencidos", query: "aba=clientes&vencidos=1" },
      { name: "Devem mais de R$ 1.000", query: "receber=1000" },
      { name: "Sem movimento há 90 dias", query: "parado=90" },
      ...(grandes ? [{ name: "Grandes contas", query: `grupo=${grandes.id}` }] : []),
    ];
    for (const l of listas) await prisma.savedView.create({ data: { userId: admin.id, list: "contatos", shared: true, ...l } });
  }
}
