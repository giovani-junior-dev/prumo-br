/* CLI da restauração: npm run restaurar -- <arquivo> [--confirmar]. */
import { restaurarBackup } from "../src/lib/backup";

async function main() {
  const args = process.argv.slice(2);
  const arquivo = args.find((a) => !a.startsWith("--"));
  const confirmar = args.includes("--confirmar");

  if (!arquivo) {
    console.error("Uso: npm run restaurar -- <arquivo.prumo> --confirmar");
    process.exit(1);
  }

  try {
    const r = await restaurarBackup(arquivo, { confirmar });
    console.log(`Restaurado: ${r.tabelas} tabela(s), ${r.linhas} linha(s), ${r.anexos} anexo(s).`);
    process.exit(0);
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
