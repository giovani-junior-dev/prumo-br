/* CLI do backup cifrado: npm run backup → imprime o caminho do arquivo gerado. */
import { gerarBackup } from "../src/lib/backup";

async function main() {
  const r = await gerarBackup();
  console.log(`Backup gerado: ${r.arquivo} (${r.bytes} bytes).`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
