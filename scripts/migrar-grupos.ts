/* Migração única da spec 04: o texto solto Contact.group vira ContactGroup, ligado por Contact.groupId.
 * Uso: npx tsx scripts/migrar-grupos.ts
 * Pode rodar mais de uma vez: contatos já migrados não mudam.
 */
import { prisma } from "../src/lib/db";
import { migrarGrupos } from "../src/lib/servicos/contatos";

async function main() {
  const r = await prisma.$transaction((tx) => migrarGrupos(tx), { timeout: 60_000 });
  console.log(`Grupos criados: ${r.criados}. Contatos ligados: ${r.ligados}.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
