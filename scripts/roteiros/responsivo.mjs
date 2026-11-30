// Varredura de responsividade: abre cada rota do smoke (como ADMIN) em 360, 768, 1024 e 1280 px
// e mede se a página rola na horizontal (documentElement.scrollWidth > clientWidth), quem passa da borda,
// e erros de página/console.
//
// Uso: npm run build && node scripts/roteiros/responsivo.mjs [--saida caminho.json]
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

function lerArgSaida(argv) {
  const idx = argv.indexOf("--saida");
  if (idx !== -1 && argv[idx + 1]) return argv[idx + 1];
  return null;
}

const saida = lerArgSaida(process.argv.slice(2));
const larguras = (process.env.LARGURAS || "360,768,1024,1280")
  .split(",")
  .map((s) => Number(s.trim()))
  .filter((n) => Number.isFinite(n) && n > 0);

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
  if (!fs.existsSync(path.join(raiz, ".next", "BUILD_ID"))) {
    throw new Error("Não há build de produção. Rode `npm run build` antes.");
  }
  const bin = path.join(raiz, "node_modules", "next", "dist", "bin", "next");
  const authSecret =
    process.env.AUTH_SECRET && process.env.AUTH_SECRET.length >= 32 && !process.env.AUTH_SECRET.startsWith("troque-")
      ? process.env.AUTH_SECRET
      : crypto.randomBytes(32).toString("base64");
  const env = { ...process.env, APP_URL: process.env.APP_URL || BASE, AUTH_SECRET: authSecret };
  const proc = spawn(process.execPath, [bin, "start", "-p", String(PORTA)], {
    cwd: raiz,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  proc.on("error", (e) => console.error("Roteiro: falha no processo do servidor.", e));
  let saidaSrv = "";
  proc.stdout.on("data", (d) => (saidaSrv += d));
  proc.stderr.on("data", (d) => (saidaSrv += d));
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
    console.error(saidaSrv);
    throw e;
  }
  return proc;
}

async function resolverUrls() {
  const todas = JSON.parse(fs.readFileSync(path.join(raiz, "scripts/smoke-rotas.json"), "utf8")).rotas;
  const rotas = todas.filter(
    (r) => !r.arquivo && (!r.papeis || r.papeis.includes("ADMIN")) && !(r.redireciona && r.redireciona.ADMIN),
  );
  const urls = [];
  for (const r of rotas) {
    let u = r.rota;
    if (r.id) {
      const campo = r.id.campo ?? "id";
      const reg = await prisma[r.id.modelo].findFirst({ where: r.id.onde, select: { [campo]: true } });
      if (!reg) {
        throw new Error(`Sem registro de ${r.id.modelo} para ${r.rota} (${JSON.stringify(r.id.onde)}). O banco tem o seed?`);
      }
      u = u.replace(":id", reg[campo]);
    }
    urls.push(u);
  }
  return urls;
}

let servidor = null;
let browser = null;

try {
  const urls = await resolverUrls();
  servidor = await subirServidor();
  browser = await puppeteer.launch({ executablePath: findBrowser(), headless: true });
  const page = await browser.newPage();

  let erros = [];
  page.on("pageerror", (e) => erros.push(String(e.message).slice(0, 160)));
  page.on("console", (m) => {
    if (m.type() === "error") erros.push(m.text().slice(0, 160));
  });

  await page.setViewport({ width: 1280, height: 800 });
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle0" });
  await page.$eval('input[name="email"]', (e) => (e.value = "admin@aurora.example"));
  await page.$eval('input[name="password"]', (e) => (e.value = "admin123"));
  await Promise.all([
    page.waitForNavigation({ waitUntil: "networkidle0" }).catch(() => {}),
    page.click('button[type="submit"]'),
  ]);

  const resultado = [];
  for (const w of larguras) {
    await page.setViewport({ width: w, height: 800 });
    for (const u of urls) {
      erros = [];
      let status = 0;
      try {
        const resp = await page.goto(`${BASE}${u}`, { waitUntil: "networkidle2", timeout: 45_000 });
        status = resp?.status() ?? 0;
        if (status >= 500) erros.push(`status ${status}`);
      } catch (e) {
        erros.push(`navegação: ${e.message.slice(0, 100)}`);
      }
      const m = await page
        .evaluate(() => {
          const cw = document.documentElement.clientWidth;
          const sw = document.documentElement.scrollWidth;
          const fora = [];
          const rolaDentro = (el) => {
            let p = el.parentElement;
            while (p && p !== document.body) {
              const s = getComputedStyle(p);
              if (/(auto|scroll|hidden|clip)/.test(s.overflowX) && p.scrollWidth > p.clientWidth + 1) return true;
              p = p.parentElement;
            }
            return false;
          };
          const passa = (el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.right > cw + 1;
          };
          if (sw > cw) {
            for (const el of document.querySelectorAll("header *, main *")) {
              if (!passa(el) || rolaDentro(el)) continue;
              if ([...el.children].some((c) => passa(c))) continue;
              const r = el.getBoundingClientRect();
              const txt = (el.textContent || "").trim().slice(0, 30);
              fora.push(
                `${el.tagName.toLowerCase()}.${String(el.className).split(" ").filter(Boolean).slice(0, 5).join(".")} [w=${Math.round(r.width)} →${Math.round(r.right)}] "${txt}"`,
              );
              if (fora.length >= 4) break;
            }
          }
          return { cw, sw, fora };
        })
        .catch(() => ({ cw: 0, sw: 0, fora: [] }));

      const errosUnicos = [...new Set(erros)].slice(0, 3);
      resultado.push({ largura: w, rota: u, status, ...m, erros: errosUnicos });
      const rola = m.sw > m.cw;
      process.stdout.write(`${w} ${rola ? "ROLA" : "ok  "} ${u} ${m.sw}/${m.cw}${errosUnicos.length ? " ERRO" : ""}\n`);
      if (rola && m.fora.length > 0) {
        for (const c of m.fora) console.log(`   -> ${c}`);
      }
    }
  }

  if (saida) {
    fs.mkdirSync(path.dirname(path.resolve(saida)), { recursive: true });
    fs.writeFileSync(saida, JSON.stringify(resultado, null, 1));
  }

  const resumo = larguras.map((w) => {
    const r = resultado.filter((x) => x.largura === w);
    return `${w}px: ${r.filter((x) => x.sw > x.cw).length}/${r.length} rolam; ${r.filter((x) => x.erros.length).length} com erro`;
  });
  console.log("\nRESUMO\n" + resumo.join("\n"));

  const falhou = resultado.some((x) => x.sw > x.cw || x.erros.length > 0 || x.status >= 500 || x.cw === 0);
  if (falhou) process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (servidor) servidor.kill();
  await prisma.$disconnect();
}
