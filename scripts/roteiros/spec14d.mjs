// Roteiro no navegador da spec 14, frente D (interface): o que só aparece com o React no cliente
// e no build de produção. Cada passo é independente: uma falha não para os outros, e o resumo
// lista o resultado de cada item (R24 a R37). Falha (código 1) se algum passo falhar ou se houver
// erro de página ou de console fora do que o passo espera.
//
// Uso: npm run build && PORT=3034 node scripts/roteiros/spec14d.mjs
//      BASE_URL=http://localhost:3034 node scripts/roteiros/spec14d.mjs   (servidor já rodando)
// Grava dados no banco do .env (registros com a marca do roteiro; o seed apaga e recria).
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
const marca = `D${Date.now().toString(36).toUpperCase()}`;
const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "roteiro14d-"));
const resultados = [];
let erros = [];
/** O que o passo espera de erro no console (ex.: requisição abortada de propósito). */
let ignorar = null;
/** Diálogos (window.confirm) vistos no passo e a resposta dada. */
let dialogos = [];
let aceitarDialogo = true;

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
  dialogos = [];
  aceitarDialogo = true;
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
    page.on("dialog", (d) => {
      dialogos.push(d.message());
      return aceitarDialogo ? d.accept() : d.dismiss();
    });

    log("Entrar como FINANCEIRO");
    await abrir(page, "/login");
    await page.$eval("input[name=email]", (el) => (el.value = "financeiro@aurora.example"));
    await page.$eval("input[name=password]", (el) => (el.value = "financeiro123"));
    await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0", timeout: 60_000 }), page.click("button[type=submit]")]);
    if (new URL(page.url()).pathname.startsWith("/login")) throw new Error("Login falhou.");

    const contas = await prisma.account.findMany({ where: { archived: false, type: { in: ["REVENUE", "EXPENSE"] } }, orderBy: { code: "asc" }, take: 2 });
    const orcamento = await prisma.budget.create({ data: { name: `Orçamento ${marca}`, year: 2031 } });
    limpar.push(() => prisma.budget.delete({ where: { id: orcamento.id } }));
    const celula = (conta, mes) => `input[aria-label="${conta.name} ${mes}"]`;

    await passo("R24", "grade do orçamento mostra o CSV importado e salvar não volta o valor velho", async () => {
      await abrir(page, `/relatorios/orcamentos/${orcamento.id}`);
      const [c] = contas;
      const csv = arquivo(`orcamento-${marca}.csv`, `conta;nome;jan;fev;mar;abr;mai;jun;jul;ago;set;out;nov;dez\n${c.code};${c.name};1.234,00;0;0;0;0;0;0;0;0;0;0;0\n`);
      const input = await page.$("form:has(input[type=file][name=arquivo]) input[type=file][name=arquivo]");
      await input.uploadFile(csv);
      await page.click("form:has(input[type=file][name=arquivo]) button[type=submit]");
      await esperarTexto(page, "1 conta importada.");
      await esperar(async () => (await valor(page, celula(c, "jan"))) === "1.234,00", `a célula ${c.code}/jan mostrar 1.234,00 (mostra "${await valor(page, celula(c, "jan"))}")`, 10_000);
      await page.click("::-p-text(Salvar orçamento)");
      await esperarTexto(page, "Orçamento salvo.");
      const l = await prisma.budgetLine.findUnique({ where: { budgetId_accountId_month: { budgetId: orcamento.id, accountId: c.id, month: 1 } } });
      if (l?.amount !== 123_400) throw new Error(`depois de salvar, o banco tem ${l?.amount ?? "nada"} em ${c.code}/jan (esperado 123400)`);
    });

    await passo("R25", "Enter numa célula grava o valor digitado", async () => {
      await abrir(page, `/relatorios/orcamentos/${orcamento.id}`);
      const c = contas[1];
      await page.click(celula(c, "fev"));
      await page.type(celula(c, "fev"), "777");
      await page.keyboard.press("Enter");
      await esperarTexto(page, "Orçamento salvo.");
      const l = await esperar(() => prisma.budgetLine.findUnique({ where: { budgetId_accountId_month: { budgetId: orcamento.id, accountId: c.id, month: 2 } } }), "linha gravada", 5_000).catch(() => null);
      if (l?.amount !== 77_700) throw new Error(`o banco tem ${l?.amount ?? "nada"} em ${c.code}/fev (esperado 77700)`);
    });

    await passo("R29", "botão de ação mostra a mensagem de sucesso", async () => {
      const lote = await prisma.batchPayment.findFirstOrThrow({ where: { status: "SENT" }, include: { payments: { include: { document: true } } } });
      for (const p of lote.payments) await prisma.contact.update({ where: { id: p.document.contactId }, data: { email: `fornecedor-${marca.toLowerCase()}@exemplo.com.br`, receivesEmail: true } });
      if (!(await prisma.batchReturnItem.count({ where: { batchId: lote.id, status: "CONFIRMED" } }))) {
        const ret = await prisma.batchReturn.create({ data: { batchId: lote.id, fileName: `retorno-${marca}.ret`, hash: marca, userName: "Roteiro", confirmed: lote.payments.length } });
        for (const p of lote.payments) {
          await prisma.batchReturnItem.create({ data: { returnId: ret.id, batchId: lote.id, documentId: p.documentId, paymentId: p.id, seuNumero: p.document.number, amount: p.amount, status: "CONFIRMED" } });
        }
      }
      await abrir(page, `/compras/pagamentos-em-lote/${lote.id}`);
      await page.click("::-p-text(Enviar comprovantes)");
      await esperarTexto(page, "comprovante(s) na caixa de saída.");
    });

    const loteAberto = await prisma.batchPayment.create({ data: { number: `LOTE-${marca}`, date: hoje(), bankAccountId: (await prisma.bankAccount.findFirstOrThrow()).id, status: "OPEN" } });
    limpar.push(() => prisma.batchPayment.delete({ where: { id: loteAberto.id } }));

    await passo("R28", "lote em aberto não oferece Enviar comprovantes", async () => {
      await abrir(page, `/compras/pagamentos-em-lote/${loteAberto.id}`);
      if ((await texto(page)).includes("Enviar comprovantes")) throw new Error('o lote em aberto mostra "Enviar comprovantes"');
    });

    await passo("R30", '"Marcar como enviado" pede confirmação', async () => {
      await abrir(page, `/compras/pagamentos-em-lote/${loteAberto.id}`);
      aceitarDialogo = false;
      await page.click("::-p-text(Marcar como enviado)");
      await pausa(2_000);
      if (!dialogos.length) throw new Error("nenhuma confirmação apareceu");
      const l = await prisma.batchPayment.findUniqueOrThrow({ where: { id: loteAberto.id } });
      if (l.status !== "OPEN") throw new Error(`cancelar a confirmação deixou o lote ${l.status}`);
    });

    const categorias = (await prisma.itemCategory.findMany({ include: { items: { where: { tracked: true, active: true }, orderBy: { code: "asc" } } }, orderBy: { name: "asc" } })).filter((c) => c.items.length);

    await passo("R26", "ajuste de estoque: trocar de categoria reinicia a grade", async () => {
      if (categorias.length < 2) throw new Error("o seed não tem duas categorias com itens de estoque");
      const [a, b] = categorias;
      await abrir(page, `/vendas/produtos/ajustes/novo?categoria=${a.id}`);
      await page.click(`a[href="/vendas/produtos/ajustes/novo?categoria=${b.id}"]`);
      const item = b.items[0];
      await esperar(() => page.$(`input[aria-label="Custo unitário de ${item.code}"]`), `a grade mostrar ${item.code}`);
      const custo = await valor(page, `input[aria-label="Custo unitário de ${item.code}"]`);
      if (!custo) throw new Error(`o custo de ${item.code} ficou vazio depois de trocar de categoria`);
      if ((await texto(page)).includes("Corrija as quantidades")) throw new Error("a grade marca linhas inválidas depois de trocar de categoria");
    });

    await passo("R30", '"Efetivar ajuste" pede confirmação', async () => {
      const [, b] = categorias;
      const item = b.items[0];
      const antes = await prisma.stockAdjustment.count();
      await abrir(page, `/vendas/produtos/ajustes/novo?categoria=${b.id}`);
      await page.type(`input[aria-label="Quantidade contada de ${item.code}"]`, String(item.quantityOnHand + 1).replace(".", ","));
      aceitarDialogo = false;
      await page.click("::-p-text(Efetivar ajuste)");
      await pausa(3_000);
      if (!dialogos.length) throw new Error("nenhuma confirmação apareceu");
      if ((await prisma.stockAdjustment.count()) !== antes) throw new Error("cancelar a confirmação gravou o ajuste");
    });

    await passo("R31", "seleção de contatos é limpa ao trocar de página", async () => {
      await abrir(page, "/contatos");
      await page.click("tbody input[type=checkbox]");
      await esperarTexto(page, "1 contatos selecionados");
      await page.click('a[aria-label="Próxima página"]');
      await esperar(async () => new URL(page.url()).searchParams.get("pagina") === "2", "ir para a página 2");
      await esperarTexto(page, "0 contatos selecionados", 8_000);
    });

    await passo("R31", "seleção de produtos é limpa ao trocar a ordem", async () => {
      await abrir(page, "/vendas/produtos");
      await page.click("tbody input[type=checkbox]");
      await esperarTexto(page, "1 itens selecionados");
      const antes = page.url();
      await page.click("thead a[href]");
      await esperar(async () => page.url() !== antes, "trocar a ordem");
      await esperarTexto(page, "0 itens selecionados", 8_000);
    });

    await passo("R32", "prévia da regra acompanha o banco e ignora linhas conciliadas", async () => {
      const [bancoA, bancoB] = await prisma.bankAccount.findMany({ include: { account: true }, orderBy: { account: { code: "asc" } }, where: { account: { archived: false } } });
      if (!bancoB) throw new Error("o seed não tem duas contas bancárias");
      const conciliada = await prisma.statementLine.create({ data: { bankAccountId: bancoA.id, date: hoje(), payee: `Conciliada ${marca}`, amount: -100, status: "RECONCILED", importBatch: "roteiro" } });
      const outra = await prisma.statementLine.create({ data: { bankAccountId: bancoB.id, date: hoje(), payee: `Banco B ${marca}`, amount: -200, importBatch: "roteiro" } });
      limpar.push(() => prisma.statementLine.deleteMany({ where: { id: { in: [conciliada.id, outra.id] } } }));
      await abrir(page, "/contabilidade/bancos/regras/nova");
      if ((await texto(page)).includes(`Conciliada ${marca}`)) throw new Error("a prévia mostra linha já conciliada");
      const select = await page.$(`select:has(option[value="${bancoB.id}"])`);
      await select.select(bancoB.id);
      await esperarTexto(page, `Banco B ${marca}`, 5_000);
    });

    await passo("R33", "prévia do importador mostra o erro em português no build de produção", async () => {
      await abrir(page, "/contatos/importar");
      const input = await page.$('input[type=file][accept=".csv,text/csv"]');
      await input.uploadFile(arquivo("vazio.csv", ""));
      ignorar = /./; // o Next de produção registra o erro do servidor no console antes da correção
      await page.click("::-p-text(Ver prévia)");
      await esperarTexto(page, "Escolha um arquivo CSV.", 10_000);
      erros = [];
    });

    await passo("R35", "anexos: erro de rede libera o botão e mostra o erro", async () => {
      const conta = await prisma.document.findFirstOrThrow({ where: { type: "BILL", status: { not: "VOIDED" } } });
      await abrir(page, `/compras/contas/${conta.id}`);
      await page.setRequestInterception(true);
      const interceptar = (r) => (r.method() === "POST" && new URL(r.url()).pathname === "/api/anexos" ? r.abort("failed") : r.continue());
      page.on("request", interceptar);
      ignorar = /ERR_FAILED|Failed to fetch|Failed to load resource/;
      try {
        const input = await page.$('input[aria-label="Escolher arquivo para anexar"]');
        await input.uploadFile(arquivo(`anexo-${marca}.txt`, "anexo do roteiro"));
        await esperar(() => page.$eval("::-p-text(Anexar arquivo)", (b) => !b.closest("button").disabled), "o botão Anexar arquivo voltar a ficar ativo", 10_000);
        await esperarTexto(page, `anexo-${marca}.txt`, 5_000);
      } finally {
        page.off("request", interceptar);
        await page.setRequestInterception(false);
      }
    });

    await passo("R27", "fluxo de caixa: saída manual sem link para conta a pagar", async () => {
      const manual = await prisma.cashflowItem.create({ data: { date: hoje(), description: `Saída manual ${marca}`, amount: -900_000_000, recurring: true, frequency: "SEMANAL" } });
      limpar.push(() => prisma.cashflowItem.delete({ where: { id: manual.id } }));
      await abrir(page, "/relatorios/fluxo-de-caixa?dias=30");
      await esperarTexto(page, "Saldo fica negativo");
      const links = await page.$$(`a[href="/compras/contas/${manual.id}"]`);
      if (links.length) throw new Error(`${links.length} link(s) para /compras/contas/${manual.id}`);
    });

    await passo("R34", "caixa de documentos paginada", async () => {
      const criados = [];
      for (let i = 0; i < 30; i++) {
        criados.push((await prisma.attachment.create({ data: { ownerType: "Inbox", fileName: `caixa-${marca}-${i}.pdf`, mime: "application/pdf", size: 10, sha256: "0", path: "roteiro/inexistente", status: "INBOX", uploadedBy: "Roteiro" } })).id);
      }
      limpar.push(() => prisma.attachment.deleteMany({ where: { id: { in: criados } } }));
      await abrir(page, "/contabilidade/documentos");
      const linhas = await page.$$eval("tbody tr", (t) => t.length);
      if (linhas > 25) throw new Error(`a caixa mostra ${linhas} arquivos numa página`);
      await esperarTexto(page, "Mostrando 1–25 de", 5_000);
    });

    await passo("R36", "tarefas: o texto digitado não some quando outra tarefa é concluída", async () => {
      await abrir(page, "/");
      await page.type("input[name=title]", `Tarefa ${marca}`);
      await page.keyboard.press("Enter");
      await esperarTexto(page, `Tarefa ${marca}`);
      const t = await esperar(() => prisma.task.findFirst({ where: { title: `Tarefa ${marca}` } }), "tarefa gravada");
      limpar.push(() => prisma.task.delete({ where: { id: t.id } }));
      await esperar(async () => (await valor(page, "input[name=title]")) === "", "o campo limpar depois de criar", 5_000);
      await page.type("input[name=title]", "rascunho");
      await page.click(`form:has(input[name=id][value="${t.id}"]) button[aria-label="Concluir tarefa"]`);
      await esperar(async () => (await prisma.task.findUnique({ where: { id: t.id } }))?.done, "tarefa concluída");
      await pausa(2_000);
      const v = await valor(page, "input[name=title]");
      if (v !== "rascunho") throw new Error(`o campo de tarefa nova ficou "${v}" (esperado "rascunho")`);
    });

    await passo("R33", "importador recusa arquivo maior que 5 MB com a mensagem (revisão F1)", async () => {
      await abrir(page, "/contatos/importar");
      const input = await page.$('input[type=file][accept=".csv,text/csv"]');
      await input.uploadFile(arquivo("grande.csv", `nome;email\n${"Contato grande;x@exemplo.com\n".repeat(190_000)}`));
      ignorar = /./; // antes da correção o Next recusa o corpo (413) e registra o erro no console
      await page.click("::-p-text(Ver prévia)");
      await esperarTexto(page, "Arquivo maior que 5 MB.", 15_000);
      erros = [];
    });

    await passo("F2", "relatório com id que não existe mostra não encontrado, sem erro (revisão F2)", async () => {
      ignorar = /404|Failed to load resource/;
      for (const rota of ["/relatorios/razao?conta=naoexiste", "/relatorios/projeto-detalhes?projeto=naoexiste"]) {
        await page.goto(BASE + rota, { waitUntil: "networkidle0", timeout: 60_000 });
        const t = await texto(page);
        if (t.includes("Algo deu errado")) throw new Error(`${rota} mostrou "Algo deu errado"`);
        if (!t.includes("não encontrada")) throw new Error(`${rota} não mostrou a página de não encontrado`);
      }
    });

    await passo("F3", "paginação além da última página vai para a última (revisão F3)", async () => {
      await abrir(page, "/contabilidade/documentos?pagina=99");
      const faixa = (await texto(page)).match(/Mostrando (\d+)–(\d+) de (\d+)/);
      if (!faixa || Number(faixa[1]) > Math.max(Number(faixa[2]), 1)) throw new Error(`paginação incoerente: ${faixa?.[0] ?? "sem faixa"}`);
      if (new URL(page.url()).searchParams.get("pagina") === "99") throw new Error("ficou na página 99");
    });

    await passo("F1", "caixa de documentos recusa envio de 7 MB com a mensagem (revisão, limite de 5 MB)", async () => {
      const antes = await prisma.attachment.count();
      await abrir(page, "/contabilidade/documentos");
      const input = await page.$("input[type=file][name=arquivos]");
      await input.uploadFile(arquivo(`grande-${marca}.pdf`, Buffer.alloc(7 * 1024 * 1024, 37)));
      ignorar = /./; // antes da correção o Next recusa o corpo (413) e registra o erro no console
      const botao = await page.$("form:has(input[name=arquivos]) button[type=submit]");
      if (!(await botao.evaluate((b) => b.disabled))) await botao.click();
      await esperarTexto(page, "Arquivos somam mais de 5 MB.", 15_000);
      erros = [];
      if ((await prisma.attachment.count()) !== antes) throw new Error("o arquivo de 7 MB foi gravado");
    });

    /** Escolhe um arquivo de 7 MB no campo e envia: a tela tem de mostrar o limite da action, sem "Algo deu errado". */
    async function enviarGrande(rota, campo, mensagem, abrirDialogo) {
      await abrir(page, rota);
      if (abrirDialogo) {
        await page.click(abrirDialogo);
        await page.waitForSelector('[role="dialog"]', { timeout: 10_000 });
      }
      const input = await page.$(campo);
      await input.uploadFile(arquivo(`grande-${marca}.txt`, Buffer.alloc(7 * 1024 * 1024, 48)));
      ignorar = /./; // antes da correção o Next recusa o corpo (413) e registra o erro no console
      await input.evaluate((el) => el.form.querySelector("button[type=submit]").click());
      await esperarTexto(page, mensagem, 15_000);
      if ((await texto(page)).includes("Algo deu errado")) throw new Error('a tela mostrou "Algo deu errado"');
      erros = [];
    }

    await passo("F4", "orçamento: CSV de 7 MB recusado na tela (revisão F4)", () =>
      enviarGrande(`/relatorios/orcamentos/${orcamento.id}`, "input[type=file][name=arquivo]", "Arquivo maior que 5 MB."),
    );

    await passo("F4", "extrato bancário: arquivo de 7 MB recusado na tela (revisão F4)", async () => {
      const b = await prisma.bankAccount.findFirstOrThrow({ orderBy: { account: { code: "asc" } } });
      await enviarGrande(`/contabilidade/bancos/${b.id}/importar`, "input[type=file][name=file]", "Arquivo muito grande (máx. 4 MB).");
    });

    await passo("F4", "retorno de cobrança: arquivo de 7 MB recusado na tela (revisão F4)", () =>
      enviarGrande("/vendas/boletos/importar", "input[type=file][name=arquivo]", "O arquivo passa de 5 MB: não parece um retorno de cobrança."),
    );

    await passo("F4", "retorno do lote de pagamentos: arquivo de 7 MB recusado na tela (revisão F4)", async () => {
      const lote = await prisma.batchPayment.findFirstOrThrow({ where: { status: "SENT" } });
      await enviarGrande(`/compras/pagamentos-em-lote/${lote.id}`, '[role="dialog"] input[type=file][name=arquivo]', "O arquivo de retorno passa de 5 MB.", "::-p-text(Importar retorno do banco)");
    });

    await passo("R37", "relatório com parâmetro repetido na URL não dá erro 500", async () => {
      for (const rota of ["/relatorios/balanco?data=2026-01-31&data=2026-02-28", "/relatorios/razao?inicio=2026-01-01&inicio=2026-02-01"]) {
        const r = await page.goto(BASE + rota, { waitUntil: "networkidle0", timeout: 60_000 });
        if (r?.status() !== 200) throw new Error(`${rota} respondeu ${r?.status()}`);
      }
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
