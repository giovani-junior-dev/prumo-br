import { describe, expect, it } from "vitest";
import { conferirArquivo, configEstresse, configNavegacao, configSmoke, prepararCasoNavegacao, telaTrocou } from "../scripts/smoke-config.mjs";

describe("smoke: porta e endereço", () => {
  it("sem nada, usa a porta 3000 e sobe o servidor se ela estiver livre", () => {
    expect(configSmoke({})).toEqual({ porta: 3000, base: "http://localhost:3000", usarServidorExterno: false });
  });
  it("PORT muda a porta do next start e do endereço", () => {
    expect(configSmoke({ PORT: "3101" })).toEqual({ porta: 3101, base: "http://localhost:3101", usarServidorExterno: false });
  });
  it("BASE_URL aponta para um servidor já rodando e não sobe outro", () => {
    expect(configSmoke({ PORT: "3101", BASE_URL: "http://127.0.0.1:4000/" })).toEqual({ porta: 3101, base: "http://127.0.0.1:4000", usarServidorExterno: true });
  });
  it("SMOKE_URL continua valendo como sinônimo de BASE_URL", () => {
    expect(configSmoke({ SMOKE_URL: "http://localhost:3005" }).base).toBe("http://localhost:3005");
  });
  it("PORT inválida é recusada", () => {
    expect(() => configSmoke({ PORT: "abc" })).toThrow(/PORT/);
  });
});

describe("smoke: modo estresse (SMOKE_ESTRESSE)", () => {
  it("desligado por padrão", () => {
    expect(configEstresse({}, 8)).toBeNull();
  });
  it("ligado, abre cada rota 3 vezes com um processo de carga por núcleo, só como ADMIN", () => {
    expect(configEstresse({ SMOKE_ESTRESSE: "1" }, 8)).toEqual({ repeticoes: 3, carga: 8, papeis: ["ADMIN"] });
  });
  it("repetições, carga e papéis vêm do ambiente", () => {
    expect(configEstresse({ SMOKE_ESTRESSE: "1", SMOKE_REPETICOES: "10", SMOKE_CARGA: "0", SMOKE_PAPEIS: "admin, leitura" }, 8)).toEqual({ repeticoes: 10, carga: 0, papeis: ["ADMIN", "LEITURA"] });
  });
  it("valores inválidos são recusados", () => {
    expect(() => configEstresse({ SMOKE_ESTRESSE: "1", SMOKE_REPETICOES: "0" }, 8)).toThrow(/SMOKE_REPETICOES/);
    expect(() => configEstresse({ SMOKE_ESTRESSE: "1", SMOKE_CARGA: "x" }, 8)).toThrow(/SMOKE_CARGA/);
    expect(() => configEstresse({ SMOKE_ESTRESSE: "1", SMOKE_PAPEIS: "DONO" }, 8)).toThrow(/SMOKE_PAPEIS/);
  });
});

describe("smoke: modo navegação (SMOKE_NAVEGACAO)", () => {
  it("desligado por padrão", () => {
    expect(configNavegacao({})).toBeNull();
  });
  it("ligado, roda cada caso 1 vez como FINANCEIRO, esperando até 10 s pela troca de tela", () => {
    expect(configNavegacao({ SMOKE_NAVEGACAO: "1" })).toEqual({ repeticoes: 1, espera: 10_000, papeis: ["FINANCEIRO"] });
  });
  it("repetições, espera e papéis vêm do ambiente", () => {
    expect(configNavegacao({ SMOKE_NAVEGACAO: "1", SMOKE_REPETICOES: "3", SMOKE_NAV_ESPERA: "5000", SMOKE_PAPEIS: "admin,financeiro" })).toEqual({ repeticoes: 3, espera: 5000, papeis: ["ADMIN", "FINANCEIRO"] });
  });
  it("LEITURA não entra: os casos enviam formulários", () => {
    expect(() => configNavegacao({ SMOKE_NAVEGACAO: "1", SMOKE_PAPEIS: "LEITURA" })).toThrow(/SMOKE_PAPEIS/);
  });
  it("valores inválidos são recusados", () => {
    expect(() => configNavegacao({ SMOKE_NAVEGACAO: "1", SMOKE_REPETICOES: "0" })).toThrow(/SMOKE_REPETICOES/);
    expect(() => configNavegacao({ SMOKE_NAVEGACAO: "1", SMOKE_NAV_ESPERA: "10" })).toThrow(/SMOKE_NAV_ESPERA/);
  });

  const formulario = {
    nome: "novo contato",
    de: "/contatos/novo",
    preencher: [{ seletor: "input[name=name]", valor: "Smoke {n}" }],
    clicar: "button[type=submit]",
    paraPrefixo: "/contatos/c",
    titulo: "Smoke {n}",
  };
  const link = { nome: "fatura nova → faturas", de: "/vendas/faturas/nova", clicar: "a", para: "/vendas/faturas", titulo: "Faturas" };

  it("troca {n} pelo sufixo nos valores e no título, sem mexer no caso original", () => {
    const caso = prepararCasoNavegacao(formulario, "AB12");
    expect(caso.preencher).toEqual([{ seletor: "input[name=name]", valor: "Smoke AB12" }]);
    expect(caso.titulo).toBe("Smoke AB12");
    expect(formulario.titulo).toBe("Smoke {n}");
    expect(prepararCasoNavegacao(link, "X").preencher).toEqual([]);
  });

  it("tela trocou só com o caminho certo e o título da página nova", () => {
    expect(telaTrocou(link, { pathname: "/vendas/faturas", titulo: "Faturas" })).toBe(true);
    // o defeito: a URL e a tela ficam na página de origem
    expect(telaTrocou(link, { pathname: "/vendas/faturas/nova", titulo: "Nova fatura" })).toBe(false);
    // URL trocada, mas o conteúdo ainda é o da página antiga
    expect(telaTrocou(link, { pathname: "/vendas/faturas", titulo: "Nova fatura" })).toBe(false);
    expect(telaTrocou(link, { pathname: "/vendas/faturas", titulo: null })).toBe(false);
  });

  it("com paraPrefixo, aceita o endereço do registro criado, mas não a própria origem", () => {
    const caso = prepararCasoNavegacao(formulario, "AB12");
    expect(telaTrocou(caso, { pathname: "/contatos/cmx123", titulo: "Smoke AB12" })).toBe(true);
    expect(telaTrocou(caso, { pathname: "/contatos/novo", titulo: "Novo contato" })).toBe(false);
    expect(telaTrocou({ ...caso, paraPrefixo: "/contatos/" }, { pathname: "/contatos/novo", titulo: "Smoke AB12" })).toBe(false);
  });
});

// Spec 05: rota pública aberta também sem login (página do documento em /p/<token>).
import { rotasDoPapel } from "../scripts/smoke-config.mjs";

describe("smoke: rotas por papel e sem login", () => {
  const lista = [{ rota: "/" }, { rota: "/p/:id", semLogin: true }, { rota: "/so-admin", papeis: ["ADMIN"] }];
  it("cada papel abre as rotas dele; as públicas também", () => {
    expect(rotasDoPapel(lista, "ADMIN").map((r) => r.rota)).toEqual(["/", "/p/:id", "/so-admin"]);
    expect(rotasDoPapel(lista, "LEITURA").map((r) => r.rota)).toEqual(["/", "/p/:id"]);
  });
  it("sem login, só as marcadas com semLogin", () => {
    expect(rotasDoPapel(lista, "SEM_LOGIN").map((r) => r.rota)).toEqual(["/p/:id"]);
  });
});

// Rota que entrega arquivo (PDF): o Chrome abre o visualizador e a navegação não termina; o smoke
// busca com a sessão da página e confere a resposta.
describe("smoke: rotas de arquivo", () => {
  const rota = { rota: "/api/exportar/plano-de-contas/pdf", arquivo: "pdf" };
  it("PDF com 200, application/pdf e %PDF- no início passa", () => {
    expect(conferirArquivo(rota, { status: 200, tipo: "application/pdf", inicio: "%PDF-" })).toEqual([]);
  });
  it("status, tipo e início errados viram erros", () => {
    expect(conferirArquivo(rota, { status: 500, tipo: "text/plain", inicio: "Inter" })).toEqual(["status 500", "tipo text/plain, esperava application/pdf", 'início "Inter", esperava "%PDF-"']);
  });
  it("tipo de arquivo desconhecido é recusado", () => {
    expect(() => conferirArquivo({ rota: "/x", arquivo: "zip" }, { status: 200, tipo: "", inicio: "" })).toThrow(/zip/);
  });
});
