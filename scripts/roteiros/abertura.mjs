// Roteiro no navegador da demanda abertura-open-source: M1 no build de produção.
// Falha (código 1) se algum passo falhar ou se houver erro de página, console ou resposta >= 500.
//
// Uso: npm run build && PORT=3043 node scripts/roteiros/abertura.mjs
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import prismaPkg from "@prisma/client";
import { findBrowser } from "../navegador.mjs";
import { configSmoke } from "../smoke-config.mjs";

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { porta: PORTA, base: BASE, usarServidorExterno } = configSmoke(process.env);
const prisma = new prismaPkg.PrismaClient();
const resultados = [];
let erros = [];

const log = (msg) => console.log(`${new Date().toISOString().slice(11, 19)} ${msg}`);
const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));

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

async function passo(item, nome, fn) {
  erros = [];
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

async function main() {
  const executablePath = findBrowser();
  if (!executablePath) throw new Error("Nenhum navegador Chrome/Edge/Chromium encontrado. Defina CHROME_PATH.");
  const servidor = await subirServidor();
  const browser = await puppeteer.launch({ executablePath, headless: true, args: ["--no-first-run", "--no-default-browser-check", "--disable-gpu"] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 360, height: 740 });
    page.on("pageerror", (e) => erros.push(`pageerror em ${page.url()}: ${e.message}`));
    page.on("console", (m) => m.type() === "error" && erros.push(`console em ${page.url()}: ${m.text()}`));
    page.on("response", (res) => {
      if (res.status() >= 500) erros.push(`HTTP ${res.status()} em ${res.url()}`);
    });

    log("Entrar como FINANCEIRO");
    await abrir(page, "/login");
    await page.$eval("input[name=email]", (el) => (el.value = "financeiro@aurora.example"));
    await page.$eval("input[name=password]", (el) => (el.value = "financeiro123"));
    await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0", timeout: 60_000 }), page.click("button[type=submit]")]);
    if (new URL(page.url()).pathname.startsWith("/login")) throw new Error("Login falhou.");

    await passo("M1", "grade de orçamento em 360×740 sem rolagem horizontal da página e com rolagem interna", async () => {
      await page.setViewport({ width: 360, height: 740 });
      const orcamento = await prisma.budget.findFirstOrThrow({ orderBy: { year: "desc" } });
      await abrir(page, `/relatorios/orcamentos/${orcamento.id}`);
      const m = await page.evaluate(() => {
        const doc = document.documentElement;
        const table = document.querySelector("table");
        const quadro = table?.parentElement ?? null;
        return {
          docScrollWidth: doc.scrollWidth,
          docClientWidth: doc.clientWidth,
          quadroScrollWidth: quadro ? quadro.scrollWidth : 0,
          quadroClientWidth: quadro ? quadro.clientWidth : 0,
          temQuadro: Boolean(quadro),
        };
      });
      log(`  medidas 360x740: doc=${m.docScrollWidth}/${m.docClientWidth} quadro=${m.quadroScrollWidth}/${m.quadroClientWidth}`);
      if (!m.temQuadro) throw new Error("quadro da tabela não encontrado");
      if (m.docScrollWidth > m.docClientWidth) {
        throw new Error(`página rolou na horizontal: documentElement.scrollWidth (${m.docScrollWidth}) > clientWidth (${m.docClientWidth})`);
      }
      if (m.quadroScrollWidth <= m.quadroClientWidth) {
        throw new Error(`quadro da tabela não rola por dentro: scrollWidth (${m.quadroScrollWidth}) <= clientWidth (${m.quadroClientWidth})`);
      }
    });
  } finally {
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
