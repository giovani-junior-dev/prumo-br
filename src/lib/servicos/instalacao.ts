import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { registrar } from "@/lib/auditoria";
import { exigirSenhaForte, gerarHash } from "@/lib/hash-senha";
import { IP_DESCONHECIDO } from "@/lib/endereco";
import { validarCnpj } from "@/lib/contabil/contatos";
import { FUSOS } from "@/lib/contabil/exercicio";
import { trocarFuso } from "@/lib/fuso";
import { lim, senha } from "@/lib/limites";
import { registrarDentroDoLimite } from "@/lib/servicos/limite";
import { semearBase } from "../../../prisma/seed-base";

// Base32 sem 0, O, 1, I para evitar erro de leitura humana.
const ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const JANELA_CODIGO_MS = 15 * 60_000;
const LIMITE_TENTATIVAS_CODIGO = 10;
const VALIDADE_CODIGO_MS = 24 * 60 * 60_000;

export function normalizarCodigo(codigo: string): string {
  return codigo.trim().toUpperCase().replace(/[\s-]/g, "");
}

export function hashCodigo(codigo: string): string {
  return createHash("sha256").update(normalizarCodigo(codigo)).digest("hex");
}

export function compararHashSeguro(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function gerarCodigoTexto(): string {
  const chars: string[] = [];
  for (let i = 0; i < 12; i++) {
    chars.push(ALFABETO[randomInt(0, ALFABETO.length)]);
  }
  const s = chars.join("");
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}

export function urlBaseInstalacao(env: Record<string, string | undefined> = process.env): string {
  const raw = env.APP_URL?.trim() || env.AUTH_URL?.trim().replace(/\/api\/auth\/?$/, "") || `http://localhost:${env.PORT || 3000}`;
  return raw.replace(/\/+$/, "");
}

export function formatarBlocoCodigo(codigo: string, env: Record<string, string | undefined> = process.env): string {
  const base = urlBaseInstalacao(env);
  return [
    "====== Prummo: primeiro acesso ======",
    `Abra ${base}/instalar e use o código: ${codigo}`,
    "(npm run instalacao:codigo mostra um código novo)",
    "====================================",
  ].join("\n");
}

export async function precisaInstalar(): Promise<boolean> {
  return (await prisma.user.count()) === 0;
}

export async function garantirCodigo(): Promise<string | null> {
  if (!(await precisaInstalar())) return null;
  const codigo = gerarCodigoTexto();
  await prisma.instalacao.upsert({
    where: { id: "unica" },
    update: { codigoHash: hashCodigo(codigo), criadoEm: new Date(), usadoEm: null },
    create: { id: "unica", codigoHash: hashCodigo(codigo) },
  });
  return codigo;
}

export async function regenerarCodigo(): Promise<string | null> {
  return garantirCodigo();
}

export type ResultadoCodigo = "ok" | "invalido" | "vencido";

export async function conferirCodigo(codigo: string, ip = "local"): Promise<ResultadoCodigo> {
  // Sem proxy confiável (IP desconhecido) não há chave de limite: o código tem 60 bits e vence em 24 h.
  if (ip !== IP_DESCONHECIDO) {
    const hit = await registrarDentroDoLimite(`instalacao:${ip}`, JANELA_CODIGO_MS, LIMITE_TENTATIVAS_CODIGO);
    if (!hit) throw new Error("Muitas tentativas. Espere 15 minutos.");
  }

  const inst = await prisma.instalacao.findUnique({ where: { id: "unica" } });
  if (!inst || inst.usadoEm || !inst.codigoHash) return "invalido";
  if (inst.criadoEm.getTime() + VALIDADE_CODIGO_MS < Date.now()) return "vencido";
  return compararHashSeguro(inst.codigoHash, hashCodigo(codigo)) ? "ok" : "invalido";
}

export async function imprimirCodigoSePrecisar(): Promise<void> {
  if (!(await precisaInstalar())) return;
  const codigo = await garantirCodigo();
  if (codigo) console.log(formatarBlocoCodigo(codigo));
}

const FUSOS_VALIDOS = new Set(FUSOS.map((f) => f.id));

export const esquemaInstalacao = z
  .object({
    name: z.string().trim().min(2, "Informe o nome fantasia.").max(...lim("nome", "Nome fantasia")),
    legalName: z.string().trim().min(2, "Informe a razão social.").max(...lim("nome", "Razão social")),
    cnpj: z
      .string()
      .trim()
      .min(1, "Informe o CNPJ.")
      .max(...lim("documento", "CNPJ"))
      .refine((v) => validarCnpj(v), "CNPJ inválido."),
    email: z.string().trim().toLowerCase().max(...lim("email", "E-mail")).email("E-mail da empresa inválido."),
    phone: z.string().trim().min(4, "Informe o telefone.").max(...lim("telefone", "Telefone")),
    address: z.string().trim().min(3, "Informe o endereço.").max(...lim("endereco", "Endereço")),
    city: z.string().trim().min(2, "Informe a cidade.").max(...lim("cidade", "Cidade")),
    state: z
      .string()
      .trim()
      .toUpperCase()
      .length(2, "Informe a UF com 2 letras.")
      .regex(/^[A-Z]{2}$/, "UF inválida."),
    zip: z.string().trim().min(8, "Informe o CEP.").max(...lim("cep", "CEP")),
    timezone: z
      .string()
      .trim()
      .max(...lim("nomeCurto", "Fuso horário"))
      .default("America/Sao_Paulo")
      .refine((v) => FUSOS_VALIDOS.has(v), "Fuso horário inválido."),
    fiscalYearStart: z.coerce.number().int().min(1, "Mês inválido.").max(12, "Mês inválido.").default(1),
    adminNome: z.string().trim().min(2, "Informe o nome do administrador.").max(...lim("nome", "Nome")),
    adminEmail: z.string().trim().toLowerCase().max(...lim("email", "E-mail")).email("E-mail do administrador inválido."),
    adminSenha: senha(),
    adminConfirmarSenha: z.string().max(...lim("senha", "Confirmar senha")),
  })
  .refine((d) => d.adminSenha === d.adminConfirmarSenha, {
    message: "As senhas não conferem.",
    path: ["adminConfirmarSenha"],
  });

export type DadosInstalacao = z.input<typeof esquemaInstalacao>;

export async function instalar(dados: DadosInstalacao): Promise<{ userId: string }> {
  const parsed = esquemaInstalacao.parse(dados);
  await exigirSenhaForte(parsed.adminSenha, { email: parsed.adminEmail, empresa: parsed.name });
  const passwordHash = await gerarHash(parsed.adminSenha);
  const agora = new Date();

  const resultado = await prisma.$transaction(async (tx) => {
    if ((await tx.user.count()) > 0) {
      throw new Error("Instalação já concluída.");
    }

    const company = await tx.company.create({
      data: {
        id: "empresa",
        name: parsed.name,
        legalName: parsed.legalName,
        cnpj: parsed.cnpj,
        email: parsed.email,
        phone: parsed.phone,
        address: parsed.address,
        city: parsed.city,
        state: parsed.state,
        zip: parsed.zip,
        timezone: parsed.timezone,
        fiscalYearStart: parsed.fiscalYearStart,
        demo: false,
      },
    });

    await semearBase(tx);

    const user = await tx.user.create({
      data: {
        name: parsed.adminNome,
        email: parsed.adminEmail,
        passwordHash,
        role: "ADMIN",
        active: true,
      },
    });

    await tx.instalacao.upsert({
      where: { id: "unica" },
      update: { usadoEm: agora },
      create: { id: "unica", codigoHash: "", usadoEm: agora },
    });

    await registrar(tx, {
      entity: "Instalacao",
      entityId: "unica",
      action: "CREATE",
      summary: "Instalação concluída",
      after: { companyId: company.id, adminId: user.id, adminEmail: user.email },
    });

    return { userId: user.id };
  });

  trocarFuso(parsed.timezone);
  return resultado;
}
