// Spec 02: testes puros da fundação comum (contexto, bloqueio, diff, modelos de e-mail, CSV, listas).
import { describe, expect, it } from "vitest";
import { comUsuario, usuarioAtual } from "@/lib/contexto";
import { parseDate } from "@/lib/contabil/datas";
import { diff } from "@/lib/contabil/diff";
import { checarBloqueio, PeriodoBloqueado } from "@/lib/contabil/bloqueio";
import { MODELOS_PADRAO, renderModelo } from "@/lib/email/modelos";
import { hrefLista, lerLista, orderByDe, TAMANHOS } from "@/lib/listas";
import { importar, lerCsv, lerDataBR, lerNumeroBR, modeloCsv } from "@/lib/importar/csv";
import { postDocument } from "@/lib/contabil/razao";

describe("contexto do usuário", () => {
  it("fora de uma ação, o usuário é o Sistema", () => {
    expect(usuarioAtual()).toEqual({ userId: null, userName: "Sistema", role: "SISTEMA" });
  });

  it("dentro de comUsuario, o usuário segue pelos awaits", async () => {
    const u = { id: "u1", name: "Ana", email: "ana@x", role: "FINANCEIRO" as const };
    const visto = await comUsuario(u, async () => {
      await new Promise((r) => setTimeout(r, 1));
      return usuarioAtual();
    });
    expect(visto).toEqual({ userId: "u1", userName: "Ana", role: "FINANCEIRO" });
    expect(usuarioAtual().userName).toBe("Sistema");
  });
});

const d = (s: string) => parseDate(s)!;

describe("diff (auditoria)", () => {
  it("devolve só os campos alterados", () => {
    const r = diff({ total: 1000, reference: "A", contactId: "c1" }, { total: 1500, reference: "A", contactId: "c1" });
    expect(r).toEqual({ total: { antes: 1000, depois: 1500 } });
  });

  it("ignora updatedAt e createdAt", () => {
    const r = diff({ total: 1, updatedAt: new Date(1), createdAt: new Date(1) }, { total: 1, updatedAt: new Date(2), createdAt: new Date(3) });
    expect(r).toEqual({});
  });

  it("compara datas pelo valor e devolve em ISO", () => {
    expect(diff({ dueDate: d("10/11/2026") }, { dueDate: d("10/11/2026") })).toEqual({});
    expect(diff({ dueDate: d("10/11/2026") }, { dueDate: d("12/11/2026") })).toEqual({
      dueDate: { antes: d("10/11/2026").toISOString(), depois: d("12/11/2026").toISOString() },
    });
  });

  it("trata centavos como inteiros e null como ausência", () => {
    expect(diff({ amountDue: 12_345 }, { amountDue: 12_345 })).toEqual({});
    expect(diff({ amountDue: 12_345 }, { amountDue: 0 })).toEqual({ amountDue: { antes: 12_345, depois: 0 } });
    expect(diff({ dueDate: null }, { dueDate: d("01/12/2026") })).toEqual({ dueDate: { antes: null, depois: d("01/12/2026").toISOString() } });
    expect(diff(null, { name: "Novo" })).toEqual({ name: { antes: null, depois: "Novo" } });
    expect(diff({ name: "Velho" }, null)).toEqual({ name: { antes: "Velho", depois: null } });
  });

  it("compara listas e objetos pelo conteúdo", () => {
    expect(diff({ lines: [{ a: 1 }] }, { lines: [{ a: 1 }] })).toEqual({});
    expect(Object.keys(diff({ lines: [{ a: 1 }] }, { lines: [{ a: 2 }] }))).toEqual(["lines"]);
  });
});

describe("checarBloqueio (datas de bloqueio)", () => {
  const datas = { lockDate: d("31/10/2026"), hardLockDate: d("30/09/2026") };

  it("sem datas, aceita", () => {
    expect(() => checarBloqueio(d("01/01/2020"), { lockDate: null, hardLockDate: null }, "FINANCEIRO")).not.toThrow();
    expect(() => checarBloqueio(d("01/01/2020"), {}, "SISTEMA")).not.toThrow();
  });

  it("data até hardLockDate recusa sempre, inclusive ADMIN", () => {
    for (const papel of ["ADMIN", "FINANCEIRO", "SISTEMA"] as const) {
      expect(() => checarBloqueio(d("30/09/2026"), datas, papel)).toThrow(new PeriodoBloqueado("Período bloqueado até 30/09/2026."));
      expect(() => checarBloqueio(d("15/08/2026"), datas, papel)).toThrow("Período bloqueado até 30/09/2026.");
    }
  });

  it("data até lockDate recusa FINANCEIRO e Sistema e aceita ADMIN", () => {
    expect(() => checarBloqueio(d("31/10/2026"), datas, "FINANCEIRO")).toThrow("Período bloqueado até 31/10/2026.");
    expect(() => checarBloqueio(d("10/10/2026"), datas, "SISTEMA")).toThrow("Período bloqueado até 31/10/2026.");
    expect(() => checarBloqueio(d("10/10/2026"), datas, "ADMIN")).not.toThrow();
  });

  it("depois das datas, aceita todos", () => {
    for (const papel of ["ADMIN", "FINANCEIRO", "SISTEMA"] as const) expect(() => checarBloqueio(d("01/11/2026"), datas, papel)).not.toThrow();
  });

  it("compara só o dia, sem depender da hora", () => {
    const fimDoDia = new Date(Date.UTC(2026, 9, 31, 23, 59));
    expect(() => checarBloqueio(fimDoDia, datas, "FINANCEIRO")).toThrow();
    expect(() => checarBloqueio(new Date(Date.UTC(2026, 10, 1, 0, 1)), datas, "FINANCEIRO")).not.toThrow();
  });
});

describe("renderModelo (modelos de e-mail)", () => {
  const tpl = { subject: "Fatura {numero} de {empresa}", body: "Olá, {contato}.\nSegue a fatura {numero} de {valor}, vence em {vencimento}.\n{link}" };
  const vars = { contato: "Ana & Filhos", numero: "FAT-0007", valor: "R$ 1.234,56", vencimento: "30/11/2026", link: "https://prumo.local/f/1", empresa: "Aurora" };

  it("troca os placeholders no assunto, no texto e no HTML", () => {
    const r = renderModelo(tpl, vars);
    expect(r.subject).toBe("Fatura FAT-0007 de Aurora");
    expect(r.text).toBe("Olá, Ana & Filhos.\nSegue a fatura FAT-0007 de R$ 1.234,56, vence em 30/11/2026.\nhttps://prumo.local/f/1");
    expect(r.html).toContain("Segue a fatura FAT-0007 de R$ 1.234,56, vence em 30/11/2026.");
    expect(r.html).toContain("<br>");
  });

  it("escapa HTML dos valores e do corpo", () => {
    const r = renderModelo({ subject: "{contato}", body: "<b>{contato}</b>" }, { contato: '<script>alert("x")</script>' });
    expect(r.html).not.toContain("<script>");
    expect(r.html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(r.html).toContain("&lt;b&gt;");
  });

  it("placeholder desconhecido ou sem valor fica vazio", () => {
    const r = renderModelo({ subject: "A{nada}B", body: "{contato}|{inexistente}|{numero}" }, { contato: "Ana" });
    expect(r.subject).toBe("AB");
    expect(r.text).toBe("Ana||");
  });

  it("todo modelo padrão tem assunto e corpo, em português", () => {
    const chaves = ["INVOICE", "QUOTE", "CREDIT_NOTE", "STATEMENT", "REMINDER_1", "REMINDER_2", "REMINDER_3", "PURCHASE_ORDER", "REMITTANCE", "INVITE", "REPORT", "RESET"];
    expect(Object.keys(MODELOS_PADRAO).sort()).toEqual(chaves.sort());
    for (const k of chaves) {
      expect(MODELOS_PADRAO[k as keyof typeof MODELOS_PADRAO].subject.length).toBeGreaterThan(3);
      expect(MODELOS_PADRAO[k as keyof typeof MODELOS_PADRAO].body).toContain("{empresa}");
    }
  });
});

describe("lerLista (paginação e ordenação)", () => {
  const opts = { ordens: ["numero", "contato", "emissao", "total"], padrao: "emissao" };

  it("sem parâmetros: página 1, 25 por página, ordem padrão decrescente", () => {
    expect(lerLista({}, opts)).toEqual({ pagina: 1, tamanho: 25, ordem: "emissao", dir: "desc", skip: 0, take: 25 });
  });

  it("lê página, tamanho, ordem e direção", () => {
    expect(lerLista({ pagina: "3", tamanho: "50", ordem: "total", dir: "asc" }, opts)).toEqual({ pagina: 3, tamanho: 50, ordem: "total", dir: "asc", skip: 100, take: 50 });
  });

  it("página mínima 1 e só aceita tamanhos 25, 50, 100 e 200", () => {
    expect(TAMANHOS).toEqual([25, 50, 100, 200]);
    expect(lerLista({ pagina: "0" }, opts).pagina).toBe(1);
    expect(lerLista({ pagina: "-4" }, opts).pagina).toBe(1);
    expect(lerLista({ pagina: "abc" }, opts).pagina).toBe(1);
    expect(lerLista({ tamanho: "200" }, opts).tamanho).toBe(200);
    expect(lerLista({ tamanho: "30" }, opts).tamanho).toBe(25);
    expect(lerLista({ tamanho: "5000" }, opts).take).toBe(25);
  });

  it("ordem fora da lista vira a padrão; direção inválida vira a padrão", () => {
    expect(lerLista({ ordem: "senha", dir: "lado" }, opts)).toMatchObject({ ordem: "emissao", dir: "desc" });
    expect(lerLista({}, { ...opts, dirPadrao: "asc" }).dir).toBe("asc");
  });

  it("orderByDe monta o orderBy do Prisma, com campo de relação e desempate", () => {
    const mapa = { numero: "number", contato: "contact.name", emissao: ["issueDate", "number"] };
    expect(orderByDe(mapa, "contato", "asc")).toEqual([{ contact: { name: "asc" } }, { id: "asc" }]);
    expect(orderByDe(mapa, "emissao", "desc")).toEqual([{ issueDate: "desc" }, { number: "desc" }, { id: "desc" }]);
  });

  it("hrefLista troca parâmetros e mantém os outros", () => {
    expect(hrefLista("/vendas/faturas", { aba: "todas", q: "ana", pagina: "2" }, { ordem: "total", dir: "asc", pagina: undefined })).toBe("/vendas/faturas?aba=todas&q=ana&ordem=total&dir=asc");
    expect(hrefLista("/x", {}, {})).toBe("/x");
  });
});

describe("lerCsv (importador)", () => {
  it("detecta ponto e vírgula ou vírgula como separador", () => {
    expect(lerCsv("nome;valor\nAna;10")).toEqual([["nome", "valor"], ["Ana", "10"]]);
    expect(lerCsv("nome,valor\nAna,10")).toEqual([["nome", "valor"], ["Ana", "10"]]);
  });

  it("aceita aspas com separador, aspas duplicadas e quebra de linha dentro", () => {
    const t = 'nome;obs\n"Silva; Filhos";"disse ""oi"""\n"Ana";"linha 1\nlinha 2"';
    expect(lerCsv(t)).toEqual([["nome", "obs"], ["Silva; Filhos", 'disse "oi"'], ["Ana", "linha 1\nlinha 2"]]);
    expect(lerCsv('a,b\n"1,5",2')).toEqual([["a", "b"], ["1,5", "2"]]);
  });

  it("ignora BOM, CRLF e linhas vazias", () => {
    expect(lerCsv("﻿nome;valor\r\n\r\nAna;10\r\n;\r\n\r\n")).toEqual([["nome", "valor"], ["Ana", "10"]]);
  });

  it("converte 1.234,56 e dd/mm/aaaa", () => {
    expect(lerNumeroBR("1.234,56")).toBe(1234.56);
    expect(lerNumeroBR("-10,5")).toBe(-10.5);
    expect(lerNumeroBR("1234.5")).toBe(1234.5);
    expect(lerNumeroBR("abc")).toBeNull();
    expect(lerDataBR("05/11/2026")?.toISOString()).toBe("2026-11-05T12:00:00.000Z");
    expect(lerDataBR("31/02/2026")).toBeNull();
    expect(lerDataBR("2026-11-05")).toBeNull();
  });
});

describe("importar (mapeamento e validação por linha)", () => {
  type Produto = { codigo: string; nome: string; preco: number; validade: Date | null; ativo: boolean; qtd: number | null };
  const campos = [
    { chave: "codigo", apelidos: ["código", "cod", "sku"], obrigatorio: true, tipo: "texto" as const },
    { chave: "nome", apelidos: ["descrição", "produto"], obrigatorio: true, tipo: "texto" as const },
    { chave: "preco", apelidos: ["preço", "valor"], obrigatorio: true, tipo: "dinheiro" as const },
    { chave: "validade", apelidos: ["vencimento"], tipo: "data" as const },
    { chave: "ativo", apelidos: [], tipo: "booleano" as const },
    { chave: "qtd", apelidos: ["quantidade"], tipo: "numero" as const },
  ];

  it("mapeia colunas por apelido (sem acento e sem caixa) e converte tipos", () => {
    const r = importar<Produto>("SKU;Descrição;Preço;Vencimento;Ativo;Quantidade\nA1;Caneta;1.234,56;05/11/2026;sim;2,5", { campos });
    expect(r.erros).toEqual([]);
    expect(r.validas).toEqual([{ codigo: "A1", nome: "Caneta", preco: 123_456, validade: new Date(Date.UTC(2026, 10, 5, 12)), ativo: true, qtd: 2.5 }]);
  });

  it("erros por linha: obrigatório vazio, número e data inválidos; linha com erro não entra", () => {
    const t = "codigo;nome;preco;validade\nA1;Caneta;10,00;\n;Lápis;2,00;\nA3;Borracha;dez;\nA4;Régua;3,00;99/99/2026";
    const r = importar<Produto>(t, { campos });
    expect(r.validas.map((v) => v.codigo)).toEqual(["A1"]);
    expect(r.erros).toEqual([
      { linha: 3, campo: "codigo", mensagem: "Campo obrigatório." },
      { linha: 4, campo: "preco", mensagem: "Valor inválido: dez." },
      { linha: 5, campo: "validade", mensagem: "Data inválida (use dd/mm/aaaa): 99/99/2026." },
    ]);
  });

  it("coluna obrigatória ausente é erro na linha 1 e nada é válido", () => {
    const r = importar<Produto>("codigo;preco\nA1;10", { campos });
    expect(r.validas).toEqual([]);
    expect(r.erros).toEqual([{ linha: 1, campo: "nome", mensagem: 'Coluna "nome" não encontrada no arquivo.' }]);
  });

  it("validar recebe o objeto e pode recusar a linha", () => {
    const r = importar<Produto>("codigo;nome;preco\nA1;Caneta;10\nA1;Caneta azul;12", {
      campos,
      validar: (p, linha, anteriores) => (anteriores.some((x) => x.codigo === p.codigo) ? { campo: "codigo", mensagem: `Código ${p.codigo} repetido.` } : null),
    });
    expect(r.validas).toHaveLength(1);
    expect(r.erros).toEqual([{ linha: 3, campo: "codigo", mensagem: "Código A1 repetido." }]);
  });

  it("arquivo vazio avisa", () => {
    expect(importar("", { campos }).erros).toEqual([{ linha: 1, campo: "", mensagem: "Arquivo vazio." }]);
  });

  it("modeloCsv traz o cabeçalho com as chaves", () => {
    expect(modeloCsv(campos)).toBe("﻿codigo;nome;preco;validade;ativo;qtd\r\n");
  });
});

describe("postDocument com rastreio", () => {
  const ACC = { receivable: "AR", payable: "AP", taxPayable: "TP", taxRecoverable: "TR" };
  it("leva tracking1Id e tracking2Id para as linhas e não junta opções diferentes", () => {
    const lines = postDocument(
      {
        id: "d1",
        type: "INVOICE",
        contactId: "c1",
        number: "FAT-1",
        total: 300,
        lines: [
          { accountId: "REC", net: 100, taxAmount: 0, tracking1Id: "sul" },
          { accountId: "REC", net: 150, taxAmount: 0, tracking1Id: "norte", tracking2Id: "com" },
          { accountId: "REC", net: 50, taxAmount: 0, tracking1Id: "sul" },
        ],
      },
      ACC,
    );
    const receita = lines.filter((l) => l.accountId === "REC").map((l) => [l.credit, l.tracking1Id ?? null, l.tracking2Id ?? null]);
    expect(receita).toEqual([
      [150, "sul", null],
      [150, "norte", "com"],
    ]);
  });
});
