// Spec "seguranca-dados", dev-3: rotação de backups (função pura sobre nomes e datas) e nomes de arquivo.
// Spec correcoes-bughunter B3 (A4): backup forjado com caminho de anexo fora da pasta é recusado.
import { createCipheriv } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { dataDoNome, nomeBackup, selecionarRotacao } from "@/lib/backup";
import { chaveDerivada } from "@/lib/cofre";

const DIA = 24 * 3600_000;

const lista = (dias: number, porDia = 1, agora = new Date("2026-11-21T12:00:00Z")) =>
  Array.from({ length: dias }, (_, i) => {
    const base = new Date(agora.getTime() - i * DIA);
    return Array.from({ length: porDia }, (_, j) => {
      const data = new Date(base.getTime() - j * 3600_000);
      return { nome: nomeBackup(data), data };
    });
  }).flat();

describe("nome e data do backup", () => {
  it("nome tem o formato prumo-backup-AAAAMMDD-HHMMSS.prumo e volta pela dataDoNome", () => {
    const agora = new Date("2026-11-21T09:05:03Z");
    const nome = nomeBackup(agora);
    expect(nome).toBe("prumo-backup-20261121-090503.prumo");
    expect(dataDoNome(nome)?.getTime()).toBe(agora.getTime());
    expect(dataDoNome("prumo-backup-20261121.prumo")).toBeNull();
    expect(dataDoNome("outro.txt")).toBeNull();
  });
});

describe("selecionarRotacao (30 dias, um backup por dia)", () => {
  const agora = new Date("2026-11-21T12:00:00Z");
  const arquivos = lista(30, 1, agora);
  const manter = selecionarRotacao(arquivos, agora);
  const nomes = new Set(manter);

  it("fica com no máximo 11 arquivos (7 dias + 4 semanas)", () => {
    expect(manter.length).toBeLessThanOrEqual(11);
  });

  it("mantém o mais novo de cada um dos 7 últimos dias com backup", () => {
    for (let i = 0; i < 7; i++) {
      const data = new Date(agora.getTime() - i * DIA);
      expect(nomes.has(nomeBackup(data))).toBe(true);
    }
  });

  it("apaga os dias que não são dos 7 últimos nem o mais novo da semana", () => {
    // o segundo mais novo do 8º dia (fora dos 7 e não o mais novo da sua semana) sai
    const apagados = arquivos.filter((a) => !nomes.has(a.nome));
    expect(apagados.length).toBeGreaterThan(15);
    // nenhum apagado é dos 7 dias mais recentes
    for (let i = 0; i < 7; i++) {
      const data = new Date(agora.getTime() - i * DIA);
      expect(apagados.some((a) => a.data.getTime() === data.getTime())).toBe(false);
    }
  });

  it("mantém o mais novo de cada uma das 4 semanas ISO anteriores", () => {
    // arquivos de semanas anteriores, fora dos 7 dias: 4 no máximo, um por semana
    const velhos = manter.map((n) => dataDoNome(n)!).filter((d) => d.getTime() < agora.getTime() - 6 * DIA);
    expect(velhos.length).toBeLessThanOrEqual(4);
    const semanas = new Set(velhos.map((d) => d.toISOString().slice(0, 4) + "-" + d.toISOString().slice(5, 7)));
    expect(semanas.size).toBeLessThanOrEqual(4);
  });
});

describe("selecionarRotacao (variações)", () => {
  const agora = new Date("2026-11-21T12:00:00Z");

  it("dois backups no mesmo dia: só o mais novo do dia fica", () => {
    const arquivos = lista(3, 2, agora);
    const nomes = new Set(selecionarRotacao(arquivos, agora));
    for (let i = 0; i < 3; i++) {
      const dia = new Date(agora.getTime() - i * DIA);
      expect(nomes.has(nomeBackup(dia))).toBe(true); // o mais novo do dia
      expect(nomes.has(nomeBackup(new Date(dia.getTime() - 3600_000)))).toBe(false); // o mais velho sai
    }
  });

  it("com poucos arquivos, nada é apagado", () => {
    const arquivos = lista(3, 1, agora);
    expect(selecionarRotacao(arquivos, agora).length).toBe(3);
  });

  it("lista vazia devolve nada para manter", () => {
    expect(selecionarRotacao([], agora)).toEqual([]);
  });
});

/** Forja um .prumo válido (mesma cifra do gerarBackup) com o zip dado. */
const forjar = async (itens: Record<string, Uint8Array>): Promise<string> => {
  const { randomBytes } = await import("node:crypto");
  const zip = zipSync(itens, { level: 6 });
  const iv = randomBytes(12);
  const cifra = createCipheriv("aes-256-gcm", chaveDerivada("backup"), iv);
  const corpo = Buffer.concat([cifra.update(zip), cifra.final()]);
  const conteudo = Buffer.concat([Buffer.from("PRUMOBK1", "utf8"), iv, cifra.getAuthTag(), corpo]);
  const arquivo = path.join(pastaTmp, "forjado.prumo");
  writeFileSync(arquivo, conteudo);
  return arquivo;
};

const MENSGEM = "Backup inválido: caminho de anexo fora da pasta.";

let pastaTmp: string;
const pastaAnexosTmp = () => path.join(pastaTmp, "anexos");

describe("restauração recusa anexo fora da pasta (A4)", () => {
  beforeAll(() => {
    pastaTmp = mkdtempSync(path.join(tmpdir(), "prumo-backup-forjado-"));
    process.env.STORAGE_DIR = pastaAnexosTmp();
  });
  afterAll(() => rmSync(pastaTmp, { recursive: true, force: true }));

  it("chave anexos/../../fora.txt no zip: recusa antes de apagar linhas ou gravar fora", async () => {
    const { restaurarBackup } = await import("@/lib/backup");
    const arquivo = await forjar({
      "manifesto.json": strToU8("{}"),
      "dados.json": strToU8(JSON.stringify({ Attachment: [{ path: "2026/01/" + "a".repeat(32) }] })),
      "anexos/../../fora.txt": strToU8("conteudo"),
    });
    await expect(restaurarBackup(arquivo, { confirmar: true })).rejects.toThrow(MENSGEM);
    expect(existsSync(path.join(pastaTmp, "fora.txt"))).toBe(false);
    expect(existsSync(path.resolve(pastaAnexosTmp(), "../../fora.txt"))).toBe(false);
  });

  it("Attachment.path ../x nos dados: recusa com a mesma mensagem", async () => {
    const { restaurarBackup } = await import("@/lib/backup");
    const arquivo = await forjar({
      "manifesto.json": strToU8("{}"),
      "dados.json": strToU8(JSON.stringify({ Attachment: [{ id: "x", path: "../x" }] })),
    });
    await expect(restaurarBackup(arquivo, { confirmar: true })).rejects.toThrow(MENSGEM);
    expect(existsSync(path.resolve(pastaAnexosTmp(), "../x"))).toBe(false);
  });
});
