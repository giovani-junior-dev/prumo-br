import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { deuErro } from "@/lib/form-erro";

function listarArquivos(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listarArquivos(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe("deuErro", () => {
  it("retorna false quando não há erro, fields ou avisos", () => {
    expect(deuErro(undefined)).toBe(false);
    expect(deuErro({})).toBe(false);
    expect(deuErro({ ok: "Salvo com sucesso" })).toBe(false);
    expect(deuErro({ fields: {} })).toBe(false);
    expect(deuErro({ avisos: [] })).toBe(false);
  });

  it("retorna true quando há error, fields com chave ou avisos não vazios", () => {
    expect(deuErro({ error: "Erro qualquer" })).toBe(true);
    expect(deuErro({ fields: { a: "x" } })).toBe(true);
    expect(deuErro({ avisos: ["x"] })).toBe(true);
  });
});

describe("ActionForm", () => {
  it("o useEffect que chama onOk depende só de [state]", () => {
    const fonte = fs.readFileSync(path.resolve(__dirname, "..", "src", "components", "ui", "form.tsx"), "utf8");
    const efeitos = [...fonte.matchAll(/useEffect\(\(\) => \{((?:(?!\n  \}, \[)[\s\S])*?)\n  \}, \[([^\]]*)\]\)/g)];
    const doOnOk = efeitos.filter((m) => /\bonOk(Ref\.current)?\??\.?\(/.test(m[1]));
    expect(doOnOk.length).toBe(1);
    const deps = doOnOk[0][2].split(",").map((d) => d.trim()).filter(Boolean);
    expect(deps).toEqual(["state"]);
  });
});

describe("varredura de src/", () => {
  it("nenhum arquivo com useActionState contém <form com action={", () => {
    const raizSrc = path.resolve(__dirname, "..", "src");
    const arquivos = listarArquivos(raizSrc);
    const violacoes: string[] = [];

    for (const arquivo of arquivos) {
      const conteudo = fs.readFileSync(arquivo, "utf8");
      if (!conteudo.includes("useActionState")) continue;
      if (/<form\b(?:(?!>)[\s\S]|=>)*?\baction=\{/.test(conteudo)) {
        violacoes.push(path.relative(raizSrc, arquivo).replace(/\\/g, "/"));
      }
    }

    expect(violacoes).toEqual([]);
  });
});
