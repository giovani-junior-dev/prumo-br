/* Seed da spec 06 (produtos e estoque): categorias, saldo inicial em movimento, um ajuste efetivado,
 * um rascunho e uma visão salva da lista. Chamado por uma linha no fim de prisma/seed.ts (seed completo;
 * o --minimo dos testes não passa por aqui). Limpa as próprias tabelas antes, para poder rodar de novo.
 */
import { prisma } from "../../src/lib/db";
import { addDays, dateOnly, today } from "../../src/lib/contabil/datas";
import { arredondarQtd } from "../../src/lib/contabil/estoque";
import { custoPadrao, salvarAjuste } from "../../src/lib/servicos/estoque";

const D = (offset: number) => dateOnly(addDays(today(), offset));

const CATEGORIAS: Record<string, string[]> = {
  Livros: ["LIVRO"],
  "Artigos de golfe": ["BG-1", "BG-3", "BG-6", "BG-9"],
  Acessórios: ["CABO-HD"],
  "Serviços técnicos": ["DEV-D", "DEV-H", "SUP-M", "HOSP"],
  "Gestão de projetos": ["GP-BR", "GP-D", "GP-DD", "GP-WEB"],
  Treinamentos: ["TREIN"],
};

export async function seedProdutosEstoque() {
  await prisma.$transaction([prisma.stockAdjustment.deleteMany(), prisma.itemCategory.deleteMany()]);

  // Categorias
  const categoria: Record<string, string> = {};
  for (const [name, codes] of Object.entries(CATEGORIAS)) {
    const c = await prisma.itemCategory.create({ data: { name } });
    categoria[name] = c.id;
    await prisma.item.updateMany({ where: { code: { in: codes } }, data: { categoryId: c.id } });
  }

  // Saldo inicial: o seed cria os itens com quantidade e depois aprova documentos (que já geram movimentos).
  // O movimento de abertura explica a diferença, sem mudar a quantidade.
  const rastreados = await prisma.item.findMany({ where: { tracked: true }, include: { movements: true } });
  for (const i of rastreados) {
    await prisma.stockMovement.deleteMany({ where: { itemId: i.id, sourceType: "OPENING" } });
    const movs = i.movements.filter((m) => m.sourceType !== "OPENING");
    const abertura = arredondarQtd(i.quantityOnHand - movs.reduce((s, m) => s + m.quantity, 0));
    if (abertura === 0) continue;
    const primeira = movs.reduce((d, m) => (m.date < d ? m.date : d), D(-180));
    await prisma.stockMovement.create({
      data: { itemId: i.id, date: dateOnly(addDays(primeira, -1)), quantity: abertura, unitCost: i.costPrice ?? 0, sourceType: "OPENING", note: "Saldo inicial" },
    });
  }

  // Ajuste efetivado (contagem de golfe) e um rascunho de contagem dos livros.
  const item = (code: string) => prisma.item.findUniqueOrThrow({ where: { code } });
  const [bg1, bg9, livro] = await Promise.all([item("BG-1"), item("BG-9"), item("LIVRO")]);
  const custo = (id: string) => prisma.$transaction((tx) => custoPadrao(tx, id));
  await salvarAjuste(
    {
      date: D(-3),
      reason: "Inventário mensal: bolas danificadas e pacote achado no depósito",
      linhas: [
        { itemId: bg1.id, quantityAfter: bg1.quantityOnHand - 6, unitCost: await custo(bg1.id) },
        { itemId: bg9.id, quantityAfter: Math.max(bg9.quantityOnHand, 0) + 1, unitCost: await custo(bg9.id) },
      ],
    },
    true,
  );
  await salvarAjuste({ date: D(0), reason: "Contagem da estante de livros", linhas: [{ itemId: livro.id, quantityAfter: livro.quantityOnHand - 2, unitCost: await custo(livro.id) }] }, false);

  // Visão salva da lista de produtos
  const admin = await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } });
  await prisma.savedView.deleteMany({ where: { list: "produtos" } });
  await prisma.savedView.create({ data: { userId: admin.id, list: "produtos", name: "Golfe por estoque", query: `categoria=${categoria["Artigos de golfe"]}&ordem=quantidade&dir=asc`, shared: true } });
}
