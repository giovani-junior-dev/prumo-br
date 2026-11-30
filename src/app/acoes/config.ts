"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { COTACAO_MAXIMA, ERRO_COTACAO } from "@/lib/contabil/cambio";
import { prisma } from "@/lib/db";
import { acao, type ActionState } from "@/lib/acao";
import { registrar } from "@/lib/auditoria";
import { conferirSenha, exigirSenhaForte, gerarHash } from "@/lib/hash-senha";
import { semSenha } from "@/lib/servicos/usuarios";
import { exigirOutroAdmin, NOVA_SESSAO, papelSchema } from "@/lib/servicos/usuarios";
import { validarCnpj } from "@/lib/contabil/contatos";
import { municipioValido } from "@/lib/fiscal/ibge";
import { lim, senha } from "@/lib/limites";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const ok = (msg: string): ActionState => {
  revalidatePath("/", "layout");
  return { ok: msg };
};

export const salvarEmpresa = acao("ADMIN", async (fd) => {
  // spec 13 (v11.0): CNPJ numérico ou alfanumérico, conferido pelos dígitos verificadores quando muda
  const atual = await prisma.company.findFirst({ select: { cnpj: true } });
  const cnpj = s(fd, "cnpj").toUpperCase();
  if (cnpj !== (atual?.cnpj ?? "").toUpperCase() && !validarCnpj(cnpj)) return { error: "CNPJ inválido: confira os dígitos verificadores (o CNPJ alfanumérico, como 12.ABC.345/01DE-35, também vale)." };
  const municipioIbge = s(fd, "municipioIbge");
  if (municipioIbge && !municipioValido(municipioIbge)) return { error: "Município IBGE inválido (7 dígitos)." };
  const data = {
    name: z.string().max(...lim("nome", "Nome")).min(2, "Informe o nome fantasia.").parse(s(fd, "name")),
    legalName: z.string().max(...lim("nome", "Razão social")).min(2, "Informe a razão social.").parse(s(fd, "legalName")),
    cnpj: z.string().max(...lim("documento", "CNPJ")).min(14, "Informe o CNPJ.").parse(cnpj),
    email: z.string().max(...lim("email", "E-mail")).email("E-mail inválido.").parse(s(fd, "email")),
    phone: s(fd, "phone"),
    address: s(fd, "address"),
    city: s(fd, "city"),
    state: s(fd, "state").toUpperCase(),
    zip: s(fd, "zip"),
    municipioIbge,
  };
  await prisma.$transaction(async (tx) => {
    const before = await tx.company.findUniqueOrThrow({ where: { id: "empresa" } });
    const after = await tx.company.update({ where: { id: "empresa" }, data });
    const chaves = Object.keys(data) as (keyof typeof data)[];
    await registrar(tx, {
      entity: "Company",
      entityId: "empresa",
      action: "UPDATE",
      before: Object.fromEntries(chaves.map((k) => [k, before[k]])),
      after: Object.fromEntries(chaves.map((k) => [k, after[k]])),
    });
  });
  return ok("Dados da empresa salvos.");
});

export const salvarModelo = acao("ADMIN", async (fd) => {
  const data = {
    // spec 05: cor, rodapé e instruções de pagamento foram para os temas (/configuracoes/temas)
    invoiceTerms: z.coerce.number().int().min(0).max(180).parse(s(fd, "invoiceTerms")),
    defaultTaxMode: z.enum(["EXCLUSIVE", "INCLUSIVE", "NONE"]).parse(s(fd, "defaultTaxMode")),
  };
  await prisma.$transaction(async (tx) => {
    const before = await tx.company.findUniqueOrThrow({ where: { id: "empresa" } });
    const after = await tx.company.update({ where: { id: "empresa" }, data });
    await registrar(tx, { entity: "Company", entityId: "empresa", action: "UPDATE", before: { invoiceTerms: before.invoiceTerms, defaultTaxMode: before.defaultTaxMode }, after: { invoiceTerms: after.invoiceTerms, defaultTaxMode: after.defaultTaxMode } });
    for (const type of ["INVOICE", "CREDIT_NOTE", "QUOTE", "PURCHASE_ORDER", "BILL"]) {
      const prefix = s(fd, `prefix_${type}`).toUpperCase();
      if (prefix) await tx.sequence.update({ where: { type }, data: { prefix: z.string().regex(/^[A-Z]{1,6}$/, "Prefixo só com letras (até 6).").parse(prefix) } });
    }
  });
  return ok("Modelo de fatura salvo.");
});

export const criarUsuario = acao("ADMIN", async (fd) => {
  const data = z
    .object({
      name: z.string().max(...lim("nome", "Nome")).min(2, "Informe o nome."),
      email: z.string().max(...lim("email", "E-mail")).email("E-mail inválido."),
      password: senha(),
      role: z.enum(["ADMIN", "FINANCEIRO", "LEITURA"]),
    })
    // Item 7: senha sem trim() — espaços no fim podem fazer parte da senha escolhida.
    .parse({ name: s(fd, "name"), email: s(fd, "email").toLowerCase(), password: String(fd.get("password") ?? ""), role: s(fd, "role") });
  if (await prisma.user.findUnique({ where: { email: data.email } })) return { error: "Já existe um usuário com este e-mail." };
  await exigirSenhaForte(data.password, { email: data.email });
  const passwordHash = await gerarHash(data.password);
  await prisma.$transaction(async (tx) => {
    const u = await tx.user.create({ data: { name: data.name, email: data.email, role: data.role, passwordHash } });
    await registrar(tx, { entity: "User", entityId: u.id, action: "CREATE", after: semSenha(u) });
  });
  return ok("Usuário criado.");
});

export const alterarUsuario = acao("ADMIN", async (fd, me) => {
  const id = s(fd, "id");
  const op = s(fd, "op");
  if (id === me.id && op !== "senha") return { error: "Você não pode alterar o próprio acesso." };
  if (op === "papel" || op === "ativo") {
    await prisma.$transaction(async (tx) => {
      const u = await tx.user.findUniqueOrThrow({ where: { id } });
      const depois = op === "papel" ? { role: papelSchema.parse(s(fd, "role")), active: u.active } : { role: u.role, active: !u.active };
      await exigirOutroAdmin(tx, u, depois);
      const after = await tx.user.update({ where: { id }, data: { ...depois, ...NOVA_SESSAO } });
      await registrar(tx, { entity: "User", entityId: id, action: "UPDATE", before: semSenha(u), after: semSenha(after) });
    });
  }
  if (op === "senha") {
    const alvo = await prisma.user.findUniqueOrThrow({ where: { id } });
    // Item 8: a senha do próprio admin exige conferência da atual (o hash falso do bcrypt também passa por conferirSenha).
    if (id === me.id) {
      const current = String(fd.get("current") ?? "");
      if (!current || !(await conferirSenha(current, alvo.passwordHash))) throw new Error("A senha atual não confere.");
    }
    const pw = senha().parse(String(fd.get("password") ?? ""));
    await exigirSenhaForte(pw, { email: alvo.email });
    const passwordHash = await gerarHash(pw);
    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { passwordHash, ...NOVA_SESSAO } });
      await registrar(tx, { entity: "User", entityId: id, action: "UPDATE", summary: id === me.id ? "Senha trocada pelo próprio usuário" : "Senha redefinida pelo administrador" });
    });
  }
  return ok("Usuário atualizado.");
});

/** Spec 13 (M2): as alíquotas técnicas do crédito da NF-e (CREDITO_NFE_*) não mudam nem são arquivadas. */
async function exigirAliquotaComum(id: string) {
  const r = await prisma.taxRate.findUnique({ where: { id }, select: { systemKey: true } });
  if (r?.systemKey) throw new Error("A alíquota técnica do crédito da NF-e não pode ser editada nem arquivada.");
}

/** Componentes no formato "ISS 5; PIS 0,65; COFINS 3". */
export const salvarAliquota = acao("ADMIN", async (fd) => {
  const name = z.string().max(...lim("nome", "Nome")).min(2, "Informe o nome.").parse(s(fd, "name"));
  const kind = z.enum(["SALES", "PURCHASES", "EXEMPT"]).parse(s(fd, "kind"));
  const comps = s(fd, "components")
    .split(";")
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => {
      const m = /^(.+?)\s+(\d+(?:[.,]\d+)?)\s*%?$/.exec(x);
      if (!m) throw new Error(`Componente inválido: "${x}". Use "Nome 5,5".`);
      return { name: m[1].trim(), rate: Number(m[2].replace(",", ".")) };
    });
  const id = s(fd, "id");
  if (id) {
    await exigirAliquotaComum(id);
    await prisma.$transaction(async (tx) => {
      const antes = await tx.taxRate.findUniqueOrThrow({ where: { id }, include: { components: true } });
      await tx.taxComponent.deleteMany({ where: { taxRateId: id } });
      await tx.taxRate.update({ where: { id }, data: { name, kind, components: { create: comps } } });
      await registrar(tx, { entity: "TaxRate", entityId: id, action: "UPDATE", before: { name: antes.name, kind: antes.kind, components: antes.components.map((c) => ({ name: c.name, rate: c.rate })) }, after: { name, kind, components: comps } });
    });
  } else {
    await prisma.$transaction(async (tx) => {
      const r = await tx.taxRate.create({ data: { name, kind, components: { create: comps } } });
      await registrar(tx, { entity: "TaxRate", entityId: r.id, action: "CREATE", after: { name, kind, components: comps } });
    });
  }
  return ok("Alíquota salva.");
});

export const arquivarAliquota = acao("ADMIN", async (fd) => {
  const r = await prisma.taxRate.findUniqueOrThrow({ where: { id: s(fd, "id") } });
  await exigirAliquotaComum(r.id);
  await prisma.$transaction(async (tx) => {
    await tx.taxRate.update({ where: { id: r.id }, data: { archived: !r.archived } });
    await registrar(tx, { entity: "TaxRate", entityId: r.id, action: "ARCHIVE", before: { archived: r.archived }, after: { archived: !r.archived } });
  });
  return ok(r.archived ? "Alíquota reativada." : "Alíquota arquivada.");
});

export const salvarMoeda = acao("ADMIN", async (fd) => {
  const code = z.string().regex(/^[A-Z]{3}$/, "Código ISO de 3 letras.").parse(s(fd, "code").toUpperCase());
  if (code === "BRL" && fd.get("enabled") !== "on") return { error: "O real é a moeda base e não pode ser desativado." };
  const data = {
    name: z.string().max(...lim("nome", "Nome")).min(2, "Informe o nome.").parse(s(fd, "name")),
    symbol: s(fd, "symbol") || code,
    rate: code === "BRL" ? 1 : z.coerce.number().positive(ERRO_COTACAO).max(COTACAO_MAXIMA, ERRO_COTACAO).parse(s(fd, "rate").replace(",", ".")),
    enabled: fd.get("enabled") === "on",
  };
  const existe = await prisma.currency.findUnique({ where: { code } });
  await prisma.$transaction(async (tx) => {
    await tx.currency.upsert({ where: { code }, update: data, create: { code, ...data } });
    await registrar(tx, {
      entity: "Currency",
      entityId: code,
      action: existe ? "UPDATE" : "CREATE",
      before: existe ? { name: existe.name, symbol: existe.symbol, rate: existe.rate, enabled: existe.enabled } : undefined,
      after: data,
    });
  });
  return ok("Moeda salva.");
});
