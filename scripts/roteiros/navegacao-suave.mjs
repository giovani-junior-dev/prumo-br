// Reprodução: clique em link (navegação no cliente do Next) que às vezes não troca de tela.
// Abre cada página, espera, clica no link e mostra para onde foi depois de 12 s. Não muda dados.
// Uso: com o servidor rodando, BASE_URL=http://localhost:3008 node scripts/roteiros/navegacao-suave.mjs
import puppeteer from "puppeteer-core";
import { findBrowser } from "../navegador.mjs";

const BASE = (process.env.BASE_URL || "http://localhost:3008").replace(/\/$/, "");
const CASOS = [
  ["/contabilidade/bancos/regras/nova", "main a[href='/contabilidade/bancos/regras']"],
  ["/contabilidade/bancos", "a[href='/contabilidade/bancos/regras']"],
  ["/contabilidade/bancos/regras", "a[href='/contabilidade/bancos/regras/nova']"],
  ["/vendas/faturas/nova", "main a[href='/vendas/faturas']"],
  ["/contabilidade/plano-de-contas", "main a[href='/contabilidade/bancos']"],
  ["/contabilidade/lancamentos/novo", "main a[href='/contabilidade/lancamentos']"],
];

const browser = await puppeteer.launch({ executablePath: findBrowser(), headless: true });
try {
  const p = await browser.newPage();
  p.on("pageerror", (e) => console.log("pageerror", e.message));
  await p.goto(BASE + "/login", { waitUntil: "networkidle0" });
  await p.$eval("input[name=email]", (el) => (el.value = "financeiro@aurora.example"));
  await p.$eval("input[name=password]", (el) => (el.value = "financeiro123"));
  await Promise.all([p.waitForNavigation({ waitUntil: "networkidle0" }), p.click("button[type=submit]")]);
  let falhas = 0;
  for (const [de, seletor] of CASOS) {
    await p.goto(BASE + de, { waitUntil: "networkidle0" });
    await new Promise((r) => setTimeout(r, 1500));
    const alvo = await p.$eval(seletor, (a) => (a.click(), a.getAttribute("href")));
    await new Promise((r) => setTimeout(r, 12_000));
    const foi = await p.evaluate(() => location.pathname);
    if (foi !== alvo) falhas++;
    console.log(`${foi === alvo ? "foi   " : "FICOU "} ${de} → ${alvo} (está em ${foi})`);
  }
  console.log(`${falhas} de ${CASOS.length} cliques não trocaram de tela.`);
} finally {
  await browser.close();
}
