// Spec 14, R40: os campos de formulário têm maxLength igual ao limite do servidor (mesma tabela).
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Input, Textarea } from "@/components/ui/input";
import { LIMITES } from "@/lib/limites";

const html = (el: Parameters<typeof createElement>[0], props: Record<string, unknown>) => renderToStaticMarkup(createElement(el, props));
const maxLength = (s: string) => /maxlength="(\d+)"/i.exec(s)?.[1] ?? null;

describe("R40 maxLength pelo nome do campo", () => {
  it("Input e Textarea levam o limite do campo do servidor", () => {
    expect(maxLength(html(Input, { name: "name" }))).toBe(String(LIMITES.nome));
    expect(maxLength(html(Input, { name: "email", type: "email" }))).toBe(String(LIMITES.email));
    expect(maxLength(html(Input, { name: "pixKey" }))).toBe(String(LIMITES.chavePix));
    expect(maxLength(html(Input, { name: "billingStreet" }))).toBe(String(LIMITES.endereco));
    expect(maxLength(html(Input, { name: "phone", type: "tel" }))).toBe(String(LIMITES.telefone));
    expect(maxLength(html(Textarea, { name: "terms" }))).toBe(String(LIMITES.observacao));
    expect(maxLength(html(Textarea, { name: "description" }))).toBe(String(LIMITES.descricao));
    expect(maxLength(html(Textarea, { name: "instrucoes" }))).toBe(String(LIMITES.instrucoesBoleto));
  });

  it("maxLength explícito vale; campo sem nome, numérico, data ou oculto fica sem", () => {
    expect(maxLength(html(Input, { name: "name", maxLength: 40 }))).toBe("40");
    expect(maxLength(html(Input, {}))).toBeNull();
    for (const type of ["number", "date", "hidden", "checkbox", "file"]) expect(maxLength(html(Input, { name: "amount", type })), type).toBeNull();
  });

  it("campos sem name dos editores (documento, regra bancária, layout) e senha nova têm maxLength da tabela", () => {
    const ler = (f: string) => readFileSync(path.resolve(__dirname, "..", "src", f), "utf8");
    const exige = (f: string, trechos: string[]) => {
      const src = ler(f);
      for (const t of trechos) expect(src, `${f}: ${t}`).toContain(t);
    };
    exige("components/documentos/editor.tsx", ["maxLength={LIMITES.referencia}", "maxLength={LIMITES.descricao}", "maxLength={LIMITES.observacao}"]);
    exige("components/banco/regra-editor.tsx", ["maxLength={LIMITES.nome}", "maxLength={LIMITES.descricao}", "maxLength={LIMITES.referencia}"]);
    exige("components/relatorios/editor-layout.tsx", ["maxLength={LIMITES.nome}", "maxLength={LIMITES.observacao}"]);
    exige("components/shell/form-senha.tsx", ["maxLength={LIMITES.senha}"]);
    exige("app/(app)/perfil/page.tsx", ["maxLength={LIMITES.senha}"]);
    exige("app/(app)/configuracoes/usuarios/page.tsx", ["maxLength={LIMITES.senha}"]);
  });
});

const SRC = path.resolve(__dirname, "..", "src");
const rel = (f: string) => path.relative(SRC, f).split(path.sep).join("/");
const tsx = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? tsx(p) : n.endsWith(".tsx") ? [p] : [];
  });

/** Tags `<input …>` e `<textarea …>` cruas (minúsculas), com chaves e textos JSX no meio. */
function tagsCruas(src: string): { tag: string; linha: number }[] {
  const out: { tag: string; linha: number }[] = [];
  for (const m of src.matchAll(/<(input|textarea)(?=[\s/>])/g)) {
    let i = m.index! + m[0].length;
    let chaves = 0;
    for (; i < src.length; i++) {
      const c = src[i];
      if (c === '"' || c === "'" || c === "`") {
        for (i++; i < src.length && src[i] !== c; i++) if (src[i] === "\\") i++;
      } else if (c === "{") chaves++;
      else if (c === "}") chaves--;
      else if (c === ">" && chaves === 0) break;
    }
    out.push({ tag: src.slice(m.index!, i + 1), linha: src.slice(0, m.index!).split("\n").length });
  }
  return out;
}

/** Campo de texto que o usuário digita: sem type ou type de texto, e não sempre somente leitura (`readOnly={cond}` conta como editável). */
const deTexto = (tag: string) => {
  const tipo = /\btype="(\w+)"/.exec(tag)?.[1] ?? "text";
  return ["text", "email", "tel", "url", "search", "password"].includes(tipo) && !/\breadOnly(?!\s*=)|\breadOnly=\{true\}/.test(tag);
};

describe("F5 e F9 guarda das telas", () => {
  it("<input> e <textarea> crus de texto têm maxLength", () => {
    const sem = tsx(SRC).flatMap((f) =>
      tagsCruas(readFileSync(f, "utf8"))
        .filter((t) => deTexto(t.tag) && !/\bmaxLength=/.test(t.tag))
        .map((t) => `${rel(f)}:${t.linha}`),
    );
    expect(sem, `campo cru sem maxLength:\n${sem.join("\n")}`).toEqual([]);
  }, 60_000);

  it("maxLength vem da tabela (LIMITES), nunca número solto", () => {
    const soltos = tsx(SRC).flatMap((f) =>
      [...readFileSync(f, "utf8").matchAll(/maxLength=\{\s*\d+\s*\}/g)].map((m) => `${rel(f)}: ${m[0]}`),
    );
    expect(soltos, `maxLength com número solto:\n${soltos.join("\n")}`).toEqual([]);
  }, 60_000);

  it("a própria guarda: acusa input cru de texto sem maxLength e ignora número, oculto e somente leitura", () => {
    const acusados = (src: string) => tagsCruas(src).filter((t) => deTexto(t.tag) && !/\bmaxLength=/.test(t.tag)).length;
    expect(acusados('<input name="title" onChange={(e) => set(e.target.value > 1 ? "a" : "b")} />')).toBe(1);
    expect(acusados("<textarea\n  name=\"obs\"\n/>")).toBe(1);
    expect(acusados('<input name="title" maxLength={LIMITES.assunto} />')).toBe(0);
    expect(acusados('<input type="checkbox" name="x" />')).toBe(0);
    expect(acusados('<input type="hidden" name="x" value={y} />')).toBe(0);
    expect(acusados("<input readOnly value={url} />")).toBe(0);
    expect(acusados("<input name={`c_${id}`} readOnly={faturado} />")).toBe(1);
  });
});
