// Roteiro no navegador da spec 14 (fechamento na integração): N1–N4 no build de produção.
// Cada passo é independente: uma falha não para os outros, e o resumo lista o resultado de cada item.
// Falha (código 1) se algum passo falhar ou se houver erro de página, console ou resposta >= 500.
//
// Uso: npm run build && APP_URL=http://localhost:3042 PORT=3042 node scripts/roteiros/spec14-fechamento.mjs
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import prismaPkg from "@prisma/client";
import { findBrowser } from "../navegador.mjs";
import { configSmoke } from "../smoke-config.mjs";

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { porta: PORTA, base: BASE, usarServidorExterno } = configSmoke(process.env);
const prisma = new prismaPkg.PrismaClient();
const marca = `F${Date.now().toString(36).toUpperCase()}`;
const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "roteiro14-fechamento-"));
const resultados = [];
let erros = [];
let ignorar = null;

const log = (msg) => console.log(`${new Date().toISOString().slice(11, 19)} ${msg}`);
const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));
const hoje = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), 12));
};

async function esperar(cond, descricao, ms = 15_000) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) {
    const r = await cond();
    if (r) return r;
    await pausa(300);
  }
  throw new Error(`tempo esgotado esperando: ${descricao}`);
}

async function subirServidor() {
  if (usarServidorExterno) return null;
  if (!fs.existsSync(path.join(raiz, ".next", "BUILD_ID"))) throw new Error("Não há build de produção. Rode `npm run build` antes.");
  const bin = path.join(raiz, "node_modules", "next", "dist", "bin", "next");
  const authSecret =
    process.env.AUTH_SECRET && process.env.AUTH_SECRET.length >= 32 && !process.env.AUTH_SECRET.startsWith("troque-")
      ? process.env.AUTH_SECRET
      : crypto.randomBytes(32).toString("base64");
  const env = { ...process.env, APP_URL: process.env.APP_URL || BASE, AUTH_SECRET: authSecret };
  const proc = spawn(process.execPath, [bin, "start", "-p", String(PORTA)], { cwd: raiz, env, stdio: ["ignore", "pipe", "pipe"] });
  proc.on("error", (e) => console.error("Roteiro: falha no processo do servidor.", e));
  let saida = "";
  proc.stdout.on("data", (d) => (saida += d));
  proc.stderr.on("data", (d) => (saida += d));
  try {
    await esperar(async () => {
      try {
        return (await fetch(BASE + "/login")).ok;
      } catch {
        return false;
      }
    }, "servidor", 60_000);
  } catch (e) {
    proc.kill();
    console.error(saida);
    throw e;
  }
  return proc;
}

/** Espera o React assumir os formulários: digitar antes disso perde o texto. */
async function esperarHidratar(page) {
  await page.waitForFunction(() => [...document.querySelectorAll("form")].every((f) => Object.keys(f).some((k) => k.startsWith("__reactFiber"))), { timeout: 30_000 });
}

async function abrir(page, rota) {
  const r = await page.goto(BASE + rota, { waitUntil: "networkidle0", timeout: 60_000 });
  if (!r || r.status() !== 200) throw new Error(`${rota} respondeu ${r?.status()}`);
  await esperarHidratar(page);
}

const texto = (page) => page.evaluate(() => document.body.innerText);
async function esperarTexto(page, t, ms = 15_000) {
  try {
    await page.waitForFunction((x) => document.body.innerText.includes(x), { timeout: ms }, t);
  } catch {
    throw new Error(`a tela não mostrou "${t}" em ${ms / 1000} s`);
  }
}
const valor = (page, seletor) => page.$eval(seletor, (el) => el.value);

async function passo(item, nome, fn) {
  erros = [];
  ignorar = null;
  log(`▶ ${item} ${nome}`);
  try {
    await fn();
    if (erros.length) throw new Error(erros.join(" | "));
    resultados.push({ item, nome, ok: true });
    log(`✔ ${item}`);
  } catch (e) {
    resultados.push({ item, nome, ok: false, motivo: e.message });
    log(`✘ ${item}: ${e.message}`);
  }
}

function arquivo(nome, conteudo) {
  const f = path.join(pasta, nome);
  fs.writeFileSync(f, conteudo);
  return f;
}

function rodarTsx(args) {
  const tsxCli = path.join(raiz, "node_modules", "tsx", "dist", "cli.mjs");
  const env = { ...process.env, APP_URL: process.env.APP_URL || BASE };
  return execFileSync(process.execPath, [tsxCli, ...args], { cwd: raiz, env, encoding: "utf8" });
}

async function main() {
  const executablePath = findBrowser();
  if (!executablePath) throw new Error("Nenhum navegador Chrome/Edge/Chromium encontrado. Defina CHROME_PATH.");
  const servidor = await subirServidor();
  const browser = await puppeteer.launch({ executablePath, headless: true, args: ["--no-first-run", "--no-default-browser-check", "--disable-gpu"] });
  const limpar = [];
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    page.on("pageerror", (e) => erros.push(`pageerror em ${page.url()}: ${e.message}`));
    page.on("console", (m) => m.type() === "error" && !(ignorar && ignorar.test(m.text())) && erros.push(`console em ${page.url()}: ${m.text()}`));
    page.on("response", (res) => {
      if (res.status() >= 500) erros.push(`HTTP ${res.status()} em ${res.url()}`);
    });

    await passo("N1", "esqueci a senha com X-Forwarded-Host forjado gera link com APP_URL", async () => {
      const usuario = await prisma.user.findFirstOrThrow({ where: { active: true, role: "LEITURA" } });
      const inicioN1 = new Date();
      limpar.push(async () => {
        await prisma.emailMessage.deleteMany({ where: { to: usuario.email, createdAt: { gte: inicioN1 } } });
        await prisma.userToken.deleteMany({ where: { email: usuario.email, kind: "RESET", createdAt: { gte: inicioN1 } } });
      });
      await abrir(page, "/login/esqueci");
      await page.setRequestInterception(true);
      const interceptar = (req) => {
        const headers = { ...req.headers(), "x-forwarded-host": "atacante.example", "x-forwarded-proto": "http" };
        if (headers.origin) headers.origin = "http://atacante.example";
        return req.continue({ headers });
      };
      page.on("request", interceptar);
      try {
        await page.type("input[name=email]", usuario.email);
        await page.click("button[type=submit]");
        await esperarTexto(page, "Se o e-mail estiver cadastrado");
      } finally {
        page.off("request", interceptar);
        await page.setRequestInterception(false);
      }

      rodarTsx([path.join(raiz, "scripts", "agenda.ts"), "usuarios:redefinicoes"]);

      const msg = await prisma.emailMessage.findFirst({
        where: { to: usuario.email, createdAt: { gte: inicioN1 } },
        orderBy: { createdAt: "desc" },
      });
      if (!msg) throw new Error("nenhum e-mail de redefinição foi gravado pela rotina");
      const corpo = `${msg.html}\n${msg.text}`;
      if (corpo.includes("atacante.example")) throw new Error("o e-mail gravado contém atacante.example");
      const appUrl = (process.env.APP_URL || process.env.AUTH_URL || BASE).replace(/\/$/, "");
      if (!msg.html.includes(`${appUrl}/senha/`)) {
        throw new Error(`o link do e-mail não começa com ${appUrl}/senha/`);
      }
    });

    log("Entrar como FINANCEIRO");
    await abrir(page, "/login");
    await page.$eval("input[name=email]", (el) => (el.value = "financeiro@aurora.example"));
    await page.$eval("input[name=password]", (el) => (el.value = "financeiro123"));
    await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0", timeout: 60_000 }), page.click("button[type=submit]")]);
    if (new URL(page.url()).pathname.startsWith("/login")) throw new Error("Login falhou.");

    await passo("N2", "NF-e com protocolo 302 e infProt falso em PI é recusada ou não autorizada", async () => {
      const scriptXml = `
        import { gerarCadeiaDeTeste } from "./tests/fixtures/certificado";
        import { assinarNFe, assinarProtocolo } from "./tests/fixtures/nfe-assinada";
        import { comProtocolo, NFE_COM_IMPOSTOS } from "./tests/fixtures/nfe";
        const cadeia = gerarCadeiaDeTeste();
        const sefazSp = gerarCadeiaDeTeste({ cn: "SECRETARIA DA FAZENDA E PLANEJAMENTO:46377222000129" });
        const assinada = assinarNFe(NFE_COM_IMPOSTOS, cadeia.emitente);
        const chave = /Id="NFe([0-9A-Z]{44})"/.exec(assinada)![1];
        const denegada = assinarProtocolo(comProtocolo(assinada, "302", "Uso Denegado"), sefazSp.emitente);
        const falso = '<?x <infProt Id="IDX"><chNFe>' + chave + '</chNFe><nProt>1</nProt><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt> ?>';
        process.stdout.write(denegada.replace('<protNFe versao="4.00">', '<protNFe versao="4.00">' + falso));
      `;
      const xml = rodarTsx(["-e", scriptXml]);
      const nomeXml = `nfe-pi-${marca}.xml`;
      const caminhoXml = arquivo(nomeXml, xml);
      limpar.push(() => prisma.attachment.deleteMany({ where: { fileName: nomeXml } }));

      await abrir(page, "/compras/contas/nfe");
      const input = await page.$("form:has(input[name=arquivos]) input[type=file][name=arquivos]");
      await input.uploadFile(caminhoXml);
      await Promise.all([
        page.waitForNavigation({ waitUntil: "networkidle0", timeout: 60_000 }).catch(() => null),
        page.click("form:has(input[name=arquivos]) button[type=submit]"),
      ]);
      await esperar(async () => {
        const t = await texto(page);
        return t.includes("instrução de processamento") || t.includes("não autoriza") || t.includes("AUTORIZADA") || t.includes("Protocolo autorizado");
      }, "resposta da importação de NF-e");
      const t = await texto(page);
      if (t.includes("AUTORIZADA") || t.includes("Protocolo autorizado") || t.includes("cStat 100")) {
        throw new Error("a NF-e com protocolo falso em PI apareceu como AUTORIZADA");
      }
      if (!t.includes("instrução de processamento") && !t.includes("não autoriza")) {
        throw new Error("a tela não mostrou recusa nem aviso de não autorizada");
      }
    });

    await passo("N3", "dois cliques seguidos em conciliar a mesma linha geram apenas 1 lançamento sem erro 500", async () => {
      const banco = await prisma.bankAccount.findFirstOrThrow({ where: { account: { archived: false } }, orderBy: { account: { code: "asc" } } });
      const contaDespesa = await prisma.account.findFirstOrThrow({ where: { archived: false, systemKey: null, type: "EXPENSE" }, orderBy: { code: "asc" } });
      const marcador = `Conciliar Duplo ${marca}`;
      const linha = await prisma.statementLine.create({
        data: { bankAccountId: banco.id, date: hoje(), payee: marcador, amount: -1234, status: "UNRECONCILED", importBatch: "roteiro-fechamento" },
      });
      limpar.push(async () => {
        const l = await prisma.statementLine.findUnique({ where: { id: linha.id } });
        await prisma.statementLine.delete({ where: { id: linha.id } }).catch(() => undefined);
        if (l?.journalId) await prisma.journal.delete({ where: { id: l.journalId } }).catch(() => undefined);
      });

      await abrir(page, `/contabilidade/bancos/${banco.id}/conciliar?q=${encodeURIComponent(marcador)}`);
      const formSel = `form:has(input[name=lineId][value="${linha.id}"])`;
      if (!(await page.$(`${formSel} select[name=accountId]`))) {
        await page.click("button::-p-text(Criar)");
        await page.waitForSelector(`${formSel} select[name=accountId]`, { timeout: 10_000 });
      }
      await page.select(`${formSel} select[name=accountId]`, contaDespesa.id);
      const btn = await page.$(`${formSel} button[type=submit]`);
      if (!btn) throw new Error("botão Criar e conciliar não encontrado");

      await Promise.all([btn.click(), btn.click()]);

      const linhaFinal = await esperar(async () => {
        const l = await prisma.statementLine.findUnique({ where: { id: linha.id } });
        return l?.status === "RECONCILED" && l.journalId ? l : null;
      }, "linha conciliada no banco");

      const qtdLancamentos = await prisma.journal.count({ where: { id: linhaFinal.journalId } });
      if (qtdLancamentos !== 1) throw new Error(`esperado 1 lançamento ligado à linha, encontrados ${qtdLancamentos}`);
      const qtdLinhasMesmoLancamento = await prisma.statementLine.count({ where: { journalId: linhaFinal.journalId } });
      if (qtdLinhasMesmoLancamento !== 1) throw new Error(`esperada 1 linha ligada ao lançamento, encontradas ${qtdLinhasMesmoLancamento}`);

      await pausa(1_500);
      const t = await texto(page);
      if (t.includes("Algo deu errado") || t.includes("Internal Server Error")) {
        throw new Error("a tela mostrou erro inesperado após o duplo clique");
      }
      if (t.includes(marcador)) {
        if (!t.includes("Esta linha já foi conciliada.")) {
          throw new Error("a linha continuou visível sem a mensagem 'Esta linha já foi conciliada.'");
        }
      }
    });

    const contas = await prisma.account.findMany({ where: { archived: false, type: { in: ["REVENUE", "EXPENSE"] } }, orderBy: { code: "asc" }, take: 1 });
    const orcamento = await prisma.budget.create({ data: { name: `Orçamento ${marca}`, year: 2032 } });
    limpar.push(() => prisma.budget.delete({ where: { id: orcamento.id } }));
    const celula = (conta, mes) => `input[aria-label="${conta.name} ${mes}"]`;

    await passo("N4", "grade de orçamento: CSV + Enter na mesma conta sem recarregar + recarregar mantém valores", async () => {
      await abrir(page, `/relatorios/orcamentos/${orcamento.id}`);
      const [c1] = contas;
      const csv = arquivo(`orcamento-${marca}.csv`, `conta;nome;jan;fev;mar;abr;mai;jun;jul;ago;set;out;nov;dez\n${c1.code};${c1.name};1.234,00;0;0;0;0;0;0;0;0;0;0;0\n`);
      const input = await page.$("form:has(input[type=file][name=arquivo]) input[type=file][name=arquivo]");
      await input.uploadFile(csv);
      await page.click("form:has(input[type=file][name=arquivo]) button[type=submit]");
      await esperarTexto(page, "1 conta importada.");
      await esperar(async () => (await valor(page, celula(c1, "jan"))) === "1.234,00", `célula ${c1.code}/jan mostrar 1.234,00`, 10_000);
      await page.click("::-p-text(Salvar orçamento)");
      await esperarTexto(page, "Orçamento salvo.");

      await page.click(celula(c1, "fev"));
      await page.type(celula(c1, "fev"), "777");
      await Promise.all([
        page.waitForResponse((res) => res.request().method() === "POST" && res.url().includes(`/relatorios/orcamentos/${orcamento.id}`)),
        page.keyboard.press("Enter"),
      ]);
      await esperarTexto(page, "Orçamento salvo.");

      await page.reload({ waitUntil: "networkidle0", timeout: 60_000 });
      await esperarHidratar(page);
      const janApos = await valor(page, celula(c1, "jan"));
      if (janApos !== "1.234,00") throw new Error(`após recarregar, ${c1.code}/jan mostrou "${janApos}" (esperado "1.234,00")`);
      const fevApos = await valor(page, celula(c1, "fev"));
      if (fevApos !== "777,00") throw new Error(`após recarregar, ${c1.code}/fev mostrou "${fevApos}" (esperado "777,00")`);

      const l1 = await prisma.budgetLine.findUnique({ where: { budgetId_accountId_month: { budgetId: orcamento.id, accountId: c1.id, month: 1 } } });
      if (l1?.amount !== 123_400) throw new Error(`no banco ${c1.code}/jan tem ${l1?.amount ?? "nada"} (esperado 123400)`);
      const l2 = await prisma.budgetLine.findUnique({ where: { budgetId_accountId_month: { budgetId: orcamento.id, accountId: c1.id, month: 2 } } });
      if (l2?.amount !== 77_700) throw new Error(`no banco ${c1.code}/fev tem ${l2?.amount ?? "nada"} (esperado 77700)`);
    });
  } finally {
    for (const f of limpar.reverse()) await f().catch(() => undefined);
    await browser.close();
    servidor?.kill();
    await prisma.$disconnect();
  }
}

main()
  .then(() => {
    const falhas = resultados.filter((r) => !r.ok);
    console.log(`\n${resultados.length} passos, ${falhas.length} falha(s).`);
    for (const r of resultados) console.log(`  ${r.ok ? "ok   " : "FALHA"} ${r.item} ${r.nome}${r.ok ? "" : `: ${r.motivo}`}`);
    if (falhas.length) process.exitCode = 1;
  })
  .catch((e) => {
    console.error(`\nFALHA: ${e.message}`);
    process.exitCode = 1;
  });
