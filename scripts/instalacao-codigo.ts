/* Gera um novo código de instalação (invalida o anterior) e imprime no terminal.
 * Uso: npm run instalacao:codigo
 */
import { prisma } from "../src/lib/db";
import { formatarBlocoCodigo, regenerarCodigo } from "../src/lib/servicos/instalacao";

async function main() {
  const codigo = await regenerarCodigo();
  if (!codigo) {
    console.error("Instalação já concluída.");
    process.exitCode = 1;
    return;
  }
  console.log(formatarBlocoCodigo(codigo));
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
