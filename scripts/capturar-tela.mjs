// Abre o sistema num navegador sem janela, entra com o usuário de demonstração
// e salva a foto de uma página. Uso: node scripts/capturar-tela.mjs <url-base> <arquivo.png> [caminho]
import fs from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer-core";
import { findBrowser } from "./navegador.mjs";

const [base, out, route = "/"] = process.argv.slice(2);
if (!base || !out) {
  console.error("Uso: node scripts/capturar-tela.mjs http://localhost:3000 saida.png [/caminho]");
  process.exit(2);
}

const executablePath = findBrowser();
if (!executablePath) {
  console.error("Nenhum navegador Chrome/Edge/Chromium encontrado. Defina CHROME_PATH.");
  process.exit(3);
}

const browser = await puppeteer.launch({
  executablePath,
  headless: true,
  args: ["--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "--disable-gpu"],
});
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  await page.goto(base + "/login", { waitUntil: "networkidle0", timeout: 60000 });
  await page.$eval("input[name=email]", (el) => (el.value = "admin@aurora.example"));
  await page.$eval("input[name=password]", (el) => (el.value = "admin123"));
  await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0", timeout: 60000 }), page.click("button[type=submit]")]);
  if (route !== "/") await page.goto(base + route, { waitUntil: "networkidle0", timeout: 60000 });
  // Espera as animações dos gráficos (aprox. 120 quadros)
  await new Promise((r) => setTimeout(r, 2000));
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  await page.screenshot({ path: path.resolve(out) });
  console.log("Foto salva em", path.resolve(out));
} finally {
  await browser.close();
}
