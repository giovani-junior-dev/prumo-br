// Spec 13 (Z5): rotina documentos:email contra um servidor IMAP de verdade (imapkit, em memória, em
// 127.0.0.1, porta livre). O imapflow conversa IMAP pelo socket como faria com qualquer servidor.
// Sem rede externa e sem dado real: o PDF e o XML da NF-e são gerados aqui.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import imapkit from "imapkit";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { lerAnexo, LIMITE_ANEXO } from "@/lib/anexos";

// Falha de disco sob demanda (revisão D2): a n-ésima gravação de arquivo lança erro.
const disco = vi.hoisted(() => ({ falharNa: 0, contagem: 0, sempre: false }));
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  const writeFile: typeof fs.writeFile = async (...args) => {
    if (disco.sempre || (disco.falharNa && ++disco.contagem === disco.falharNa)) throw new Error("Disco cheio (simulado)");
    return fs.writeFile(...args);
  };
  return { ...fs, default: { ...fs, writeFile }, writeFile };
});
import { rodarVencidas } from "@/lib/agenda";
import { rotinasContabilidade } from "@/lib/servicos/rotinas-contabilidade";
import { DONO_CAIXA } from "@/lib/servicos/documentos-recebidos";
import { errosDaCaixaDeEmail } from "@/lib/servicos/email-entrada";

const PDF = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n", "latin1");
const NFE = Buffer.from(
  '<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><NFe><infNFe Id="NFe35261100000000000191550010000001231000001234" versao="4.00"><ide><mod>55</mod><nNF>123</nNF></ide><emit><xNome>Fornecedor de Teste Ltda</xNome></emit><total><ICMSTot><vNF>150.00</vNF></ICMSTot></total></infNFe></NFe></nfeProc>',
  "utf8",
);

/** Mensagem MIME com texto e dois anexos (base64 em linhas de 76). */
/** Quoted-printable: cada byte fora do ASCII visível vira =XX, linhas de até 76 com quebra suave. */
function qp(x: Buffer) {
  const linhas: string[] = [];
  let linha = "";
  for (const byte of x) {
    const t = byte >= 33 && byte <= 126 && byte !== 61 ? String.fromCharCode(byte) : `=${byte.toString(16).toUpperCase().padStart(2, "0")}`;
    if (linha.length + t.length > 75) {
      linhas.push(`${linha}=`);
      linha = "";
    }
    linha += t;
  }
  linhas.push(linha);
  return linhas.join("\r\n");
}

function mensagem(assunto: string, anexos: { nome: string; tipo: string; bytes: Buffer; qp?: boolean }[]) {
  const b = "----=_Fronteira_Z5";
  const b64 = (x: Buffer) => x.toString("base64").replace(/.{76}/g, "$&\r\n");
  return [
    "From: Fornecedor Teste <nfe@fornecedor.example>",
    "To: documentos@aurora.example",
    `Subject: ${assunto}`,
    "Date: Mon, 16 Nov 2026 10:00:00 -0300",
    "Message-ID: <z5-" + assunto.replace(/\W/g, "") + "@fornecedor.example>",
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${b}"`,
    "",
    `--${b}`,
    "Content-Type: text/plain; charset=utf-8",
    "",
    "Segue a nota fiscal.",
    ...anexos.flatMap((a) => [`--${b}`, `Content-Type: ${a.tipo}; name="${a.nome}"`, `Content-Transfer-Encoding: ${a.qp ? "quoted-printable" : "base64"}`, `Content-Disposition: attachment; filename="${a.nome}"`, "", a.qp ? qp(a.bytes) : b64(a.bytes)]),
    `--${b}--`,
    "",
  ].join("\r\n");
}

const servidor = imapkit({ users: { "documentos@aurora.example": { password: "s3nh@ teste" } } });
servidor.on("error", (e) => console.error("imapkit:", e)); // erro de socket do servidor de teste não vira exceção solta
let url = "";
const pasta = mkdtempSync(path.join(tmpdir(), "prumo-imap-"));

beforeAll(async () => {
  const porta = await servidor.start(0, "127.0.0.1");
  url = `imap://${encodeURIComponent("documentos@aurora.example")}:${encodeURIComponent("s3nh@ teste")}@127.0.0.1:${porta}/INBOX`;
  process.env.STORAGE_DIR = pasta;
});

afterAll(async () => {
  await servidor.stop();
  delete process.env.STORAGE_DIR;
  rmSync(pasta, { recursive: true, force: true });
  await prisma.$disconnect();
});

beforeEach(async () => {
  await prisma.attachment.deleteMany({ where: { ownerType: DONO_CAIXA } });
  await prisma.emailInboxError.deleteMany();
  await prisma.jobRun.deleteMany();
  for (const m of servidor.control.listMessages("INBOX")) servidor.control.expungeMessages("INBOX", [m.uid]);
});

const rotina = () => rotinasContabilidade({ IMAP_URL: url }).find((r) => r.chave === "documentos:email")!;
const caixa = () => prisma.attachment.findMany({ where: { ownerType: DONO_CAIXA }, orderBy: { fileName: "asc" } });

describe("Z5: caixa de documentos por e-mail contra servidor IMAP", () => {
  it("anexos PDF e XML da NF-e chegam na caixa e a mensagem fica lida; rodar de novo não duplica", async () => {
    const { uid } = servidor.control.addMessage("INBOX", { raw: mensagem("NF-e 123", [{ nome: "danfe-123.pdf", tipo: "application/pdf", bytes: PDF }, { nome: "nfe-123.xml", tipo: "application/xml", bytes: NFE }]) });
    // Já lida: a rotina não mexe nela.
    const lida = servidor.control.addMessage("INBOX", { raw: mensagem("Antiga", [{ nome: "antiga.pdf", tipo: "application/pdf", bytes: PDF }]), flags: ["\\Seen"] });

    const [r] = await rodarVencidas(new Date("2026-11-16T13:00:00Z"), [rotina()]);
    expect(r).toMatchObject({ chave: "documentos:email", status: "OK", mensagem: "1 mensagem(ns) lida(s), 2 arquivo(s) na caixa de documentos." });

    const arquivos = await caixa();
    expect(arquivos.map((a) => [a.fileName, a.status, a.folder])).toEqual([
      ["danfe-123.pdf", "INBOX", ""],
      ["nfe-123.xml", "INBOX", ""],
    ]);
    expect(arquivos[0].description).toBe("De: Fornecedor Teste <nfe@fornecedor.example> · Assunto: NF-e 123");
    expect(Buffer.from((await lerAnexo(arquivos[0].id))!.bytes).equals(PDF)).toBe(true);
    expect(Buffer.from((await lerAnexo(arquivos[1].id))!.bytes).equals(NFE)).toBe(true);

    expect(servidor.control.getMessage("INBOX", uid).flags).toContain("\\Seen");
    expect(servidor.control.getMessage("INBOX", lida.uid).flags).toEqual(["\\Seen"]);

    const [denovo] = await rodarVencidas(new Date("2026-11-16T13:15:00Z"), [rotina()]);
    expect(denovo).toMatchObject({ status: "OK", mensagem: "0 mensagem(ns) lida(s), 0 arquivo(s) na caixa de documentos." });
    expect(await caixa()).toHaveLength(2);
  });

  it("revisão B1: 3 mensagens, a do meio com nome de 200 caracteres; nenhuma trava a caixa nem duplica", async () => {
    const longo = `${"a".repeat(196)}.pdf`;
    const uids = [
      servidor.control.addMessage("INBOX", { raw: mensagem("Primeira", [{ nome: "primeira.pdf", tipo: "application/pdf", bytes: PDF }]) }).uid,
      servidor.control.addMessage("INBOX", { raw: mensagem("Meio", [{ nome: longo, tipo: "application/pdf", bytes: PDF }]) }).uid,
      servidor.control.addMessage("INBOX", { raw: mensagem("Terceira", [{ nome: "terceira.xml", tipo: "application/xml", bytes: NFE }]) }).uid,
    ];
    const [r] = await rodarVencidas(new Date("2026-11-16T14:00:00Z"), [rotina()]);
    expect(r).toMatchObject({ status: "OK", mensagem: "3 mensagem(ns) lida(s), 3 arquivo(s) na caixa de documentos." });
    for (const uid of uids) expect(servidor.control.getMessage("INBOX", uid).flags).toContain("\\Seen");
    const nomes = (await caixa()).map((a) => a.fileName);
    expect(nomes).toHaveLength(3);
    const doMeio = nomes.find((n) => n.startsWith("aaaa"))!;
    expect(doMeio).toHaveLength(180);
    expect(doMeio.endsWith(".pdf")).toBe(true);
    const [denovo] = await rodarVencidas(new Date("2026-11-16T14:15:00Z"), [rotina()]);
    expect(denovo.mensagem).toBe("0 mensagem(ns) lida(s), 0 arquivo(s) na caixa de documentos.");
    expect(await caixa()).toHaveLength(3);
  });

  it("revisão D2/S1: sem anexo, tipo não aceito e acima de 10 MB ficam lidas, com o motivo no log, sem baixar o grande", async () => {
    const baixadas: string[] = [];
    servidor.script.add({ on: "command", command: "UID FETCH", when: (c) => (/BODY(\.PEEK)?\[\d/i.test(c.data) && baixadas.push(c.data), false), delay: 1 }); // só observa: when devolve false
    const grande = Buffer.alloc(LIMITE_ANEXO + 512 * 1024, 0x41);
    const uids = [
      servidor.control.addMessage("INBOX", { raw: mensagem("Sem anexo", []) }).uid,
      servidor.control.addMessage("INBOX", { raw: mensagem("Executáveis", [{ nome: "virus.exe", tipo: "application/octet-stream", bytes: PDF }, { nome: "pacote.zip", tipo: "application/zip", bytes: PDF }]) }).uid,
      servidor.control.addMessage("INBOX", { raw: mensagem("Grande", [{ nome: "grande.pdf", tipo: "application/pdf", bytes: grande }]) }).uid,
    ];
    const [r] = await rodarVencidas(new Date("2026-11-16T15:00:00Z"), [rotina()]);
    expect(r).toMatchObject({
      status: "OK",
      mensagem: "3 mensagem(ns) lida(s), 0 arquivo(s) na caixa de documentos. Ignorado(s): virus.exe (tipo não aceito), pacote.zip (tipo não aceito), grande.pdf (maior que 10 MB).",
    });
    for (const uid of uids) expect(servidor.control.getMessage("INBOX", uid).flags).toContain("\\Seen");
    expect(await caixa()).toHaveLength(0);
    expect(baixadas.filter((d) => d.includes(` ${uids[2]} `))).toEqual([]); // o grande não foi baixado
  });

  it("revisão D2/B3: falha no meio da mensagem não grava parte dela, não marca lida e entra na rodada seguinte", async () => {
    const uids = [
      servidor.control.addMessage("INBOX", { raw: mensagem("Duas notas", [{ nome: "nota-1.pdf", tipo: "application/pdf", bytes: PDF }, { nome: "nota-2.xml", tipo: "application/xml", bytes: NFE }]) }).uid,
      servidor.control.addMessage("INBOX", { raw: mensagem("Depois", [{ nome: "depois.pdf", tipo: "application/pdf", bytes: PDF }]) }).uid,
    ];
    disco.contagem = 0;
    disco.falharNa = 2; // a 2ª gravação de arquivo falha: no meio da primeira mensagem
    try {
      const [r] = await rodarVencidas(new Date("2026-11-16T16:00:00Z"), [rotina()]);
      expect(r).toMatchObject({ status: "OK", mensagem: "1 mensagem(ns) lida(s), 1 arquivo(s) na caixa de documentos. Com erro: 1 mensagem(ns), nova tentativa na próxima rodada." });
    } finally {
      disco.falharNa = 0;
    }
    expect((await caixa()).map((a) => a.fileName)).toEqual(["depois.pdf"]); // nada da mensagem com falha
    expect(servidor.control.getMessage("INBOX", uids[0]).flags).not.toContain("\\Seen"); // falha operacional: não marca lida
    expect(servidor.control.getMessage("INBOX", uids[1]).flags).toContain("\\Seen");
    expect(await prisma.emailInboxError.findMany()).toMatchObject([{ uid: String(uids[0]), subject: "Duas notas", reason: "Disco cheio (simulado)", attempts: 1, status: "RETRY" }]);
    expect(await errosDaCaixaDeEmail()).toEqual([]); // ainda sem aviso na tela

    const [denovo] = await rodarVencidas(new Date("2026-11-16T16:15:00Z"), [rotina()]);
    expect(denovo.mensagem).toBe("1 mensagem(ns) lida(s), 2 arquivo(s) na caixa de documentos.");
    expect((await caixa()).map((a) => a.fileName)).toEqual(["depois.pdf", "nota-1.pdf", "nota-2.xml"]);
    expect(servidor.control.getMessage("INBOX", uids[0]).flags).toContain("\\Seen");
    expect(await prisma.emailInboxError.count()).toBe(0); // entrou: o registro sai
  });

  it("revisão B3: depois de 3 tentativas com falha a mensagem fica lida e o aviso aparece", async () => {
    const { uid } = servidor.control.addMessage("INBOX", { raw: mensagem("Sempre falha", [{ nome: "nota.pdf", tipo: "application/pdf", bytes: PDF }]) });
    disco.sempre = true;
    try {
      for (const [n, hora] of [[1, "10"], [2, "11"]] as const) {
        const [r] = await rodarVencidas(new Date(`2026-11-17T${hora}:00:00Z`), [rotina()]);
        expect(r.mensagem, `rodada ${n}`).toBe("0 mensagem(ns) lida(s), 0 arquivo(s) na caixa de documentos. Com erro: 1 mensagem(ns), nova tentativa na próxima rodada.");
        expect(servidor.control.getMessage("INBOX", uid).flags).not.toContain("\\Seen");
      }
      const [terceira] = await rodarVencidas(new Date("2026-11-17T12:00:00Z"), [rotina()]);
      expect(terceira.mensagem).toBe("1 mensagem(ns) lida(s), 0 arquivo(s) na caixa de documentos. Não entrou depois de 3 tentativas: 1 mensagem(ns), veja a caixa de documentos.");
    } finally {
      disco.sempre = false;
    }
    expect(servidor.control.getMessage("INBOX", uid).flags).toContain("\\Seen");
    expect(await errosDaCaixaDeEmail()).toMatchObject([{ uid: String(uid), subject: "Sempre falha", attempts: 3, status: "GAVE_UP" }]);
    const [depois] = await rodarVencidas(new Date("2026-11-17T13:00:00Z"), [rotina()]);
    expect(depois.mensagem).toBe("0 mensagem(ns) lida(s), 0 arquivo(s) na caixa de documentos.");
  });

  it("revisão B3: se marcar como lida falha depois de a mensagem entrar, não há aviso nem duplicata", async () => {
    const { uid } = servidor.control.addMessage("INBOX", { raw: mensagem("Entrou", [{ nome: "entrou.pdf", tipo: "application/pdf", bytes: PDF }]) });
    servidor.script.add({ on: "command", command: "UID STORE", send: "$TAG NO Falha simulada ao gravar a flag\r\n", times: 1 });
    const [r] = await rodarVencidas(new Date("2026-11-18T10:00:00Z"), [rotina()]);
    expect(r.mensagem).toBe("0 mensagem(ns) lida(s), 1 arquivo(s) na caixa de documentos. Sem marcar como lida: 1 mensagem(ns), nova tentativa na próxima rodada.");
    expect(servidor.control.getMessage("INBOX", uid).flags).not.toContain("\\Seen");
    expect(await errosDaCaixaDeEmail()).toEqual([]); // ela entrou: nada de "não entrou"
    const [denovo] = await rodarVencidas(new Date("2026-11-18T10:15:00Z"), [rotina()]);
    expect(denovo.mensagem).toBe("1 mensagem(ns) lida(s), 0 arquivo(s) na caixa de documentos.");
    expect((await caixa()).map((a) => a.fileName)).toEqual(["entrou.pdf"]); // sem duplicar
    expect(servidor.control.getMessage("INBOX", uid).flags).toContain("\\Seen");
    expect(await prisma.emailInboxError.count()).toBe(0);
  });

  it("revisão S2: pasta inexistente dá erro na rotina e a conexão é fechada", async () => {
    const errada = url.replace(/\/INBOX$/, "/NaoExiste");
    const r = rotinasContabilidade({ IMAP_URL: errada }).find((x) => x.chave === "documentos:email")!;
    const [res] = await rodarVencidas(new Date("2026-11-16T17:00:00Z"), [r]);
    expect(res.status).toBe("ERRO");
    for (let i = 0; i < 50 && servidor.control.sessions().length; i++) await new Promise((ok) => setTimeout(ok, 20));
    expect(servidor.control.sessions()).toEqual([]);
  });

  it("re-revisão S6: anexo em quoted-printable com mais de 10 MB codificado e 4,5 MB de fato entra", async () => {
    const bytes = Buffer.concat([Buffer.from("%PDF-1.4\n", "latin1"), Buffer.alloc(4_500_000, 0xff)]); // cada 0xFF vira "=FF"
    const { uid } = servidor.control.addMessage("INBOX", { raw: mensagem("QP grande", [{ nome: "grande-qp.pdf", tipo: "application/pdf", bytes, qp: true }]) });
    expect(servidor.control.getMessage("INBOX", uid).size).toBeGreaterThan(LIMITE_ANEXO); // codificado passa de 10 MB
    const [r] = await rodarVencidas(new Date("2026-11-19T10:00:00Z"), [rotina()]);
    expect(r.mensagem).toBe("1 mensagem(ns) lida(s), 1 arquivo(s) na caixa de documentos.");
    const [arquivo] = await caixa();
    expect(arquivo).toMatchObject({ fileName: "grande-qp.pdf", size: bytes.length });
  });

  it("revisão S9: caixa recriada com uid repetido importa a mensagem nova em vez de só marcar", async () => {
    servidor.control.createMailbox("Docs");
    const urlDocs = url.replace(/\/INBOX$/, "/Docs");
    const rotinaDocs = () => rotinasContabilidade({ IMAP_URL: urlDocs }).find((x) => x.chave === "documentos:email")!;
    try {
      // 1ª caixa: a mensagem entra, mas marcar como lida falha (fica o registro IMPORTED do uid 1).
      const velha = servidor.control.addMessage("Docs", { raw: mensagem("Velha", [{ nome: "velha.pdf", tipo: "application/pdf", bytes: PDF }]) });
      servidor.script.add({ on: "command", command: "UID STORE", send: "$TAG NO Falha simulada ao gravar a flag\r\n", times: 1 });
      await rodarVencidas(new Date("2026-11-20T10:00:00Z"), [rotinaDocs()]);
      expect(await prisma.emailInboxError.findMany()).toMatchObject([{ uid: String(velha.uid), status: "IMPORTED" }]);
      // A caixa é apagada e criada de novo: UIDVALIDITY novo, e a mensagem nova recebe o mesmo uid.
      servidor.control.deleteMailbox("Docs");
      servidor.control.createMailbox("Docs");
      const nova = servidor.control.addMessage("Docs", { raw: mensagem("Nova", [{ nome: "nova.pdf", tipo: "application/pdf", bytes: PDF }]) });
      expect(nova.uid).toBe(velha.uid);
      const [r] = await rodarVencidas(new Date("2026-11-20T10:15:00Z"), [rotinaDocs()]);
      expect(r.mensagem).toBe("1 mensagem(ns) lida(s), 1 arquivo(s) na caixa de documentos.");
      expect((await caixa()).map((a) => a.fileName)).toEqual(["nova.pdf", "velha.pdf"]);
      expect(servidor.control.getMessage("Docs", nova.uid).flags).toContain("\\Seen");
    } finally {
      servidor.control.deleteMailbox("Docs");
    }
  });

  it("revisão S10: a mensagem que tinha desistido e entra depois apaga o aviso", async () => {
    const { uid } = servidor.control.addMessage("INBOX", { raw: mensagem("Volta", [{ nome: "volta.pdf", tipo: "application/pdf", bytes: PDF }]) });
    disco.sempre = true;
    try {
      for (const hora of ["10", "11", "12"]) await rodarVencidas(new Date(`2026-11-21T${hora}:00:00Z`), [rotina()]);
    } finally {
      disco.sempre = false;
    }
    expect(await errosDaCaixaDeEmail()).toMatchObject([{ uid: String(uid), status: "GAVE_UP" }]);
    // Alguém marca a mensagem como não lida no e-mail para tentar de novo, e agora o disco funciona.
    servidor.control.setFlags("INBOX", [uid], ["\\Seen"], "remove");
    const [r] = await rodarVencidas(new Date("2026-11-21T13:00:00Z"), [rotina()]);
    expect(r.mensagem).toBe("1 mensagem(ns) lida(s), 1 arquivo(s) na caixa de documentos.");
    expect(await errosDaCaixaDeEmail()).toEqual([]);
    expect(await prisma.emailInboxError.count()).toBe(0);
  });

  it("revisão S11: conexão que cai no meio da rodada aborta sem contar tentativa nas mensagens restantes", async () => {
    const uids = ["Um", "Dois", "Tres"].map((a) => servidor.control.addMessage("INBOX", { raw: mensagem(a, [{ nome: `${a.toLowerCase()}.pdf`, tipo: "application/pdf", bytes: PDF }]) }).uid);
    // O servidor derruba a conexão quando a rotina pede o anexo da 2ª mensagem.
    servidor.script.add({ on: "command", command: "UID FETCH", match: new RegExp(`UID FETCH ${uids[1]} \\(.*BODY\\.PEEK\\[2\\]`, "i"), close: "reset", times: 1 });
    const [r] = await rodarVencidas(new Date("2026-11-22T10:00:00Z"), [rotina()]);
    expect(r.status).toBe("ERRO");
    expect(r.mensagem).toContain("A conexão com o servidor de e-mail caiu no meio da leitura");
    expect(r.mensagem).toContain("1 mensagem(ns) lida(s), 1 arquivo(s) na caixa de documentos.");
    expect(await prisma.emailInboxError.count()).toBe(0); // queda de conexão não é tentativa de nenhuma mensagem
    expect(servidor.control.getMessage("INBOX", uids[0]).flags).toContain("\\Seen");
    for (const uid of uids.slice(1)) expect(servidor.control.getMessage("INBOX", uid).flags).not.toContain("\\Seen");
    const [denovo] = await rodarVencidas(new Date("2026-11-22T10:15:00Z"), [rotina()]);
    expect(denovo).toMatchObject({ status: "OK", mensagem: "2 mensagem(ns) lida(s), 2 arquivo(s) na caixa de documentos." });
    expect((await caixa()).map((a) => a.fileName)).toEqual(["dois.pdf", "tres.pdf", "um.pdf"]);
  });

  it("senha errada: a rotina fica com erro e nada entra na caixa", async () => {
    servidor.control.addMessage("INBOX", { raw: mensagem("NF-e 124", [{ nome: "danfe-124.pdf", tipo: "application/pdf", bytes: PDF }]) });
    const errada = url.replace(encodeURIComponent("s3nh@ teste"), "errada");
    const r = rotinasContabilidade({ IMAP_URL: errada }).find((x) => x.chave === "documentos:email")!;
    const [res] = await rodarVencidas(new Date("2026-11-16T13:30:00Z"), [r]);
    expect(res.status).toBe("ERRO");
    expect(await caixa()).toHaveLength(0);
  });
});
