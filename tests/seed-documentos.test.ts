// Spec 13, frente A (F2): todo CPF e CNPJ do seed (empresa, contatos, chaves Pix por documento) tem
// dígito verificador correto. Lê os arquivos do seed, sem banco, para pegar também o seed completo.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { validarCnpj, validarCpf } from "@/lib/contabil/contatos";

const raiz = path.resolve(__dirname, "..", "prisma");
const arquivos = [path.join(raiz, "seed.ts"), ...readdirSync(path.join(raiz, "seed")).filter((f) => f.endsWith(".ts")).map((f) => path.join(raiz, "seed", f))];

/** CNPJ (numérico ou alfanumérico) e CPF formatados, e o que vem em `document:` ou em chave Pix de CPF/CNPJ. */
function documentosDoSeed(): { arquivo: string; valor: string }[] {
  const out: { arquivo: string; valor: string }[] = [];
  for (const arq of arquivos) {
    const texto = readFileSync(arq, "utf8");
    const achar = (re: RegExp, grupo = 0) => {
      for (const m of texto.matchAll(re)) out.push({ arquivo: path.basename(arq), valor: m[grupo] });
    };
    achar(/\b\d{2}\.[0-9A-Z]{3}\.[0-9A-Z]{3}\/[0-9A-Z]{4}-\d{2}\b/g);
    achar(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g);
    achar(/document:\s*"([^"]+)"/g, 1);
    achar(/pixKeyType:\s*"(?:CPF|CNPJ)",\s*pixKey:\s*"([^"]+)"/g, 1);
  }
  return out;
}

describe("F2: CPF e CNPJ do seed com dígito verificador correto", () => {
  it("acha os documentos do seed (a empresa e os contatos)", () => {
    expect(documentosDoSeed().length).toBeGreaterThanOrEqual(3);
  });

  it("todo CPF/CNPJ do seed passa em validarCpf ou validarCnpj", () => {
    const invalidos = documentosDoSeed().filter(({ valor }) => !validarCpf(valor) && !validarCnpj(valor));
    expect(invalidos).toEqual([]);
  });
});
