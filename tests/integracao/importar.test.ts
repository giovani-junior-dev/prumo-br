// Spec 02, fase 4: importador CSV no servidor — prévia não grava; confirmar grava numa transação só.
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { confirmarImportacao, previaImportacao, type ConfigImportacao } from "@/lib/importar/servidor";

afterAll(() => prisma.$disconnect());

type Linha = { codigo: string; nome: string; preco: number };
const config: ConfigImportacao<Linha> = {
  campos: [
    { chave: "codigo", apelidos: ["sku"], obrigatorio: true },
    { chave: "nome", obrigatorio: true },
    { chave: "preco", apelidos: ["preço"], obrigatorio: true, tipo: "dinheiro" },
  ],
  gravar: async (tx, linhas) => {
    for (const l of linhas) await tx.item.create({ data: { code: l.codigo, name: l.nome, salePrice: l.preco } });
    return `${linhas.length} produto(s) importado(s).`;
  },
};

const arquivo = (texto: string) => {
  const fd = new FormData();
  fd.set("arquivo", new File([texto], "produtos.csv", { type: "text/csv" }));
  return fd;
};

describe("importador no servidor", () => {
  it("prévia mostra válidas, erros e amostra sem gravar nada", async () => {
    const p = await previaImportacao(arquivo("sku;nome;preço\nIMP1;Caneta;1,50\n;Sem código;2,00"), config);
    expect(p).toMatchObject({ total: 2, validas: 1, erros: [{ linha: 3, campo: "codigo", mensagem: "Campo obrigatório." }] });
    expect(p.amostra).toEqual([{ codigo: "IMP1", nome: "Caneta", preco: "150" }]);
    expect(await prisma.item.count({ where: { code: "IMP1" } })).toBe(0);
  });

  it("confirmar com erro no arquivo não grava", async () => {
    expect(await confirmarImportacao(arquivo("sku;nome;preço\nIMP2;Lápis;1,00\n;x;1"), config)).toEqual({ error: "O arquivo tem 1 erro(s). Corrija e envie de novo." });
    expect(await prisma.item.count({ where: { code: "IMP2" } })).toBe(0);
  });

  it("confirmar grava tudo numa transação: se uma linha falha no banco, nenhuma fica", async () => {
    await prisma.item.create({ data: { code: "IMP-DUP", name: "Já existe" } });
    const r = await confirmarImportacao(arquivo("sku;nome;preço\nIMP3;Régua;3,00\nIMP-DUP;Repetido;1,00"), config);
    expect(r?.error).toBeTruthy();
    expect(await prisma.item.count({ where: { code: "IMP3" } })).toBe(0);
  });

  it("confirmar sem erros grava e devolve a mensagem", async () => {
    expect(await confirmarImportacao(arquivo("sku;nome;preço\nIMP4;Grampeador;25,90\nIMP5;Clipes;3,10"), config)).toEqual({ ok: "2 produto(s) importado(s)." });
    expect((await prisma.item.findUniqueOrThrow({ where: { code: "IMP4" } })).salePrice).toBe(2_590);
  });

  it("aceita o texto colado no lugar do arquivo e recusa arquivo grande", async () => {
    const fd = new FormData();
    fd.set("texto", "sku;nome;preço\nIMP6;Fita;4,00");
    expect((await previaImportacao(fd, config)).validas).toBe(1);
    const grande = new FormData();
    grande.set("arquivo", new File([new Uint8Array(6 * 1024 * 1024)], "grande.csv"));
    await expect(previaImportacao(grande, config)).rejects.toThrow("Arquivo maior que 5 MB.");
  });
});
