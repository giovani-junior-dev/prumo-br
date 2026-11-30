import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Determina o provider do Prisma ("sqlite" | "postgresql") a partir de DATABASE_URL.
 * Lança erro claro se a URL estiver ausente ou usar outro esquema.
 */
export function providerDaUrl(url) {
  if (typeof url !== "string" || url.trim() === "") {
    throw new Error(
      'DATABASE_URL não definida. Configure "file:./dev.db" (sqlite) ou "postgresql://..." (postgresql).',
    );
  }

  const limpa = url.trim();
  const minuscula = limpa.toLowerCase();

  if (minuscula.startsWith("file:")) return "sqlite";
  if (minuscula.startsWith("postgres://") || minuscula.startsWith("postgresql://")) {
    return "postgresql";
  }

  const esquema = limpa.split(":")[0] || limpa;
  throw new Error(
    `Esquema de DATABASE_URL não suportado ("${esquema}"). Use sqlite (file:...) ou postgresql (postgresql://... ou postgres://...).`,
  );
}

function lerDatabaseUrlDoEnv(raiz) {
  const arquivoEnv = path.join(raiz, ".env");
  if (!fs.existsSync(arquivoEnv)) return undefined;
  const conteudo = fs.readFileSync(arquivoEnv, "utf8");
  const match = conteudo.match(/^\s*DATABASE_URL\s*=\s*(.+)$/m);
  if (!match) return undefined;

  let valor = match[1].trim();
  if (
    (valor.startsWith('"') && valor.endsWith('"')) ||
    (valor.startsWith("'") && valor.endsWith("'"))
  ) {
    valor = valor.slice(1, -1);
  }
  return valor;
}

/**
 * Lê prisma/schema.prisma, ajusta apenas o provider do datasource conforme DATABASE_URL
 * e grava em prisma/schema.gerado.prisma, devolvendo o caminho gerado.
 */
export function gerarSchema({ raiz = process.cwd(), url } = {}) {
  const dbUrl = url ?? process.env.DATABASE_URL ?? lerDatabaseUrlDoEnv(raiz);
  const provider = providerDaUrl(dbUrl);

  const origem = path.join(raiz, "prisma", "schema.prisma");
  const original = fs.readFileSync(origem, "utf8");

  const padraoDatasource = /(datasource\s+\w+\s*\{[\s\S]*?\bprovider\s*=\s*")[^"]*(")/;
  if (!padraoDatasource.test(original)) {
    throw new Error(`Bloco datasource/provider não encontrado em ${origem}.`);
  }

  const atualizado = original.replace(padraoDatasource, `$1${provider}$2`);
  const destino = path.join(raiz, "prisma", "schema.gerado.prisma");

  fs.writeFileSync(destino, atualizado, "utf8");

  return destino;
}

const ehPrincipal =
  process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase() ===
    path.resolve(fileURLToPath(import.meta.url)).toLowerCase();

if (ehPrincipal) {
  gerarSchema();
}
