// Spec 14, R42: guarda para os limites de tamanho não voltarem a faltar. Varre `src` e `scripts`:
// (1) todo string do zod tem .max() da tabela (`...lim(...)` ou `LIMITES.x`), .length() ou .regex() de
// tamanho fixo; (2) toda server action exportada passa por acao() ou chama conferirLimites (ou está
// nas exceções); (3) toda rota que recebe corpo chama conferirLimites ou valida com um schema zod.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = path.resolve(__dirname, "..");
const PASTAS = ["src", "scripts"].map((p) => path.join(RAIZ, p));

function arquivos(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? arquivos(p) : /\.tsx?$/.test(n) ? [p] : [];
  });
}
const todos = () => PASTAS.flatMap(arquivos);
const relativo = (f: string) => path.relative(RAIZ, f).replace(/\\/g, "/");
const linhaDe = (src: string, i: number) => src.slice(0, i).split("\n").length;

/** Comentários viram espaços (mesmo tamanho, mesmas quebras de linha): `z.string()` ou `conferirLimites(` citados em comentário não contam. */
const semComentarios = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`\\])\/\/[^\n]*/gm, (m, p: string) => p + " ".repeat(m.length - p.length));

/** Índice logo depois do `(` que fecha o `(` em `i`, pulando textos entre aspas. */
function fecharParenteses(src: string, i: number): number {
  let nivel = 0;
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === '"' || c === "'" || c === "`") {
      for (i++; i < src.length && src[i] !== c; i++) if (src[i] === "\\") i++;
    } else if (c === "(") nivel++;
    else if (c === ")" && --nivel === 0) return i + 1;
  }
  return i;
}

/** Métodos que continuam sendo do string; o primeiro que não é (array, pipe, optional, refine…) encerra a cadeia: `.max` depois dele não limita o texto. */
const DO_STRING = new Set(["min", "max", "length", "email", "url", "uuid", "cuid", "cuid2", "ulid", "regex", "includes", "startsWith", "endsWith", "datetime", "date", "time", "ip", "emoji", "nanoid", "base64", "trim", "toLowerCase", "toUpperCase", "describe"]);

/** Métodos encadeados no string a partir do `(` em `inicio`, com o texto dos argumentos. */
function cadeia(src: string, inicio: number): { metodo: string; args: string }[] {
  const out: { metodo: string; args: string }[] = [];
  let i = fecharParenteses(src, inicio);
  for (;;) {
    const m = /^\s*\.\s*([A-Za-z]+)\s*\(/.exec(src.slice(i, i + 200));
    if (!m || !DO_STRING.has(m[1])) return out;
    const abre = i + m[0].length - 1;
    const fim = fecharParenteses(src, abre);
    out.push({ metodo: m[1], args: src.slice(abre + 1, fim - 1) });
    i = fim;
  }
}

/** Regex ancorada sem repetição aberta (`*`, `+`, `{n,}`): o tamanho já é limitado por ela. */
const regexDeTamanhoFixo = (args: string) => {
  const m = /^\s*\/\^(.*)\$\/[a-z]*\s*(,|$)/s.exec(args);
  return !!m && !/(?<!\\)[*+]|\{\d+,\}/.test(m[1]);
};

/** `.max()` da tabela: `...lim(tipo, rótulo)` ou `LIMITES.x` com mensagem (número solto não vale). */
const maxDaTabela = (args: string) => /^\s*\.\.\.lim\(/.test(args) || /^\s*LIMITES\.\w+\s*,\s*\S/.test(args);

const limitado = (c: { metodo: string; args: string }[]) =>
  c.some((x) => (x.metodo === "max" && maxDaTabela(x.args)) || x.metodo === "length" || (x.metodo === "regex" && regexDeTamanhoFixo(x.args)));

/** Nomes locais do zod: namespace (`z`, `import * as zod`, `{ z as v }`) e `string` importado ou desestruturado. */
function nomesDoZod(src: string): { ns: string[]; fn: string[] } {
  const ns = new Set(["z"]);
  const fn = new Set<string>();
  for (const m of src.matchAll(/import\s+(?:type\s+)?([^;]*?)\s+from\s+["']zod["']/g)) {
    const spec = m[1].trim();
    const estrela = /\*\s+as\s+(\w+)/.exec(spec);
    if (estrela) ns.add(estrela[1]);
    const padrao = /^(\w+)\s*(,|$)/.exec(spec);
    if (padrao) ns.add(padrao[1]);
    for (const p of /\{([^}]*)\}/.exec(spec)?.[1].split(",") ?? []) {
      const [orig, alias] = p.trim().split(/\s+as\s+/);
      if (orig === "z") ns.add(alias ?? orig);
      if (orig === "string") fn.add(alias ?? orig);
    }
  }
  for (const m of src.matchAll(/(?:const|let|var)\s*\{([^}]*)\}\s*=\s*(\w+)/g))
    if (ns.has(m[2]))
      for (const p of m[1].split(",")) {
        const [orig, alias] = p.trim().split(/\s*:\s*/);
        if (orig === "string") fn.add(alias ?? orig);
      }
  return { ns: [...ns], fn: [...fn] };
}

/** Linhas com string do zod sem limite (`z.string`, `z.coerce.string`, alias do namespace, `string()` desestruturado). */
function stringsSemLimite(bruto: string): { linha: number; trecho: string }[] {
  const src = semComentarios(bruto);
  const { ns, fn } = nomesDoZod(src);
  const padroes = [new RegExp(`\\b(?:${ns.join("|")})\\s*\\.\\s*(?:coerce\\s*\\.\\s*)?string\\s*\\(`, "g"), ...(fn.length ? [new RegExp(`(?<![\\w.$])(?:${fn.join("|")})\\s*\\(`, "g")] : [])];
  return padroes.flatMap((rx) =>
    [...src.matchAll(rx)].filter((m) => !limitado(cadeia(src, m.index! + m[0].length - 1))).map((m) => ({ linha: linhaDe(src, m.index!), trecho: src.slice(m.index!, m.index! + 70).split("\n")[0] })),
  );
}

/** Server actions exportadas de arquivo "use server" que não passam por acao() nem chamam conferirLimites. */
function actionsSemConferencia(bruto: string): string[] {
  const src = semComentarios(bruto);
  if (!/^\s*["']use server["']/.test(src)) return [];
  // `const sobreDocumento = (fn) => acao(...)`: atalho local que já passa por acao()
  const atalhos = [...src.matchAll(/^const (\w+) = [^\n]*=>\s*acao\(/gm)].map((m) => m[1]);
  const exportados = new Set<string>();
  for (const m of src.matchAll(/^export\s+(?:async\s+)?function\s+(\w+)/gm)) exportados.add(m[1]);
  for (const m of src.matchAll(/^export\s+(?:const|let|var)\s+(\w+)/gm)) exportados.add(m[1]);
  for (const m of src.matchAll(/^export\s*\{([^}]*)\}/gm)) for (const p of m[1].split(",")) if (p.trim()) exportados.add(p.trim().split(/\s+as\s+/)[0]);
  const defs = [...src.matchAll(/^(?:export\s+)?(?:(?:async\s+)?function\s+(\w+)|(?:const|let|var)\s+(\w+)\s*=)/gm)];
  // `export default …` e `export * from …`: sem nome para conferir aqui; acusa sempre (use export com nome)
  const padrao = [...(/^export\s+default\b/m.test(src) ? ["default"] : []), ...(/^export\s*\*/m.test(src) ? ["*"] : [])];
  return [...padrao, ...exportados].filter((nome) => {
    if (nome === "default" || nome === "*") return true;
    const k = defs.findIndex((d) => (d[1] ?? d[2]) === nome);
    if (k < 0) return true; // reexportado de outro módulo: sem como conferir aqui
    const corpo = src.slice(defs[k].index!, defs[k + 1]?.index ?? src.length);
    const chamada = /^(?:export\s+)?(?:const|let|var)\s+\w+\s*=\s*(\w+)\s*(?:<[^(]*>)?\s*\(/.exec(corpo)?.[1]; // acao(...) ou acao<R>(...)
    if (chamada === "acao" || (chamada && atalhos.includes(chamada))) return false;
    return !semTextos(corpo).includes("conferirLimites(");
  });
}

/** Conteúdo entre aspas vira vazio: `log("conferirLimites(")` não conta como chamada. */
const semTextos = (src: string) => src.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""');

/**
 * Handlers POST/PUT/PATCH/DELETE de rota (também `export { h as POST }`) que leem o corpo sem conferir o corpo
 * inteiro. O nome do 1º parâmetro do handler (`req`, `r`, `requisicao`…) define a leitura: `.json()`, `.text()`,
 * `.formData()`, `.arrayBuffer()`, `.blob()` (também depois de `.clone()`), `.body` ou qualquer chamada que o
 * receba (helper `lerJson(r)`). Quem lê precisa de `conferirLimites(<corpo>)` ou `<schema>.parse(<corpo>)`, em que
 * <corpo> é a variável que recebeu essa leitura (ou `JSON.parse` dela). `.parse` de um id, `Date.parse` e
 * `JSON.parse` não contam.
 */
function rotasSemConferencia(bruto: string): string[] {
  const src = semComentarios(bruto);
  const handlers: { metodo: string; nome: string }[] = [...src.matchAll(/^export (?:async function|const) (POST|PUT|PATCH|DELETE)\b/gm)].map((m) => ({ metodo: m[1], nome: m[1] }));
  for (const m of src.matchAll(/^export\s*\{([^}]*)\}/gm))
    for (const p of m[1].split(",")) {
      const [orig, alias] = p.trim().split(/\s+as\s+/);
      if (alias && /^(POST|PUT|PATCH|DELETE)$/.test(alias)) handlers.push({ metodo: alias, nome: orig });
    }
  const defs = [...src.matchAll(/^(?:export\s+)?(?:(?:async\s+)?function\s+(\w+)|(?:const|let|var)\s+(\w+)\s*=)/gm)];
  return handlers
    .filter(({ nome }) => {
      const k = defs.findIndex((d) => (d[1] ?? d[2]) === nome);
      if (k < 0) return true; // vem de outro módulo
      const corpo = semTextos(src.slice(defs[k].index!, defs[k + 1]?.index ?? src.length));
      const p = /^[^(]*\(\s*(\w+)/.exec(corpo)?.[1]; // 1º parâmetro do handler
      if (!p || p === "_") return false;
      const leitura = String.raw`${p}\s*(?:\.\s*clone\(\)\s*)?\.\s*(?:json|text|formData|arrayBuffer|blob)\s*\(\)|\b\w+\s*\(\s*${p}\b[^)]*\)`;
      if (!new RegExp(String.raw`\b(?:${leitura})|\b${p}\s*\.\s*body\b`).test(corpo)) return false; // não lê o corpo
      const vars = new Set<string>();
      for (const m of corpo.matchAll(new RegExp(String.raw`\b(?:const|let|var)\s+(\w+)(?:\s*:[^=;]+)?\s*=\s*await\s+(?:${leitura})`, "g"))) vars.add(m[1]);
      // o que é derivado do corpo também é corpo: `corpo = JSON.parse(texto)`, `fd = await new Response(bytes, …).formData()`
      for (let antes = -1; antes !== vars.size; ) {
        antes = vars.size;
        for (const m of corpo.matchAll(/\b(\w+)\s*=\s*([^;\n]+)/g)) if ([...vars].some((v) => new RegExp(`\\b${v}\\b`).test(m[2]))) vars.add(m[1]);
      }
      const direto = String.raw`await\s+(?:${leitura})|JSON_parse\(\s*await\s+(?:${leitura})\s*\)`;
      const alvo = `(?:${[...vars, direto].join("|")})`;
      const confere = new RegExp(String.raw`\bconferirLimites\(\s*${alvo}\s*\)|\.\s*(?:safeParse|parse)\(\s*${alvo}\s*\)`);
      // JSON.parse e Date.parse não validam nada: viram `JSON_parse(`, que a regra de `.parse(` não pega
      return !confere.test(corpo.replace(/\b(JSON|Date)\.parse\(/g, "$1_parse("));
    })
    .map((h) => h.metodo);
}

/** Tipos abertos do zod em schema de entrada (sem limite), e objeto que aceita campo a mais sem schema (`.passthrough()`, `.catchall(`). */
function tiposAbertos(bruto: string): { linha: number; trecho: string }[] {
  const src = semComentarios(bruto);
  return [...src.matchAll(/\bz\s*\.\s*(?:any|unknown|custom)\s*[(<]|\bz\s*\[|\bZodString\b|\.\s*(?:passthrough|catchall)\s*\(/g)].map((m) => ({ linha: linhaDe(src, m.index!), trecho: src.slice(m.index!, m.index! + 60).split("\n")[0] }));
}

/** Server actions que não conferem o FormData, com o motivo: não recebem texto livre. */
const EXCECOES: Record<string, string> = {
  "src/app/acoes/auth.ts › sair": "sem entrada",
  "src/app/acoes/compras.ts › ultimosItensAcao": "recebe só o id do contato, usado na busca, não gravado",
};

describe("R42 guarda dos limites de entrada (varredura de src e scripts)", () => {
  it("todo string do zod tem .max() da tabela (ou .length(), ou regex de tamanho fixo)", () => {
    const arqs = todos();
    expect(arqs.map(relativo)).toContain("scripts/criar-usuario.ts");
    const sem = arqs.flatMap((f) => stringsSemLimite(readFileSync(f, "utf8")).map((x) => `${relativo(f)}:${x.linha}  ${x.trecho}`));
    expect(sem, `string do zod sem limite:\n${sem.join("\n")}`).toEqual([]);
  }, 60_000); // varre tudo: folga para máquina carregada

  it("toda server action confere o tamanho do FormData (acao() ou conferirLimites)", () => {
    const sem = todos().flatMap((f) => actionsSemConferencia(readFileSync(f, "utf8")).map((n) => `${relativo(f)} › ${n}`)).filter((k) => !EXCECOES[k]);
    expect(sem, `server action sem conferência de tamanho:\n${sem.join("\n")}`).toEqual([]);
  }, 60_000);

  it("nenhum z.any(), z.unknown() ou z.custom() em src e scripts (tipo aberto não tem limite)", () => {
    const sem = todos().flatMap((f) => tiposAbertos(readFileSync(f, "utf8")).map((x) => `${relativo(f)}:${x.linha}  ${x.trecho}`));
    expect(sem, `tipo aberto do zod:\n${sem.join("\n")}`).toEqual([]);
  }, 60_000);

  it("lim, LIMITES, acao e conferirLimites só são definidos nos módulos deles (uma cópia local enganaria a guarda)", () => {
    const fora = todos().flatMap((f) => {
      const src = semComentarios(readFileSync(f, "utf8"));
      const daTabela = relativo(f) === "src/lib/limites.ts" ? [] : [...src.matchAll(/\b(?:const|let|var|function)\s+(lim|LIMITES|conferirLimites)\b/g)];
      // `acao` é nome comum de variável; só não pode ser redefinida em arquivo "use server" (fachada de acao())
      const fachada = /^\s*["']use server["']/.test(src) ? [...src.matchAll(/\b(?:const|let|var|function)\s+(acao)\b/g)] : [];
      return [...daTabela, ...fachada].map((m) => `${relativo(f)}: ${m[0]}`);
    });
    expect(fora).toEqual([]);
  }, 60_000);

  it("toda rota que recebe corpo (POST, PUT, PATCH) confere o tamanho (conferirLimites ou schema zod)", () => {
    const sem = todos()
      .filter((f) => /[\\/]route\.ts$/.test(f))
      .flatMap((f) => rotasSemConferencia(readFileSync(f, "utf8")).map((m) => `${relativo(f)} › ${m}`));
    expect(sem, `rota sem conferência de tamanho:\n${sem.join("\n")}`).toEqual([]);
  }, 60_000);
});

describe("R42 a própria guarda acusa cada furo", () => {
  const acusa = (src: string) => stringsSemLimite(src).length;

  it("cadeia com e sem limite", () => {
    expect(acusa('z.string().min(2, "Informe (o nome).").max(...lim("nome", "Nome"))')).toBe(0);
    expect(acusa('z.string()\n  .trim()\n  .max(...lim("nome", "Nome"))')).toBe(0);
    expect(acusa("z.string().max(LIMITES.senha, SENHA_LONGA)")).toBe(0);
    expect(acusa('z.string().regex(/^[A-Z]{3}$/, "ISO")')).toBe(0);
    expect(acusa('z.string().min(2, "Informe o nome.")')).toBe(1);
    expect(acusa('z.string().email("E-mail inválido.")')).toBe(1);
    expect(acusa('z.string().regex(/^\\d+(\\.\\d+)*$/, "Código")')).toBe(1);
    expect(acusa("const e = z\n  .string()\n  .min(1);")).toBe(1);
    expect(acusa('z.string({ required_error: "x (y)" }).min(1)')).toBe(1);
    expect(acusa("z.lazy(() => z.string().min(1))")).toBe(1);
    expect(acusa("z.record(z.string(), z.number())")).toBe(1);
  });

  it("z.coerce.string()", () => {
    expect(acusa("const a = z.coerce.string().min(1);")).toBe(1);
  });

  it("namespace com outro nome: import * as zod, { z as v }", () => {
    expect(acusa('import * as zod from "zod";\nconst a = zod.string().min(1);')).toBe(1);
    expect(acusa('import { z as v } from "zod";\nconst a = v.string().min(1);')).toBe(1);
  });

  it("string() desestruturado ou importado direto", () => {
    expect(acusa("const { string } = z;\nconst a = string();")).toBe(1);
    expect(acusa("const { string: texto } = z;\nconst a = texto().min(1);")).toBe(1);
    expect(acusa('import { string } from "zod";\nconst a = string().optional();')).toBe(1);
  });

  it(".max() depois de .array(), .pipe(), .optional() ou .transform() não limita o texto", () => {
    expect(acusa('const a = z.string().array().max(10, "no máximo 10 itens");')).toBe(1);
    expect(acusa('const a = z.array(z.string()).max(10, "no máximo 10 itens");')).toBe(1);
    expect(acusa('const a = z.string().trim().pipe(z.string().max(...lim("nome", "Nome")));')).toBe(1); // a de fora; a de dentro tem limite
    expect(acusa("const a = z.string().optional();")).toBe(1);
    expect(acusa('const a = z.string().transform((s) => s).refine((s) => s.length < 9, "max 9");')).toBe(1);
  });

  it(".max() com número solto ou constante fora da tabela não vale", () => {
    expect(acusa('z.string().max(5000000, "Texto 1")')).toBe(1);
    expect(acusa("z.string().max(Number.MAX_SAFE_INTEGER, `até ${1}`)")).toBe(1);
    expect(acusa('z.string().max(120, passouDoLimite("Nome", 120))')).toBe(1);
    expect(acusa("z.string().max(120)")).toBe(1);
  });

  it("z.string() citado em comentário não conta", () => {
    expect(acusa("const a = 1; // z.string()\n/* z.string() */")).toBe(0);
  });

  it("server action: export const async, function expression, export { X } e conferirLimites em comentário", () => {
    const us = (corpo: string) => `"use server";\n${corpo}`;
    expect(actionsSemConferencia(us("export const salvar = async (_: unknown, fd: FormData) => {\n  await gravar(fd);\n};\n"))).toEqual(["salvar"]);
    expect(actionsSemConferencia(us("export const salvar = async function (_: unknown, fd: FormData) {\n  await gravar(fd);\n};\n"))).toEqual(["salvar"]);
    expect(actionsSemConferencia(us("async function salvar(_: unknown, fd: FormData) {\n  await gravar(fd);\n}\nexport { salvar };\n"))).toEqual(["salvar"]);
    expect(actionsSemConferencia(us("export { gravar as salvar } from \"./outro\";\n"))).toEqual(["gravar"]);
    expect(actionsSemConferencia(us("export async function salvar(_: unknown, fd: FormData) {\n  // conferirLimites(fd)\n  await gravar(fd);\n}\n"))).toEqual(["salvar"]);
    expect(actionsSemConferencia(us("export const salvar = async (_: unknown, fd: FormData) => {\n  conferirLimites(fd);\n  await gravar(fd);\n};\n"))).toEqual([]);
    expect(actionsSemConferencia(us('export const salvar = acao("TODOS", async (fd) => gravar(fd));\n'))).toEqual([]);
    expect(actionsSemConferencia(us('export const previa = acao<{ previa: P }>("ESCRITA", async (fd) => ({ previa: ler(fd) }));\n'))).toEqual([]);
    expect(actionsSemConferencia(us('const sobre = (fn: F) => acao("ESCRITA", fn);\nexport const anular = sobre(async () => undefined);\n'))).toEqual([]);
  });

  it("rota: JSON.parse não conta como validação; schema.parse e conferirLimites contam", () => {
    expect(rotasSemConferencia("export async function POST(req: Request) {\n  const b = JSON.parse(await req.text());\n  return gravar(b);\n}\n")).toEqual(["POST"]);
    expect(rotasSemConferencia("export async function POST(req: Request) {\n  const fd = await req.formData();\n  salvar(fd.get(\"x\"));\n}\n")).toEqual(["POST"]);
    expect(rotasSemConferencia("export async function PUT(req: Request) {\n  // conferirLimites(fd)\n  salvar(await req.formData());\n}\n")).toEqual(["PUT"]);
    expect(rotasSemConferencia("export async function PATCH(req: Request) {\n  return ok(schema.parse(JSON.parse(await req.text())));\n}\n")).toEqual([]);
  });

  it("rota (2ª revisão): .parse de um id e Date.parse não contam; export { h as POST } é conferido; corpo lido com teto conta", () => {
    expect(rotasSemConferencia('export async function POST(req: Request) {\n  const id = idSchema.parse(params.id);\n  const fd = await req.formData();\n  gravar(id, fd.get("x"));\n}\n')).toEqual(["POST"]);
    expect(rotasSemConferencia("export async function POST(req: Request) {\n  const quando = Date.parse(req.headers.get(\"x-data\") ?? \"\");\n  const b = await req.json();\n  gravar(quando, b);\n}\n")).toEqual(["POST"]);
    expect(rotasSemConferencia("async function salvar(req: Request) {\n  const b = await req.json();\n  gravar(b);\n}\nexport { salvar as POST };\n")).toEqual(["POST"]);
    expect(rotasSemConferencia("async function salvar(req: Request) {\n  const fd = await req.formData();\n  conferirLimites(fd);\n  gravar(fd);\n}\nexport { salvar as POST };\n")).toEqual([]);
    expect(rotasSemConferencia("export async function POST(req: Request) {\n  const texto = await lerCorpoComTeto(req, 1);\n  let corpo: unknown;\n  corpo = JSON.parse(texto);\n  return gravar(schema.parse(corpo));\n}\n")).toEqual([]);
    expect(rotasSemConferencia("export async function POST(req: Request) {\n  const b = await req.json();\n  return gravar(schema.parse(b));\n}\n")).toEqual([]);
  });

  it("tipos abertos do zod e export default em arquivo use server são acusados", () => {
    expect(tiposAbertos("const a = z.object({ x: z.any(), y: z.unknown(), w: z.custom<string>((v) => !!v) });")).toHaveLength(3);
    expect(tiposAbertos("const a = z.array(z.record(z.unknown()));")).toHaveLength(1);
    expect(tiposAbertos("// z.any()\nconst a = z.object({});")).toHaveLength(0);
    expect(actionsSemConferencia('"use server";\nexport default async function salvar(_: unknown, fd: FormData) {\n  conferirLimites(fd);\n}\n')).toEqual(["default"]);
  });

  it("sonda da 2ª revisão: export *, conferirLimites dentro de texto, DELETE com corpo, z[\"string\"] e ZodString", () => {
    expect(actionsSemConferencia('"use server";\nexport * from "./outro";\n')).toEqual(["*"]);
    expect(actionsSemConferencia('"use server";\nexport async function foo(_: unknown, fd: FormData) { log("conferirLimites("); salvar(fd.get("x")); }\n')).toEqual(["foo"]);
    expect(rotasSemConferencia("export async function DELETE(req: Request) {\n  salvar(await req.text());\n}\n")).toEqual(["DELETE"]);
    expect(rotasSemConferencia("export async function DELETE(_: Request, { params }: Ctx) {\n  apagar((await params).id);\n}\n")).toEqual([]);
    expect(tiposAbertos('const a = z["string"]().min(1);')).toHaveLength(1);
    expect(tiposAbertos("const a = new z.ZodString({ checks: [] });")).toHaveLength(1);
  });

  it("rota (3ª revisão): o 1º parâmetro do handler define a leitura (r, requisicao, .clone(), helper)", () => {
    expect(rotasSemConferencia("export async function POST(r: Request) {\n  const b = await r.clone().json();\n  gravar(b);\n}\n")).toEqual(["POST"]);
    expect(rotasSemConferencia("export async function PUT(requisicao: Request) {\n  gravar(await requisicao.text());\n}\n")).toEqual(["PUT"]);
    expect(rotasSemConferencia("export async function POST(r: Request) {\n  const b = await lerJson(r);\n  gravar(b);\n}\n")).toEqual(["POST"]);
    expect(rotasSemConferencia("export async function POST(r: Request) {\n  const b = await lerJson(r);\n  gravar(schema.parse(b));\n}\n")).toEqual([]);
    expect(rotasSemConferencia("export const PATCH = async (r: Request) => {\n  const fd = await r.formData();\n  conferirLimites(fd);\n  gravar(fd);\n};\n")).toEqual([]);
  });

  it("schema que aceita campo a mais sem schema (.passthrough(), .catchall()) é acusado", () => {
    expect(tiposAbertos('const a = z.object({ nome: z.string().max(...lim("nome", "Nome")) }).passthrough();')).toHaveLength(1);
    expect(tiposAbertos("const a = z.object({}).catchall(z.number());")).toHaveLength(1);
  });
});
