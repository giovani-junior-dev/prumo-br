// Spec 04: contatos — grupos, importação, exportação, mescla, links e dados bancários.
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { indiceCego } from "@/lib/cofre";
import { contarMescla, migrarGrupos } from "@/lib/servicos/contatos";
import { confirmarContatos, confirmarMescla, excluirGrupo, excluirLinkContato, previaContatos, salvarGrupo, salvarLinkContato } from "@/app/acoes/contatos";
import { acaoContatos, salvarContato } from "@/app/acoes/cadastros";
import { previaDe } from "./previa";
import { comoUsuario, destinoDoRedirect, form } from "./sessao";

afterAll(() => prisma.$disconnect());

const fdIds = (campos: Record<string, string>, ids: string[]) => {
  const fd = form(campos);
  for (const id of ids) fd.append("ids", id);
  return fd;
};

describe("grupos de contato", () => {
  it("migração cria um grupo por texto distinto e liga os contatos sem perder vínculo", async () => {
    const a = await prisma.contact.create({ data: { name: "Mig A", group: "Clientes VIP" } });
    const b = await prisma.contact.create({ data: { name: "Mig B", group: "Clientes VIP" } });
    const c = await prisma.contact.create({ data: { name: "Mig C", group: "  Revendas " } });
    const d = await prisma.contact.create({ data: { name: "Mig D" } });

    const r = await migrarGrupos(prisma);
    expect(r.ligados).toBeGreaterThanOrEqual(3);

    const vip = await prisma.contactGroup.findUniqueOrThrow({ where: { name: "Clientes VIP" }, include: { contacts: { orderBy: { name: "asc" } } } });
    expect(vip.contacts.map((x) => x.id)).toEqual([a.id, b.id]);
    const rev = await prisma.contactGroup.findUniqueOrThrow({ where: { name: "Revendas" } });
    expect((await prisma.contact.findUniqueOrThrow({ where: { id: c.id } })).groupId).toBe(rev.id);
    expect((await prisma.contact.findUniqueOrThrow({ where: { id: d.id } })).groupId).toBeNull();
    // contato do seed mínimo que já tinha grupo em texto
    const abreu = await prisma.contact.findFirstOrThrow({ where: { name: "Abreu & Wells Contadores" }, include: { contactGroup: true } });
    expect(abreu.contactGroup?.name).toBe("Serviços profissionais");
    // o texto antigo sai depois de ligado: uma fonte só
    expect(await prisma.contact.count({ where: { group: { not: null } } })).toBe(0);

    const grupos = await prisma.contactGroup.count();
    expect(await migrarGrupos(prisma)).toEqual({ criados: 0, ligados: 0 });
    expect(await prisma.contactGroup.count()).toBe(grupos);
  });

  it("cria e renomeia grupo, recusando nome repetido", async () => {
    await comoUsuario("FINANCEIRO");
    expect(await salvarGrupo(undefined, form({ name: "Parceiros" }))).toEqual({ ok: "Grupo criado." });
    const g = await prisma.contactGroup.findUniqueOrThrow({ where: { name: "Parceiros" } });
    expect(await salvarGrupo(undefined, form({ name: "Parceiros" }))).toEqual({ error: 'Já existe um grupo chamado "Parceiros".' });
    expect(await salvarGrupo(undefined, form({ id: g.id, name: "Parceiros de canal" }))).toEqual({ ok: "Grupo renomeado." });
    expect((await prisma.contactGroup.findUniqueOrThrow({ where: { id: g.id } })).name).toBe("Parceiros de canal");
    expect(await prisma.auditLog.count({ where: { entity: "ContactGroup", entityId: g.id } })).toBe(2);
  });

  it("excluir grupo deixa os contatos sem grupo", async () => {
    await comoUsuario("ADMIN");
    const g = await prisma.contactGroup.create({ data: { name: "Temporário" } });
    const x = await prisma.contact.create({ data: { name: "Membro temporário", groupId: g.id } });
    expect(await excluirGrupo(undefined, form({ id: g.id }))).toEqual({ ok: 'Grupo "Temporário" excluído. 1 contato(s) ficaram sem grupo.' });
    expect(await prisma.contactGroup.findUnique({ where: { id: g.id } })).toBeNull();
    expect((await prisma.contact.findUniqueOrThrow({ where: { id: x.id } })).groupId).toBeNull();
  });

  it("LEITURA não mexe em grupos", async () => {
    await comoUsuario("LEITURA");
    expect(await salvarGrupo(undefined, form({ name: "Proibido" }))).toEqual({ error: "Seu perfil é somente leitura." });
    expect(await prisma.contactGroup.findUnique({ where: { name: "Proibido" } })).toBeNull();
  });

  it("ação em massa adiciona a grupo existente ou cria o grupo na hora", async () => {
    await comoUsuario("FINANCEIRO");
    const g = await prisma.contactGroup.create({ data: { name: "Lote existente" } });
    const [p, q] = await Promise.all([prisma.contact.create({ data: { name: "Lote P" } }), prisma.contact.create({ data: { name: "Lote Q" } })]);

    expect(await acaoContatos(undefined, fdIds({ op: "grupo", groupId: g.id }, [p.id, q.id]))).toEqual({ ok: "2 contato(s) no grupo Lote existente." });
    expect(await prisma.contact.count({ where: { id: { in: [p.id, q.id] }, groupId: g.id } })).toBe(2);

    expect(await acaoContatos(undefined, fdIds({ op: "grupo", groupId: "novo", novoGrupo: "Lote novo" }, [q.id]))).toEqual({ ok: "1 contato(s) no grupo Lote novo." });
    const novo = await prisma.contactGroup.findUniqueOrThrow({ where: { name: "Lote novo" } });
    expect((await prisma.contact.findUniqueOrThrow({ where: { id: q.id } })).groupId).toBe(novo.id);

    expect(await acaoContatos(undefined, fdIds({ op: "grupo", groupId: "" }, [p.id]))).toEqual({ error: "Escolha o grupo ou digite o nome de um novo." });
  });
});

describe("dados bancários e débito automático", () => {
  const base = { name: "Fornecedor com banco", isSupplier: "on" };

  it("grava banco, conta, chave Pix normalizada e autorização de débito automático", async () => {
    await comoUsuario("FINANCEIRO");
    const destino = await destinoDoRedirect(
      salvarContato(
        undefined,
        form({ ...base, document: "11.222.333/0001-81", bankCode: "341", bankAgency: "0001", bankAccount: "12345-6", bankAccountType: "CC", pixKeyType: "TELEFONE", pixKey: "+55 (11) 98877-6655", directDebitAuthorized: "on", directDebitDate: "2026-11-10" }),
      ),
    );
    const c = await prisma.contact.findUniqueOrThrow({ where: { id: destino.split("/")[2].split("?")[0] } });
    expect(c).toMatchObject({ bankCode: "341", bankAgency: "0001", bankAccount: "12345-6", bankAccountType: "CC", pixKeyType: "TELEFONE", pixKey: "+5511988776655", directDebitAuthorized: true });
    expect(c.directDebitDate?.toISOString().slice(0, 10)).toBe("2026-11-10");
  });

  it("sem autorização não guarda data de débito automático", async () => {
    await comoUsuario("FINANCEIRO");
    const destino = await destinoDoRedirect(salvarContato(undefined, form({ ...base, name: "Sem débito", directDebitDate: "2026-11-10" })));
    const c = await prisma.contact.findUniqueOrThrow({ where: { id: destino.split("/")[2].split("?")[0] } });
    expect(c).toMatchObject({ directDebitAuthorized: false, directDebitDate: null, pixKey: "", bankAccountType: "" });
  });

  it("recusa chave Pix inválida, tipo de conta desconhecido, banco fora do padrão e CPF/CNPJ inválido", async () => {
    await comoUsuario("FINANCEIRO");
    expect(await salvarContato(undefined, form({ ...base, name: "Pix ruim", pixKeyType: "EMAIL", pixKey: "sem-arroba" }))).toEqual({ error: "Chave Pix: e-mail inválido." });
    expect(await salvarContato(undefined, form({ ...base, name: "Conta ruim", bankAccountType: "XX" }))).toEqual({ error: "Tipo de conta: corrente (CC) ou poupança (CP)." });
    expect(await salvarContato(undefined, form({ ...base, name: "Banco ruim", bankCode: "34" }))).toEqual({ error: "Código do banco com 3 dígitos (ex.: 001, 341)." });
    expect(await salvarContato(undefined, form({ ...base, name: "Doc ruim", document: "111.111.111-11" }))).toEqual({ error: "CPF/CNPJ inválido." });
    expect(await prisma.contact.count({ where: { name: { in: ["Pix ruim", "Conta ruim", "Banco ruim", "Doc ruim"] } } })).toBe(0);
  });

  it("documento antigo inválido não impede editar o resto do contato", async () => {
    await comoUsuario("FINANCEIRO");
    const velho = await prisma.contact.create({ data: { name: "Cadastro antigo", isCustomer: true, document: "12.345.678/0001-00" } });
    await destinoDoRedirect(salvarContato(undefined, form({ id: velho.id, name: "Cadastro antigo", isCustomer: "on", document: "12.345.678/0001-00", phone: "(11) 3000-0000" })));
    expect((await prisma.contact.findUniqueOrThrow({ where: { id: velho.id } })).phone).toBe("(11) 3000-0000");
  });
});

describe("importar contatos", () => {
  const csv = (texto: string) => {
    const fd = new FormData();
    fd.set("arquivo", new File([texto], "contatos.csv", { type: "text/csv" }));
    return fd;
  };
  const NL = "\n";
  const CAB = "nome;tipo;cpf/cnpj;e-mail;telefone;cidade;uf;prazo;limite de crédito;grupo;banco;agencia;conta;tipo_conta;tipo_pix;chave_pix";
  const ARQUIVO = [
    CAB,
    "Importada Alfa Ltda;cliente;45.321.876/0001-78;alfa@exemplo.com;(11) 4000-0001;Campinas;sp;30;1.500,00;Importados;341;0457;12345-6;CC;cnpj;45.321.876/0001-78",
    "Importado Beta;fornecedor;529.982.247-25;beta@exemplo.com;;;;;;Importados;;;;;;",
    "Importado Gama;ambos;;;;;;;;;;;;;telefone;+55 11 98877-6655",
    "Importado Inválido;cliente;123.456.789-00;;;;;;;;;;;;;",
  ].join(NL);

  it("prévia mostra as válidas, o erro da inválida e a situação, sem gravar", async () => {
    await comoUsuario("FINANCEIRO");
    const p = await previaDe(previaContatos(undefined, csv(ARQUIVO)));
    expect(p).toMatchObject({ total: 4, validas: 3, erros: [{ linha: 5, campo: "documento", mensagem: "CPF/CNPJ inválido: 123.456.789-00." }] });
    expect(p.amostra.map((l) => l.situacao)).toEqual(["Novo", "Novo", "Novo"]);
    expect(p.resumo).toContain("3 novo(s) e 0 já cadastrado(s)");
    expect(await prisma.contact.count({ where: { name: { startsWith: "Importad" } } })).toBe(0);
  });

  it("confirmar grava só as 3 válidas, com grupo, banco e Pix", async () => {
    await comoUsuario("FINANCEIRO");
    expect(await confirmarContatos(undefined, csv(ARQUIVO))).toEqual({ ok: "3 contato(s) criado(s) e 0 atualizado(s). 1 linha(s) com erro ficaram de fora." });
    const nomes = (await prisma.contact.findMany({ where: { name: { startsWith: "Importad" } }, orderBy: { name: "asc" } })).map((c) => c.name);
    expect(nomes).toEqual(["Importada Alfa Ltda", "Importado Beta", "Importado Gama"]);
    const alfa = await prisma.contact.findFirstOrThrow({ where: { name: "Importada Alfa Ltda" }, include: { contactGroup: true } });
    expect(alfa).toMatchObject({ isCustomer: true, isSupplier: false, billingCity: "Campinas", billingState: "SP", paymentTerms: 30, creditLimit: 150_000, bankCode: "341", bankAccountType: "CC", pixKeyType: "CNPJ", pixKey: "45321876000178" });
    expect(alfa.contactGroup?.name).toBe("Importados");
    const gama = await prisma.contact.findFirstOrThrow({ where: { name: "Importado Gama" } });
    expect(gama).toMatchObject({ isCustomer: true, isSupplier: true, pixKeyType: "TELEFONE", pixKey: "+5511988776655" });
    expect(await prisma.auditLog.count({ where: { entity: "Contact", entityId: alfa.id, action: "CREATE" } })).toBe(1);
  });

  it("mesmo CPF/CNPJ ou mesmo nome atualiza em vez de duplicar (e a prévia avisa)", async () => {
    await comoUsuario("FINANCEIRO");
    const arquivo = [CAB, "Alfa Nome Novo;;45321876000178;novo@alfa.com;;;;;;;;;;;;", "importado beta;;;;(21) 2222-0000;;;;;;;;;;;"].join(NL);
    const p = await previaDe(previaContatos(undefined, csv(arquivo)));
    expect(p.amostra.map((l) => l.situacao)).toEqual(["Atualiza Importada Alfa Ltda", "Atualiza Importado Beta"]);
    expect(await confirmarContatos(undefined, csv(arquivo))).toEqual({ ok: "0 contato(s) criado(s) e 2 atualizado(s)." });
    expect(await prisma.contact.count({ where: { documentHash: indiceCego("45321876000178") } })).toBe(1);
    const alfa = await prisma.contact.findFirstOrThrow({ where: { email: "novo@alfa.com" } });
    expect(alfa).toMatchObject({ name: "Alfa Nome Novo", billingCity: "Campinas", bankCode: "341", isCustomer: true });
    expect((await prisma.contact.findFirstOrThrow({ where: { name: "Importado Beta" } })).phone).toBe("(21) 2222-0000");
  });

  it("linha repetida no arquivo é erro e LEITURA não importa", async () => {
    await comoUsuario("FINANCEIRO");
    const p = await previaDe(previaContatos(undefined, csv([CAB, "Repetido;;;;;;;;;;;;;;;", "repetido ;;;;;;;;;;;;;;;"].join(NL))));
    expect(p.erros).toEqual([{ linha: 3, campo: "nome", mensagem: "Contato repetido no arquivo." }]);
    await comoUsuario("LEITURA");
    expect(await confirmarContatos(undefined, csv(ARQUIVO))).toEqual({ error: "Seu perfil é somente leitura." });
    await expect(previaDe(previaContatos(undefined, csv(ARQUIVO)))).rejects.toThrow();
  });
});

describe("exportar contatos (CSV)", () => {
  const baixar = async (query: string) => {
    const { GET } = await import("@/app/api/exportar/contatos/route");
    return GET(new Request(`http://localhost/api/exportar/contatos?${query}`));
  };

  it("exporta com as colunas do importador, respeitando aba, busca e filtros", async () => {
    await comoUsuario("LEITURA");
    const r = await baixar("aba=fornecedores&q=Importad");
    expect(r.status).toBe(200);
    expect(r.headers.get("Content-Disposition")).toContain("contatos.csv");
    const linhas = (await r.text()).replace(/^﻿/, "").split("\r\n");
    expect(linhas[0]).toBe("nome;tipo;documento;email;telefone;celular;cobranca_endereco;cobranca_cidade;cobranca_uf;cobranca_cep;entrega_endereco;entrega_cidade;entrega_uf;entrega_cep;prazo;limite_credito;grupo;banco;agencia;conta;tipo_conta;tipo_pix;chave_pix");
    expect(linhas.slice(1).map((l) => l.split(";")[0])).toEqual(["Importado Beta", "Importado Gama"]);
    expect(linhas[1].split(";").slice(0, 3)).toEqual(["Importado Beta", "fornecedor", "529.982.247-25"]);

    const alfa = (await (await baixar("q=Alfa%20Nome&uf=SP")).text()).split("\r\n")[1].split(";");
    expect(alfa).toEqual(["Alfa Nome Novo", "cliente", "45.321.876/0001-78", "novo@alfa.com", "(11) 4000-0001", "", "", "Campinas", "SP", "", "", "", "", "", "30", "1.500,00", "Importados", "341", "0457", "12345-6", "CC", "cnpj", "45321876000178"]);
    expect((await (await baixar("q=Alfa%20Nome&uf=RJ")).text()).split("\r\n")).toHaveLength(1);
  });

  it("o arquivo exportado volta pelo importador sem duplicar", async () => {
    await comoUsuario("FINANCEIRO");
    const texto = await (await baixar("q=Importad")).text();
    const fd = new FormData();
    fd.set("arquivo", new File([texto], "contatos.csv", { type: "text/csv" }));
    expect(await confirmarContatos(undefined, fd)).toEqual({ ok: "0 contato(s) criado(s) e 2 atualizado(s)." });
  });

  it("sem sessão recebe 401", async () => {
    await comoUsuario(null);
    expect((await baixar("")).status).toBe(401);
  });
});

describe("mesclar contatos com o histórico", () => {
  let n = 0;
  async function cenario() {
    n++;
    const a = await prisma.contact.create({ data: { name: "Mescla A", isCustomer: true } });
    const b = await prisma.contact.create({ data: { name: "Mescla B", isSupplier: true } });
    const conta = await prisma.account.findFirstOrThrow({ where: { type: "EXPENSE" } });
    const caixa = await prisma.account.findFirstOrThrow({ where: { type: "BANK" } });
    const hoje = new Date();
    await prisma.document.create({ data: { type: "BILL", number: `MESCLA-${n}-1`, contactId: b.id, issueDate: hoje, status: "DRAFT" } });
    await prisma.document.create({ data: { type: "BILL", number: `MESCLA-${n}-2`, contactId: b.id, issueDate: hoje, status: "DRAFT" } });
    await prisma.journal.create({
      data: { date: hoje, narration: "Mescla", sourceType: "MANUAL", lines: { create: [{ accountId: conta.id, debit: 100, contactId: b.id }, { accountId: caixa.id, credit: 100, contactId: b.id }] } },
    });
    await prisma.note.create({ data: { contactId: b.id, userName: "Teste", text: "Nota de B" } });
    await prisma.project.create({ data: { name: "Projeto de B", contactId: b.id } });
    await prisma.attachment.create({ data: { ownerType: "Contact", ownerId: b.id, fileName: "contrato.pdf", mime: "application/pdf", size: 10, sha256: "x", path: "2026/11/" + "0".repeat(32), uploadedBy: "Teste" } });
    return { a, b };
  }

  it("prévia conta o que vai mudar de dono", async () => {
    const { b } = await cenario();
    expect(await contarMescla(b.id)).toEqual({ documentos: 2, lancamentos: 2, notas: 1, projetos: 1, anexos: 1 });
  });

  it("mesclar B em A move documentos, razão, notas, projetos e anexos; B fica arquivado com nota; auditoria registra", async () => {
    const u = await comoUsuario("FINANCEIRO");
    const { a, b } = await cenario();
    expect(await destinoDoRedirect(confirmarMescla(undefined, form({ manter: a.id, mesclar: b.id })))).toBe(`/contatos/${a.id}`);

    expect(await contarMescla(a.id)).toEqual({ documentos: 2, lancamentos: 2, notas: 1, projetos: 1, anexos: 1 });
    expect(await contarMescla(b.id)).toEqual({ documentos: 0, lancamentos: 0, notas: 1, projetos: 0, anexos: 0 });
    const bDepois = await prisma.contact.findUniqueOrThrow({ where: { id: b.id }, include: { noteEntries: true } });
    expect(bDepois.archived).toBe(true);
    expect(bDepois.noteEntries.map((n) => n.text)).toEqual(["Mesclado em Mescla A"]);
    expect(bDepois.noteEntries[0].userName).toBe(u!.name);
    expect(await prisma.contact.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ isCustomer: true, isSupplier: true, archived: false });
    const log = await prisma.auditLog.findFirstOrThrow({ where: { entity: "Contact", entityId: b.id, action: "ARCHIVE" } });
    expect(log).toMatchObject({ summary: "Mesclado em Mescla A", userName: u!.name });
    expect((await prisma.auditLog.findFirstOrThrow({ where: { entity: "Contact", entityId: a.id, action: "UPDATE" } })).summary).toContain("2 documento(s)");
  });

  it("a ação em massa leva para a prévia; mesmo contato ou LEITURA são recusados", async () => {
    await comoUsuario("FINANCEIRO");
    const { a, b } = await cenario();
    expect(await destinoDoRedirect(acaoContatos(undefined, fdIds({ op: "mesclar" }, [a.id, b.id])))).toBe(`/contatos/mesclar?manter=${a.id}&mesclar=${b.id}`);
    expect(await confirmarMescla(undefined, form({ manter: a.id, mesclar: a.id }))).toEqual({ error: "Escolha dois contatos diferentes." });
    await comoUsuario("LEITURA");
    expect(await confirmarMescla(undefined, form({ manter: a.id, mesclar: b.id }))).toEqual({ error: "Seu perfil é somente leitura." });
    expect(await contarMescla(b.id)).toMatchObject({ documentos: 2 });
  });
});

describe("links de contato (Configurações)", () => {
  it("administrador cria, altera e exclui; modelo inválido é recusado", async () => {
    await comoUsuario("ADMIN");
    expect(await salvarLinkContato(undefined, form({ name: "Consultar CNPJ", urlTemplate: "https://consulta.exemplo/cnpj/{documento}" }))).toEqual({ ok: "Link criado." });
    const l = await prisma.contactLink.findFirstOrThrow({ where: { name: "Consultar CNPJ" } });
    expect(await salvarLinkContato(undefined, form({ id: l.id, name: "Consultar CNPJ", urlTemplate: "javascript:alert(1)" }))).toEqual({ error: "O link precisa começar com http:// ou https://." });
    expect(await salvarLinkContato(undefined, form({ id: l.id, name: "CNPJ na Receita", urlTemplate: "https://receita.exemplo/?cnpj={documento}" }))).toEqual({ ok: "Link alterado." });
    expect(await prisma.contactLink.findUniqueOrThrow({ where: { id: l.id } })).toMatchObject({ name: "CNPJ na Receita", urlTemplate: "https://receita.exemplo/?cnpj={documento}" });
    expect(await excluirLinkContato(undefined, form({ id: l.id }))).toEqual({ ok: "Link excluído." });
    expect(await prisma.contactLink.count()).toBe(0);
    expect(await prisma.auditLog.count({ where: { entity: "ContactLink", entityId: l.id } })).toBe(3);
  });

  it("FINANCEIRO não altera links", async () => {
    await comoUsuario("FINANCEIRO");
    expect(await salvarLinkContato(undefined, form({ name: "X", urlTemplate: "https://a.exemplo" }))).toEqual({ error: "Só administradores podem alterar isso." });
  });
});
