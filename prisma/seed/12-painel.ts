// Seed da spec 12: painel configurável. O administrador mostra os cartões novos (fluxo de caixa
// logo depois dos bancos); a leitura esconde Tarefas. O financeiro fica no padrão.
import { prisma } from "../../src/lib/db";
import { aplicarOperacao, catalogo, montarPainel, type ItemPainel } from "../../src/lib/painel/cartoes";
import { CHAVE_PAINEL } from "../../src/lib/servicos/painel";

export async function seedPainel() {
  const bancos = await prisma.bankAccount.findMany({ where: { account: { archived: false } }, include: { account: true }, orderBy: { account: { code: "asc" } } });
  const padrao = montarPainel(catalogo(bancos.map((b) => ({ id: b.id, nome: b.account.name }))), null);
  const grava = (email: string, itens: ItemPainel[]) =>
    prisma.user.findUniqueOrThrow({ where: { email } }).then((u) =>
      prisma.userPreference.upsert({
        where: { userId_key: { userId: u.id, key: CHAVE_PAINEL } },
        create: { userId: u.id, key: CHAVE_PAINEL, value: JSON.stringify(itens) },
        update: { value: JSON.stringify(itens) },
      }),
    );

  let admin = padrao;
  for (const id of ["fluxo-30", "indicadores", "orcamento", "faturaveis"]) admin = aplicarOperacao(admin, "mostrar", id);
  const fluxo = admin.findIndex((i) => i.id === "fluxo-30");
  for (let k = fluxo; k > bancos.length; k--) admin = aplicarOperacao(admin, "subir", "fluxo-30");
  await grava("admin@aurora.example", admin);
  await grava("leitura@aurora.example", aplicarOperacao(padrao, "esconder", "tarefas"));
}
