import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ATALHOS, MENU_CRIAR, atalhoDoEvento, atalhosDoMenu, menuDoPapel, type EventoTecla } from "@/lib/atalhos";

// Rotas de tela que existem em src/app (grupos "(x)" somem do caminho; "[id]" casa qualquer trecho).
function rotasDoApp(): RegExp[] {
  const raiz = path.join(__dirname, "..", "src", "app");
  const rotas: RegExp[] = [];
  const andar = (dir: string, partes: string[]) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) andar(path.join(dir, e.name), /^\(.*\)$/.test(e.name) ? partes : [...partes, e.name]);
      else if (e.name === "page.tsx") rotas.push(new RegExp(`^/${partes.map((p) => (/^\[.*\]$/.test(p) ? "[^/]+" : p)).join("/")}$`));
    }
  };
  andar(raiz, []);
  return rotas;
}
const ROTAS = rotasDoApp();
const rotaExiste = (href: string) => {
  const p = href.split(/[?#]/)[0].replace(/\/$/, "") || "/";
  return ROTAS.some((r) => r.test(p === "/" ? "/" : p));
};
const itens = MENU_CRIAR.filter((i): i is { label: string; href: string } => "href" in i);

describe("N03/N04: menu + criar novo", () => {
  it("tem pagamento avulso, recebimento avulso, transferência e enviar documento", () => {
    expect(itens.map((i) => i.label)).toEqual(expect.arrayContaining(["Pagamento avulso", "Recebimento avulso", "Transferência", "Enviar documento"]));
  });

  it("pagamento e recebimento avulso abrem a mesma tela com o tipo já escolhido", () => {
    const pag = itens.find((i) => i.label === "Pagamento avulso");
    const rec = itens.find((i) => i.label === "Recebimento avulso");
    expect(pag?.href).toBe("/contabilidade/bancos/avulso?tipo=pagamento");
    expect(rec?.href).toBe("/contabilidade/bancos/avulso?tipo=recebimento");
  });

  it("transferência vai para a tela própria da spec 08", () => {
    expect(itens.find((i) => i.label === "Transferência")?.href).toBe("/contabilidade/bancos/transferir");
  });

  it("todo item aponta para uma tela que existe", () => {
    expect(itens.filter((i) => !rotaExiste(i.href)).map((i) => i.href)).toEqual([]);
  });

  it("sem rótulo nem destino repetido", () => {
    expect(new Set(itens.map((i) => i.label)).size).toBe(itens.length);
    expect(new Set(itens.map((i) => i.href)).size).toBe(itens.length);
  });
});

const tecla = (p: Partial<EventoTecla>): EventoTecla => ({ key: "", code: "", altKey: false, shiftKey: false, ctrlKey: false, metaKey: false, editavel: false, ...p });
const altShift = (letra: string, p: Partial<EventoTecla> = {}) => tecla({ key: letra, code: `Key${letra}`, altKey: true, shiftKey: true, ...p });

describe("N05: mapa de atalhos de teclado", () => {
  it("Alt+Shift + letra para fatura, conta a pagar, orçamento, contato, lançamento e despesa", () => {
    expect(ATALHOS.map((a) => [a.tecla, a.href])).toEqual([
      ["F", "/vendas/faturas/nova"],
      ["C", "/compras/contas/nova"],
      ["O", "/vendas/orcamentos/novo"],
      ["K", "/contatos/novo"],
      ["L", "/contabilidade/lancamentos/novo"],
      ["D", "/compras/despesas/nova"],
    ]);
  });

  it("sem tecla nem destino repetido", () => {
    expect(new Set(ATALHOS.map((a) => a.tecla)).size).toBe(ATALHOS.length);
    expect(new Set(ATALHOS.map((a) => a.href)).size).toBe(ATALHOS.length);
  });

  it("todo atalho aponta para uma tela que existe e que também está no menu +", () => {
    expect(ATALHOS.filter((a) => !rotaExiste(a.href)).map((a) => a.href)).toEqual([]);
    const doMenu = new Set(itens.map((i) => i.href));
    expect(ATALHOS.filter((a) => !doMenu.has(a.href)).map((a) => a.href)).toEqual([]);
  });

  it("não usa letras que o Chrome no Windows já prende com Alt+Shift (I, T)", () => {
    expect(ATALHOS.filter((a) => ["I", "T"].includes(a.tecla))).toEqual([]);
  });

  it("todo atalho tem rótulo para a lista de ajuda", () => {
    expect(ATALHOS.every((a) => a.rotulo.trim().length > 0)).toBe(true);
  });
});

describe("N05: leitura da tecla", () => {
  it("Alt+Shift+F abre a fatura nova", () => {
    expect(atalhoDoEvento(altShift("F"))).toEqual({ tipo: "ir", href: "/vendas/faturas/nova" });
  });

  it("vale pela posição da tecla, não pelo caractere (Option+Shift no Mac, caixa)", () => {
    expect(atalhoDoEvento(altShift("D", { key: "Î" }))).toEqual({ tipo: "ir", href: "/compras/despesas/nova" });
    expect(atalhoDoEvento(altShift("K", { key: "k" }))).toEqual({ tipo: "ir", href: "/contatos/novo" });
  });

  it("Alt sozinho fica de fora (Alt+F e Alt+D são do Chrome)", () => {
    expect(atalhoDoEvento(tecla({ key: "f", code: "KeyF", altKey: true }))).toBeNull();
    expect(atalhoDoEvento(tecla({ key: "d", code: "KeyD", altKey: true }))).toBeNull();
  });

  it("com Ctrl ou Meta junto não dispara (AltGr no Windows é Ctrl+Alt)", () => {
    expect(atalhoDoEvento(altShift("F", { ctrlKey: true }))).toBeNull();
    expect(atalhoDoEvento(altShift("F", { metaKey: true }))).toBeNull();
  });

  it("letra fora do mapa não faz nada", () => {
    expect(atalhoDoEvento(altShift("Z"))).toBeNull();
  });

  it("/ foca a busca e ? abre a lista", () => {
    expect(atalhoDoEvento(tecla({ key: "/", code: "Slash" }))).toEqual({ tipo: "busca" });
    expect(atalhoDoEvento(tecla({ key: "?", code: "Slash", shiftKey: true }))).toEqual({ tipo: "ajuda" });
  });

  it("/ e ? com Ctrl, Alt ou Meta não são atalho", () => {
    expect(atalhoDoEvento(tecla({ key: "/", ctrlKey: true }))).toBeNull();
    expect(atalhoDoEvento(tecla({ key: "?", shiftKey: true, altKey: true }))).toBeNull();
    expect(atalhoDoEvento(tecla({ key: "/", metaKey: true }))).toBeNull();
  });

  it("dentro de campo de texto nada dispara", () => {
    expect(atalhoDoEvento(altShift("F", { editavel: true }))).toBeNull();
    expect(atalhoDoEvento(tecla({ key: "/", editavel: true }))).toBeNull();
    expect(atalhoDoEvento(tecla({ key: "?", shiftKey: true, editavel: true }))).toBeNull();
  });

  it("tecla segurada (repetição) não dispara de novo", () => {
    expect(atalhoDoEvento(altShift("F", { repeat: true }))).toBeNull();
  });

  it("só os atalhos passados valem (quem não lança despesa fica sem Alt+Shift+D)", () => {
    const semDespesa = ATALHOS.filter((a) => a.tecla !== "D");
    expect(atalhoDoEvento(altShift("D"), semDespesa)).toBeNull();
    expect(atalhoDoEvento(altShift("F"), semDespesa)).toEqual({ tipo: "ir", href: "/vendas/faturas/nova" });
  });
});

describe("N05: atalhos seguem o menu + de quem está logado", () => {
  it("menu completo traz todos os atalhos", () => {
    expect(atalhosDoMenu(MENU_CRIAR)).toEqual(ATALHOS);
  });

  it("menu sem despesa tira Alt+Shift+D", () => {
    const menu = MENU_CRIAR.filter((i) => !("href" in i) || i.href !== "/compras/despesas/nova");
    expect(atalhosDoMenu(menu).map((a) => a.tecla)).toEqual(["F", "C", "O", "K", "L"]);
  });
});

describe("Revisão F2: menu + e atalhos pelo papel", () => {
  const links = (m: typeof MENU_CRIAR) => m.flatMap((i) => ("href" in i ? [i.href] : []));

  it("quem só lê não tem item de criar nem atalho Alt+Shift", () => {
    const m = menuDoPapel(MENU_CRIAR, { escrita: false, despesa: false });
    expect(links(m)).toEqual([]);
    expect(atalhosDoMenu(m)).toEqual([]);
  });

  it("quem grava e não lança despesa fica sem a despesa", () => {
    const m = menuDoPapel(MENU_CRIAR, { escrita: true, despesa: false });
    expect(links(m)).toEqual(links(MENU_CRIAR).filter((h) => h !== "/compras/despesas/nova"));
    expect(atalhosDoMenu(m).map((a) => a.tecla)).toEqual(["F", "C", "O", "K", "L"]);
  });

  it("quem grava e lança despesa tem o menu inteiro", () => {
    expect(menuDoPapel(MENU_CRIAR, { escrita: true, despesa: true })).toEqual(MENU_CRIAR);
  });
});
