// Roteiro no navegador da spec 08: faz pelos cliques o que os testes de serviço cobrem.
//   1. cria uma regra bancária no editor e concilia uma linha pelo OK da sugestão da regra;
//   2. transfere entre contas pela tela própria;
//   3. envia um arquivo para a caixa de documentos e cria uma conta a pagar a partir dele;
//   4. reclassifica uma linha em Localizar e reclassificar;
//   5. abre o painel de auditoria e o relatório de histórico.
// Cada passo confere o resultado no banco. Falha (código 1) com qualquer erro de página ou de console.
// Quando a action grava mas o navegador não troca de tela (navegação no cliente que não acontece; ver
// scripts/roteiros/navegacao-suave.mjs), o passo segue pelo banco e o resumo lista o aviso.
//
// Uso: npm run build && PORT=3008 node scripts/roteiros/spec08.mjs
//      BASE_URL=http://localhost:3008 node scripts/roteiros/spec08.mjs   (servidor já rodando)
// Grava dados no banco do .env (o seed apaga e recria).
import fs from "node:fs";
import os from "node:os";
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
const marca = `R${Date.now().toString(36).toUpperCase()}`;
const erros = [];
const passos = [];
const avisos = [];

const log = (msg) => console.log(`${new Date().toISOString().slice(11, 19)} ${msg}`);
const hoje = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), 12));
};

async function esperar(cond, descricao, ms = 20_000) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) {
    const r = await cond();
    if (r) return r;
    await new Promise((ok) => setTimeout(ok, 300));
  }
  throw new Error(`Tempo esgotado esperando: ${descricao}`);
}

async function subirServidor() {
  if (usarServidorExterno) return null;
  if (!fs.existsSync(path.join(raiz, ".next", "BUILD_ID"))) throw new Error("Não há build de produção. Rode `npm run build` antes.");
  const bin = path.join(raiz, "node_modules", "next", "dist", "bin", "next");
  const proc = spawn(process.execPath, [bin, "start", "-p", String(PORTA)], { cwd: raiz, stdio: ["ignore", "pipe", "pipe"] });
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

async function abrir(page, rota) {
  const r = await page.goto(BASE + rota, { waitUntil: "networkidle0", timeout: 60_000 });
  if (!r || r.status() !== 200) throw new Error(`${rota} respondeu ${r?.status()}`);
  await esperarHidratar(page);
}

/** Espera o React assumir os formulários: digitar antes disso perde o texto (o React reinicia os campos). */
async function esperarHidratar(page) {
  await page.waitForFunction(() => [...document.querySelectorAll("form")].every((f) => Object.keys(f).some((k) => k.startsWith("__reactFiber"))), { timeout: 30_000 });
}

/** Troca o valor de um campo controlado pelo React: limpa e digita. */
async function digitar(page, seletor, texto) {
  await page.click(seletor, { count: 3 });
  await page.keyboard.press("Backspace");
  await page.type(seletor, texto);
}

/**
 * Clica num botão cuja action termina indo para `destino`. Se a navegação no cliente não acontecer em 15 s
 * (problema geral do roteador, ver avisos), registra o aviso e abre o destino direto. O efeito no banco
 * é conferido pelo passo, não pela tela.
 */
async function clicarEIr(page, seletor, destino) {
  await page.click(seletor);
  try {
    await esperar(async () => destino.test(new URL(page.url()).pathname), `ir para ${destino}`, 15_000);
  } catch {
    return false;
  }
  return true;
}

function aviso(texto) {
  avisos.push(texto);
  log(`  AVISO: ${texto}`);
}

/** Espera o texto aparecer na página (sem seletor de texto, que não aceita parênteses). */
async function esperarTexto(page, texto, ms = 15_000) {
  await page.waitForFunction((t) => document.body.innerText.includes(t), { timeout: ms }, texto);
}

/** Como esperarTexto, mas só avisa quando o texto não aparece (a tela não foi atualizada pelo roteador). */
async function conferirTexto(page, texto) {
  try {
    await esperarTexto(page, texto);
  } catch {
    aviso(`a tela não mostrou "${texto}" em 15 s (o banco já confirmou o resultado)`);
  }
}

async function passo(nome, fn) {
  const antes = erros.length;
  log(`▶ ${nome}`);
  await fn();
  if (erros.length > antes) throw new Error(`${nome}: ${erros.slice(antes).join(" | ")}`);
  passos.push(nome);
  log(`✔ ${nome}`);
}

async function main() {
  const executablePath = findBrowser();
  if (!executablePath) throw new Error("Nenhum navegador Chrome/Edge/Chromium encontrado. Defina CHROME_PATH.");
  const servidor = await subirServidor();
  const browser = await puppeteer.launch({ executablePath, headless: true, args: ["--no-first-run", "--no-default-browser-check", "--disable-gpu"] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    page.on("pageerror", (e) => erros.push(`pageerror em ${page.url()}: ${e.message}`));
    page.on("console", (m) => m.type() === "error" && erros.push(`console em ${page.url()}: ${m.text()}`));
    page.on("dialog", (d) => d.accept());

    await passo("Entrar como FINANCEIRO", async () => {
      await abrir(page, "/login");
      await page.$eval("input[name=email]", (el) => (el.value = "financeiro@aurora.example"));
      await page.$eval("input[name=password]", (el) => (el.value = "financeiro123"));
      await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0", timeout: 60_000 }), page.click("button[type=submit]")]);
      if (new URL(page.url()).pathname.startsWith("/login")) throw new Error("Login falhou.");
    });

    const banco = await prisma.bankAccount.findFirstOrThrow({ where: { account: { code: "1.1.01" } } });
    const aplicacao = await prisma.bankAccount.findFirstOrThrow({ where: { account: { code: "1.1.02" } } });
    const tarifas = await prisma.account.findUniqueOrThrow({ where: { code: "6.1.02" } });

    await passo("Regra bancária: criar no editor e conciliar pela sugestão", async () => {
      const linha = await prisma.statementLine.create({ data: { bankAccountId: banco.id, date: hoje(), payee: `Cobrança ${marca}`, description: "Serviço avulso", amount: -1_234, importBatch: "roteiro" } });
      await abrir(page, "/contabilidade/bancos/regras/nova");
      await digitar(page, 'input[placeholder="Ex.: Tarifas do banco"]', `Regra ${marca}`);
      await digitar(page, 'input[aria-label="Valor"]', marca);
      await page.select('select[aria-label="Conta"]', tarifas.id);
      const foi = await clicarEIr(page, "::-p-text(Salvar regra)", /^\/contabilidade\/bancos\/regras$/);
      const regra = await esperar(() => prisma.bankRule.findFirst({ where: { name: `Regra ${marca}` } }), "regra gravada");
      if (!foi) aviso("salvar a regra gravou, mas o navegador não foi para a lista de regras");
      log(`  regra ${regra.id} criada`);

      await abrir(page, `/contabilidade/bancos/${banco.id}/conciliar?q=${marca}`);
      await page.waitForSelector(`::-p-text(Regra: Regra ${marca})`, { timeout: 10_000 });
      await page.click(`form:has(input[name=ruleId][value="${regra.id}"]) button[type=submit]`);
      const feita = await esperar(async () => {
        const l = await prisma.statementLine.findUnique({ where: { id: linha.id }, include: { journal: { include: { lines: true } } } });
        return l?.status === "RECONCILED" ? l : null;
      }, "linha conciliada pela regra");
      const despesa = feita.journal.lines.find((l) => l.accountId === tarifas.id);
      if (despesa?.debit !== 1_234) throw new Error("O lançamento da regra não debitou 12,34 em Tarifas bancárias.");
      try {
        await page.waitForSelector(`::-p-text(Regra: Regra ${marca})`, { hidden: true, timeout: 15_000 });
      } catch {
        aviso("a linha conciliada pela regra continuou na tela de conciliação");
      }
    });

    await passo("Transferência entre contas", async () => {
      await abrir(page, "/contabilidade/bancos/transferir");
      await page.select("select[name=fromBankId]", banco.id);
      await page.select("select[name=toBankId]", aplicacao.id);
      await digitar(page, "input[name=amount]", "321,00");
      await digitar(page, "input[name=reference]", `TED ${marca}`);
      const foi = await clicarEIr(page, "form button[type=submit]", new RegExp(`^/contabilidade/bancos/${banco.id}/transacoes$`));
      if (!foi) aviso("a transferência gravou, mas o navegador não foi para as transações da conta");
      const j = await esperar(() => prisma.journal.findFirst({ where: { sourceType: "TRANSFER", narration: { contains: `TED ${marca}` } }, include: { lines: true } }), "transferência gravada");
      if (j.lines.find((l) => l.accountId === aplicacao.accountId)?.debit !== 32_100) throw new Error("A conta de destino não recebeu 321,00.");
    });

    await passo("Caixa de documentos: enviar arquivo e criar conta a pagar", async () => {
      const arquivo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "roteiro08-")), `boleto-${marca}.pdf`);
      fs.writeFileSync(arquivo, "%PDF-1.4\n% boleto do roteiro da spec 08\n");
      await abrir(page, "/contabilidade/documentos");
      const input = await page.$("input[type=file][name=arquivos]");
      await input.uploadFile(arquivo);
      await page.click("::-p-text(Enviar arquivo)");
      const anexo = await esperar(() => prisma.attachment.findFirst({ where: { fileName: `boleto-${marca}.pdf`, status: "INBOX" } }), "arquivo na caixa de entrada");
      await conferirTexto(page, "1 arquivo(s) enviado(s)");
      await abrir(page, "/contabilidade/documentos");
      const linhaTabela = `tr:has(a[href="/api/anexos/${anexo.id}"])`;
      await page.click(`${linhaTabela} ::-p-text(Conta a pagar)`);
      await page.waitForSelector('[role="dialog"] select[name=contactId]', { timeout: 10_000 });
      const foi = await clicarEIr(page, '[role="dialog"] ::-p-text(Criar e abrir)', /^\/compras\/contas\/[^/]+$/);
      const depois = await esperar(async () => {
        const a = await prisma.attachment.findUnique({ where: { id: anexo.id } });
        return a?.status === "ATTACHED" ? a : null;
      }, "arquivo anexado à conta");
      const conta = await prisma.document.findUnique({ where: { id: depois.ownerId ?? "" } });
      if (depois.ownerType !== "Document" || conta?.type !== "BILL" || conta.status !== "DRAFT") throw new Error("O arquivo não foi para uma conta a pagar em rascunho.");
      if (!foi) {
        aviso("a conta a pagar foi criada, mas o navegador não abriu o editor");
        await abrir(page, `/compras/contas/${conta.id}`);
      }
      // O editor da conta mostra o arquivo anexado.
      await page.waitForSelector(`::-p-text(boleto-${marca}.pdf)`, { timeout: 10_000 });
    });

    await passo("Localizar e reclassificar uma linha", async () => {
      const [de, para, lucros] = await Promise.all([
        prisma.account.findUniqueOrThrow({ where: { code: "6.1.99" } }),
        prisma.account.findUniqueOrThrow({ where: { code: "6.1.10" } }),
        prisma.account.findFirstOrThrow({ where: { systemKey: "RETAINED" } }),
      ]);
      const j = await prisma.journal.create({
        data: {
          date: hoje(),
          narration: `Ajuste ${marca}`,
          sourceType: "MANUAL",
          status: "POSTED",
          lines: { create: [{ accountId: de.id, debit: 555, credit: 0, description: `Ajuste ${marca}` }, { accountId: lucros.id, debit: 0, credit: 555, description: `Ajuste ${marca}` }] },
        },
        include: { lines: true },
      });
      const alvo = j.lines.find((l) => l.accountId === de.id);
      await abrir(page, `/contabilidade/reclassificar?conta=${de.id}&origem=manual`);
      await page.click(`input[name=ids][value="${alvo.id}"]`);
      await page.select("#reclassificar select[name=accountId]", para.id);
      await page.click("::-p-text(Reclassificar selecionadas)");
      await esperar(() => prisma.auditLog.findFirst({ where: { action: "RECLASSIFY", entityId: alvo.id } }), "auditoria Reclassificado");
      await conferirTexto(page, "1 linha(s) reclassificada(s).");
      const velho = await prisma.journal.findUniqueOrThrow({ where: { id: j.id } });
      if (velho.status !== "VOIDED") throw new Error("O lançamento antigo não foi anulado.");
      const novo = await prisma.journalLine.findFirst({ where: { accountId: para.id, description: `Ajuste ${marca}`, journal: { status: "POSTED" } } });
      if (!novo) throw new Error("O lançamento novo não está na conta de destino.");
    });

    await passo("Painel de auditoria e relatório de histórico", async () => {
      await abrir(page, "/contabilidade/auditoria");
      await page.waitForSelector("::-p-text(Ações por dia)", { timeout: 10_000 });
      await page.waitForSelector("::-p-text(Reclassificado)", { timeout: 10_000 });
      await abrir(page, "/contabilidade/historico?acao=RECLASSIFY");
      await page.waitForSelector(`::-p-text(Ajuste ${marca})`, { timeout: 10_000 });
      await page.click("::-p-text(Antes e depois)");
      await page.waitForSelector("::-p-text(accountId)", { timeout: 10_000 });
      const csv = await page.evaluate(async (u) => {
        const r = await fetch(u);
        return { status: r.status, texto: await r.text() };
      }, "/api/exportar/historico?acao=RECLASSIFY");
      if (csv.status !== 200 || !csv.texto.includes(`Ajuste ${marca}`)) throw new Error("O CSV do histórico não trouxe a reclassificação.");
    });
  } finally {
    await browser.close();
    servidor?.kill();
    await prisma.$disconnect();
  }
}

main()
  .then(() => {
    console.log(`\n${passos.length} passos, 0 erros de página ou de console, ${avisos.length} aviso(s).`);
    for (const a of avisos) console.log(`  aviso: ${a}`);
  })
  .catch((e) => {
    console.error(`\nFALHA: ${e.message}`);
    if (erros.length) console.error(erros.join("\n"));
    console.log(`${passos.length} passos concluídos antes da falha.`);
    process.exitCode = 1;
  });
