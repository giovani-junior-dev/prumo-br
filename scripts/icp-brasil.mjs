// Atualiza os certificados da ICP-Brasil usados para conferir a cadeia da assinatura da NF-e (spec 13).
// Uso: node scripts/icp-brasil.mjs
// Baixa do repositório oficial do ITI as raízes (AC Raiz v1 a v13) e o pacote das ACs credenciadas, e grava:
//   src/lib/contabil/icp-brasil/raizes/ICP-Brasilv<N>.pem   (uma raiz por arquivo)
//   src/lib/contabil/icp-brasil/intermediarias.pem         (todas as ACs do pacote que não são raiz)
//   src/lib/contabil/icp-brasil/ORIGEM.md                  (URLs, data, SHA-256 e validade de cada arquivo)
import { createHash, X509Certificate } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";

const BASE = "http://acraiz.icpbrasil.gov.br/credenciadas";
const RAIZES = Array.from({ length: 13 }, (_, i) => i + 1).map((v) => ({ v, url: v === 1 ? `${BASE}/RAIZ/ICP-Brasil.crt` : `${BASE}/RAIZ/ICP-Brasilv${v}.crt` }));
const PACOTE = `${BASE}/CertificadosAC-ICP-Brasil/ACcompactado.zip`;
const destino = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "lib", "contabil", "icp-brasil");

const baixar = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
};
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const pem = (c) => c.toString().trim() + "\n";
const cn = (nome) => /CN=([^\n,]+)/.exec(nome)?.[1] ?? nome;
const data = (s) => new Date(s).toISOString().slice(0, 10);

const linhas = [
  "# Certificados da ICP-Brasil",
  "",
  "Usados por `src/lib/contabil/icp-brasil.ts` para conferir se o certificado que assinou a NF-e encadeia até uma raiz da ICP-Brasil (spec 13, X11).",
  "Gerados por `node scripts/icp-brasil.mjs` a partir do repositório oficial do ITI (Instituto Nacional de Tecnologia da Informação):",
  "",
  `- Repositório: https://www.gov.br/iti/pt-br/assuntos/repositorio`,
  `- Raízes: ${BASE}/RAIZ/ICP-Brasil.crt (v1) e ${BASE}/RAIZ/ICP-Brasilv<N>.crt (v2 a v13)`,
  `- ACs credenciadas: ${PACOTE}`,
  `- Baixado em: ${new Date().toISOString().slice(0, 10)}`,
  "",
  "A validade é conferida na data de emissão da nota (dhEmi): raiz ou AC vencida hoje ainda vale para nota emitida dentro da validade dela.",
  "",
  "## Raízes",
  "",
  "| Arquivo | Titular | Válido de | Válido até | SHA-256 do certificado |",
  "|---|---|---|---|---|",
];

rmSync(path.join(destino, "raizes"), { recursive: true, force: true });
mkdirSync(path.join(destino, "raizes"), { recursive: true });
const digitaisRaiz = new Set();
for (const r of RAIZES) {
  const c = new X509Certificate(await baixar(r.url));
  if (c.subject !== c.issuer || !c.ca) throw new Error(`${r.url} não é uma raiz autoassinada`);
  digitaisRaiz.add(c.fingerprint256);
  const nome = `ICP-Brasilv${r.v}.pem`;
  writeFileSync(path.join(destino, "raizes", nome), pem(c));
  linhas.push(`| raizes/${nome} | ${cn(c.subject)} | ${data(c.validFrom)} | ${data(c.validTo)} | ${c.fingerprint256.replace(/:/g, "").toLowerCase()} |`);
}

const zip = await baixar(PACOTE);
const arquivos = unzipSync(new Uint8Array(zip));
const intermediarias = [];
for (const [nome, bytes] of Object.entries(arquivos).sort(([a], [b]) => a.localeCompare(b))) {
  if (!/\.(crt|cer|pem)$/i.test(nome)) continue;
  const c = new X509Certificate(Buffer.from(bytes));
  if (!c.ca || digitaisRaiz.has(c.fingerprint256) || c.subject === c.issuer) continue;
  intermediarias.push({ nome, c });
}
writeFileSync(
  path.join(destino, "intermediarias.pem"),
  intermediarias.map(({ nome, c }) => `# ${nome}: ${cn(c.subject)} (emitida por ${cn(c.issuer)}; ${data(c.validFrom)} a ${data(c.validTo)})\n${pem(c)}`).join("\n"),
);
linhas.push(
  "",
  "## Intermediárias",
  "",
  `\`intermediarias.pem\`: ${intermediarias.length} certificados de AC do pacote ACcompactado.zip (SHA-256 do zip: ${sha256(zip)}), cada um precedido de uma linha de comentário com o arquivo de origem, o titular, o emissor e a validade. Ficam de fora as raízes (já em \`raizes/\`).`,
  "",
);
writeFileSync(path.join(destino, "ORIGEM.md"), linhas.join("\n"));
console.log(`${RAIZES.length} raízes e ${intermediarias.length} intermediárias gravadas em ${destino}.`);
