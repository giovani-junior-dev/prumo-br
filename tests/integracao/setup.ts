// globalSetup dos testes de integração: recria prisma/test.db do zero e grava o seed mínimo.
// Roda uma vez por `npm run test:int`, antes de qualquer arquivo de teste.
// Apagar o arquivo e rodar `db push` equivale a `db push --force-reset` para um banco descartável.
import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";

const raiz = path.resolve(__dirname, "..", "..");
const arquivo = path.join(raiz, "prisma", "test.db");

export default function setup() {
  // PRUMO_CHAVE_DADOS: o seed roda num processo filho e cifra os dados (src/lib/db estendido);
  // sem a chave fixa de teste, ele geraria o arquivo da chave e cifraria com chave diferente.
  const env = { ...process.env, DATABASE_URL: "file:./test.db", PRUMO_CHAVE_DADOS: "5fe4OY3W/J6FVuy7YhGcD1owMfl4AS0MSruDGYzXVTQ=" };
  const rodar = (cmd: string) => execSync(cmd, { cwd: raiz, env, stdio: "pipe" });
  rmSync(arquivo, { force: true });
  // -wal e -shm: o banco pode ter ficado em WAL (spec 14, F18); sem apagar, o WAL velho entraria no banco novo.
  for (const resto of ["-journal", "-wal", "-shm"]) rmSync(arquivo + resto, { force: true });
  rodar("npx prisma db push --skip-generate");
  rodar("npx tsx prisma/seed.ts --minimo");
}
