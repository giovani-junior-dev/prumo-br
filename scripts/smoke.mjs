// Smoke das telas: entra com os 3 usuários de demonstração e abre cada rota de
// scripts/smoke-rotas.json. Falha (código 1) se alguma rota não responder 200, cair em
// outro endereço sem ser esperado, lançar erro de página ou escrever erro no console.
//
// Uso: PORT=3101 npm run smoke   (sobe `next start -p 3101`; padrão 3000; exige npm run build)
//      BASE_URL=http://localhost:3101 npm run smoke   (usa um servidor já rodando)
//      SMOKE_ESTRESSE=1 PORT=3101 npm run smoke   (abre cada rota N vezes com a CPU ocupada; ver smoke-config.mjs)
//      SMOKE_NAVEGACAO=1 PORT=3101 npm run smoke  (clica em links e envia formulários e espera a tela trocar no cliente)
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import prismaPkg from "@prisma/client";
import { findBrowser } from "./navegador.mjs";
import { conferirArquivo, configEstresse, configNavegacao, configSmoke, prepararCasoNavegacao, rotasDoPapel, SEM_LOGIN, telaTrocou } from "./smoke-config.mjs";

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { porta: PORTA, base: BASE, usarServidorExterno } = configSmoke(process.env);
const ESTRESSE = configEstresse(process.env, os.cpus().length);
const NAVEGACAO = configNavegacao(process.env);
const USUARIOS = [
  { papel: "ADMIN", email: "admin@aurora.example", senha: "admin123" },
  { papel: "FINANCEIRO", email: "financeiro@aurora.example", senha: "financeiro123" },
  { papel: "LEITURA", email: "leitura@aurora.example", senha: "leitura123" },
];

function portaOcupada(porta) {
  return new Promise((resolve) => {
    const s = net.createConnection({ host: "127.0.0.1", port: porta });
    s.once("connect", () => (s.end(), resolve(true)));
    s.once("error", () => resolve(false));
  });
}

async function esperarServidor(url, ms) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) {
    try {
      const r = await fetch(url + "/login");
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Servidor não respondeu em ${url} depois de ${ms / 1000}s.`);
}

async function subirServidor() {
  if (usarServidorExterno) return null;
  if (await portaOcupada(PORTA)) {
    console.error(`A porta ${PORTA} já está em uso. Use outra PORT ou passe BASE_URL do servidor que deve ser testado.`);
    process.exit(2);
  }
  if (!fs.existsSync(path.join(raiz, ".next", "BUILD_ID"))) {
    console.error("Não há build de produção. Rode `npm run build` antes do smoke.");
    process.exit(2);
  }
  const bin = path.join(raiz, "node_modules", "next", "dist", "bin", "next");
  const proc = spawn(process.execPath, [bin, "start", "-p", String(PORTA)], { cwd: raiz, stdio: ["ignore", "pipe", "pipe"] });
  proc.on("error", (e) => console.error("Smoke: falha no processo do servidor.", e)); // sem listener, derruba o smoke
  let log = "";
  proc.stdout.on("data", (d) => (log += d));
  proc.stderr.on("data", (d) => (log += d));
  try {
    await esperarServidor(BASE, 60_000);
  } catch (e) {
    proc.kill();
    console.error(log);
    throw e;
  }
  return proc;
}

/** Troca ':id' pelo primeiro registro que atende ao filtro da rota (campo `id`, ou o de `id.campo`). */
async function resolverRotas(rotas) {
  const prisma = new prismaPkg.PrismaClient();
  try {
    const out = [];
    for (const r of rotas) {
      let url = r.rota;
      let redireciona = r.redireciona;
      if (r.id) {
        const campo = r.id.campo ?? "id";
        const reg = await prisma[r.id.modelo].findFirst({ where: r.id.onde, select: { [campo]: true } });
        if (!reg) throw new Error(`Sem registro de ${r.id.modelo} para ${r.rota} (${JSON.stringify(r.id.onde)}). O banco tem o seed?`);
        url = url.replace(":id", reg[campo]);
        if (redireciona) redireciona = Object.fromEntries(Object.entries(redireciona).map(([p, v]) => [p, v.replace(":id", reg[campo])]));
      }
      out.push({ ...r, url, redireciona });
    }
    return out;
  } finally {
    await prisma.$disconnect();
  }
}

/** Erro de hidratação do React (#418/#423/#425) ou o efeito dele nos scripts de streaming. */
function ehHidratacao(e) {
  return /Minified React error #(418|423|425)|reading 'parentNode'/.test(e);
}

/** Processos em laço que ocupam a CPU: com a máquina carregada, os chunks do cliente chegam depois do início da hidratação. */
function ocuparCpu(n) {
  return Array.from({ length: n }, () => spawn(process.execPath, ["-e", "for(;;){}"], { stdio: "ignore" }).on("error", (e) => console.error("Smoke: falha no processo de carga.", e)));
}

async function entrar(page, u) {
  await page.goto(BASE + "/login", { waitUntil: "networkidle0", timeout: 60_000 });
  await page.$eval("input[name=email]", (el, v) => (el.value = v), u.email);
  await page.$eval("input[name=password]", (el, v) => (el.value = v), u.senha);
  await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0", timeout: 60_000 }), page.click("button[type=submit]")]);
  if (new URL(page.url()).pathname.startsWith("/login")) throw new Error(`Login falhou para ${u.email}.`);
}

/** Lê onde a tela está agora: caminho da URL e título (<h1>) da página. */
function telaAtual(page) {
  return page.evaluate(() => ({ pathname: location.pathname, titulo: document.querySelector("main h1")?.textContent ?? null }));
}

/**
 * Modo navegação: abre a página de origem com page.goto, mas a troca de tela é feita pelo próprio app
 * (clique em link ou envio de formulário com server action + redirect), como o usuário faz. Reprova se a
 * URL e o título da página nova não aparecerem dentro da espera.
 */
async function smokeNavegacao(executablePath) {
  const { casos } = JSON.parse(fs.readFileSync(path.join(raiz, "scripts", "smoke-navegacao.json"), "utf8"));
  const servidor = await subirServidor();
  const usuarios = USUARIOS.filter((u) => NAVEGACAO.papeis.includes(u.papel));
  const browser = await puppeteer.launch({ executablePath, headless: true, args: ["--no-first-run", "--no-default-browser-check", "--disable-gpu"] });
  console.log(`Modo navegação: ${casos.length} casos, ${NAVEGACAO.repeticoes} rodada(s), papéis ${usuarios.map((u) => u.papel).join(", ")}, espera ${NAVEGACAO.espera} ms.`);
  const resultados = [];
  try {
    for (const u of usuarios) {
      const ctx = await browser.createBrowserContext();
      const page = await ctx.newPage();
      await page.setViewport({ width: 1366, height: 860 });
      let erros = [];
      page.on("pageerror", (e) => erros.push(`pageerror: ${e.message}`));
      page.on("console", (m) => m.type() === "error" && erros.push(`console: ${m.text()}`));
      await entrar(page, u);
      for (let rodada = 1; rodada <= NAVEGACAO.repeticoes; rodada++) for (const bruto of casos) {
        const caso = prepararCasoNavegacao(bruto, Date.now().toString(36).toUpperCase());
        erros = [];
        let ms = 0;
        try {
          await page.goto(BASE + caso.de, { waitUntil: "networkidle0", timeout: 60_000 });
          // Como quem lê a tela antes de clicar: hidratação terminada e prefetch dos links feito.
          await new Promise((r) => setTimeout(r, 1000));
          for (const c of caso.preencher) await page.$eval(c.seletor, (el, v) => (el.value = v), c.valor);
          const t0 = Date.now();
          await page.$eval(caso.clicar, (el) => el.click());
          let atual = await telaAtual(page);
          while (!telaTrocou(caso, atual) && Date.now() - t0 < NAVEGACAO.espera) {
            await new Promise((r) => setTimeout(r, 100));
            atual = await telaAtual(page);
          }
          ms = Date.now() - t0;
          if (!telaTrocou(caso, atual)) erros.push(`tela não trocou em ${NAVEGACAO.espera} ms: ficou em ${atual.pathname} com título "${atual.titulo}"`);
        } catch (e) {
          erros.push(`navegação: ${e.message}`);
        }
        resultados.push({ papel: u.papel, caso: caso.nome, rodada, ms, erros: [...erros] });
      }
      await ctx.close();
    }
  } finally {
    await browser.close();
    if (servidor) servidor.kill();
  }

  const falhas = resultados.filter((r) => r.erros.length);
  const larg = Math.max(...resultados.map((r) => r.caso.length));
  for (const r of resultados) {
    console.log(`${r.erros.length ? "FALHA" : "ok   "} ${r.papel.padEnd(10)} ${r.caso.padEnd(larg)} #${r.rodada} ${String(r.ms).padStart(5)} ms`);
    for (const e of r.erros) console.log(`      ${e.slice(0, 300)}`);
  }
  console.log(`\n${resultados.length} navegações, ${falhas.length} com falha.`);
  process.exit(falhas.length ? 1 : 0);
}

async function main() {
  const executablePath = findBrowser();
  if (!executablePath) {
    console.error("Nenhum navegador Chrome/Edge/Chromium encontrado. Defina CHROME_PATH.");
    process.exit(3);
  }
  if (NAVEGACAO) return smokeNavegacao(executablePath);
  const { rotas } = JSON.parse(fs.readFileSync(path.join(raiz, "scripts", "smoke-rotas.json"), "utf8"));
  const lista = await resolverRotas(rotas);
  const servidor = await subirServidor();
  // Fora do modo estresse, um navegador sem sessão abre as rotas públicas (semLogin, spec 05).
  const usuarios = ESTRESSE ? USUARIOS.filter((u) => ESTRESSE.papeis.includes(u.papel)) : [...USUARIOS, { papel: SEM_LOGIN }];
  const repeticoes = ESTRESSE?.repeticoes ?? 1;
  const browser = await puppeteer.launch({ executablePath, headless: true, args: ["--no-first-run", "--no-default-browser-check", "--disable-gpu"] });
  const carga = ESTRESSE ? ocuparCpu(ESTRESSE.carga) : [];
  if (ESTRESSE) console.log(`Modo estresse: ${repeticoes} aberturas por rota, ${carga.length} processos ocupando a CPU, papéis ${usuarios.map((u) => u.papel).join(", ")}.`);
  const resultados = [];
  try {
    for (const u of usuarios) {
      const ctx = await browser.createBrowserContext();
      const page = await ctx.newPage();
      await page.setViewport({ width: 1366, height: 860 });
      let erros = [];
      page.on("pageerror", (e) => erros.push(`pageerror: ${e.message}`));
      page.on("console", (m) => m.type() === "error" && erros.push(`console: ${m.text()}`));
      if (u.papel !== SEM_LOGIN) await entrar(page, u);
      const abrir = async (r) => {
        erros = [];
        if (r.arquivo) {
          // rota de arquivo: busca com os cookies da página, sem abrir o visualizador
          const resp = await page.evaluate(async (url) => {
            const res = await fetch(url, { redirect: "manual" });
            const b = new Uint8Array(await res.arrayBuffer());
            return { status: res.status, tipo: res.headers.get("content-type"), inicio: String.fromCharCode(...b.slice(0, 5)) };
          }, BASE + r.url).catch((e) => ({ status: 0, tipo: null, inicio: "", falha: e.message }));
          const errosArquivo = resp.falha ? [`fetch: ${resp.falha}`] : conferirArquivo(r, resp);
          return { status: resp.status, erros: [...erros, ...errosArquivo] };
        }
        let status = 0;
        try {
          const resp = await page.goto(BASE + r.url, { waitUntil: "networkidle0", timeout: 60_000 });
          status = resp?.status() ?? 0;
        } catch (e) {
          erros.push(`navegação: ${e.message}`);
        }
        const final = new URL(page.url());
        const esperado = r.redireciona?.[u.papel];
        const pedido = new URL(BASE + r.url);
        if (status !== 200) erros.push(`status ${status}`);
        if (esperado && final.pathname !== esperado) erros.push(`esperava ir para ${esperado}, ficou em ${final.pathname}`);
        if (esperado && !final.searchParams.get("aviso")) erros.push("redirecionou sem o aviso de permissão");
        if (!esperado && final.pathname !== pedido.pathname) erros.push(`redirecionou para ${final.pathname}`);
        return { status, erros: [...erros] };
      };
      for (let rodada = 1; rodada <= repeticoes; rodada++) for (const r of rotasDoPapel(lista, u.papel)) {
        const t0 = Date.now();
        // Sem repetir: erro de hidratação reprova. A causa do #418 intermitente era um bug do React
        // embutido no Next 15.5 (React #35210, corrigido no Next 16.4.6); o modo estresse cobre a regressão.
        const res = await abrir(r);
        resultados.push({ papel: u.papel, rota: r.rota, rodada, status: res.status, ms: Date.now() - t0, erros: res.erros });
      }
      await ctx.close();
    }
  } finally {
    await browser.close();
    for (const p of carga) p.kill();
    if (servidor) servidor.kill();
  }

  const falhas = resultados.filter((r) => r.erros.length);
  const mostrar = ESTRESSE ? falhas : resultados;
  const larg = Math.max(...resultados.map((r) => r.rota.length));
  for (const r of mostrar) {
    const ok = r.erros.length ? "FALHA" : "ok   ";
    console.log(`${ok} ${r.papel.padEnd(10)} ${r.rota.padEnd(larg)}${ESTRESSE ? ` #${r.rodada}` : ""} ${String(r.status).padStart(3)} ${String(r.ms).padStart(5)} ms`);
    for (const e of r.erros) console.log(`      ${e.slice(0, 300)}`);
  }
  const hidratacao = falhas.filter((r) => r.erros.some(ehHidratacao)).length;
  console.log(`\n${resultados.length} aberturas, ${falhas.length} com falha (${hidratacao} de hidratação).`);
  process.exit(falhas.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
