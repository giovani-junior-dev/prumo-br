import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

function paiTemOverflowXAuto(node, sf) {
  let atual = node.parent;
  while (atual) {
    if (ts.isJsxElement(atual)) {
      const attrs = atual.openingElement.attributes.properties;
      for (const attr of attrs) {
        if (
          ts.isJsxAttribute(attr) &&
          ts.isIdentifier(attr.name) &&
          attr.name.text === "className" &&
          attr.initializer
        ) {
          const texto = attr.initializer.getText(sf);
          if (/\boverflow-x-auto\b/.test(texto)) {
            return true;
          }
        }
      }
      return false;
    }
    if (ts.isJsxFragment(atual)) {
      return false;
    }
    if (
      ts.isFunctionLike(atual) ||
      ts.isSourceFile(atual)
    ) {
      return false;
    }
    atual = atual.parent;
  }
  return false;
}

export function tabelasSemQuadro(codigo) {
  const sf = ts.createSourceFile(
    "arquivo.tsx",
    codigo,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const linhas = [];

  function visitar(node) {
    const tag = ts.isJsxElement(node)
      ? node.openingElement.tagName
      : ts.isJsxSelfClosingElement(node)
        ? node.tagName
        : null;

    if (tag && ts.isIdentifier(tag) && tag.text === "table") {
      if (!paiTemOverflowXAuto(node, sf)) {
        const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        linhas.push(pos.line + 1);
      }
    }

    ts.forEachChild(node, visitar);
  }

  visitar(sf);
  return linhas;
}

function listarArquivos(dir, saida = []) {
  if (!fs.existsSync(dir)) return saida;
  const stat = fs.statSync(dir);
  if (stat.isFile()) {
    if (/\.(tsx|jsx)$/.test(dir)) saida.push(dir);
    return saida;
  }
  for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entrada.name === "node_modules" || entrada.name === ".next") continue;
    const completo = path.join(dir, entrada.name);
    if (entrada.isDirectory()) {
      listarArquivos(completo, saida);
    } else if (/\.(tsx|jsx)$/.test(entrada.name)) {
      saida.push(completo);
    }
  }
  return saida;
}

const ehPrincipal =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (ehPrincipal) {
  const pastas = process.argv.slice(2);
  const alvos = pastas.length > 0 ? pastas : ["src"];
  const achados = [];

  for (const alvo of alvos) {
    for (const arquivo of listarArquivos(alvo)) {
      const codigo = fs.readFileSync(arquivo, "utf8");
      const linhas = tabelasSemQuadro(codigo);
      for (const linha of linhas) {
        const rel = path.relative(process.cwd(), arquivo).replaceAll("\\", "/");
        achados.push(`${rel}:${linha}`);
      }
    }
  }

  if (achados.length > 0) {
    for (const item of achados) {
      console.error(item);
    }
    process.exit(1);
  }
  console.log("conferir-tabelas: 0 tabelas sem quadro");
}
