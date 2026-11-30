// Configuração do servidor pela tela (spec configuracao-servidor): provedor de envio e endereço
// do sistema. Precedência do envio: SMTP_URL no .env vale mais que a tela; sem ele, vale a linha
// única ConfigServidor (ausente = DESLIGADO). smtpUrl e apiChave ficam cifrados no banco (cofre).
// Não importa @/lib/email: o enviador vive em @/lib/email/enviador, para não fechar o ciclo.
import { prisma } from "@/lib/db";
import { registrar } from "@/lib/auditoria";
import { comUsuario } from "@/lib/contexto";
import { enderecoBase, type Env } from "@/lib/endereco";
import { PROVEDORES, type ConfigEnvio, type Provedor } from "@/lib/email/enviador";

export type OrigemEnvio = "env" | "tela";

const SMTP_OK = /^smtps?:\/\//;
const HOST_LOCAL = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

async function linhaConfig() {
  return prisma.configServidor.findUnique({ where: { id: "unica" } });
}

/** Configuração efetiva do envio: SMTP_URL do ambiente vence; senão, a configuração da tela. */
export async function configEnvioEfetiva(env: Env = process.env): Promise<ConfigEnvio & { origem: OrigemEnvio }> {
  if (env.SMTP_URL) return { provedor: "SMTP", smtpUrl: env.SMTP_URL, apiUrl: "", apiChave: "", caixaId: "", caixaEndereco: "", origem: "env" };
  const linha = await linhaConfig();
  const mailflare = (linha?.emailProvedor ?? "DESLIGADO") === "MAILFLARE";
  return {
    provedor: (linha?.emailProvedor ?? "DESLIGADO") as Provedor,
    smtpUrl: linha?.smtpUrl ?? "",
    apiUrl: linha?.apiUrl ?? "",
    apiChave: linha?.apiChave ?? "",
    caixaId: mailflare ? (linha?.apiCaixaId ?? "") : "",
    caixaEndereco: mailflare ? (linha?.apiCaixaEndereco ?? "") : "",
    origem: "tela",
  };
}

export async function estadoEnvio(env: Env = process.env): Promise<{ ligado: boolean; origem: OrigemEnvio; provedor: Provedor }> {
  const cfg = await configEnvioEfetiva(env);
  return { ligado: cfg.provedor !== "DESLIGADO", origem: cfg.origem, provedor: cfg.provedor };
}

/** Remetente efetivo: com Mailflare e caixa configurada, os e-mails saem da caixa; senão, da empresa. */
export async function remetenteEfetivo(): Promise<string> {
  const cfg = await configEnvioEfetiva();
  if (cfg.provedor === "MAILFLARE" && cfg.caixaEndereco) return cfg.caixaEndereco;
  const empresa = await prisma.company.findFirst();
  return empresa?.emailFrom || empresa?.email || "";
}

/** O que a tela mostra: rótulos "salvo/não salvo" para os campos do cofre; nada do valor. */
export async function lerConfigTela(): Promise<{
  provedor: Provedor;
  smtpSalvo: boolean;
  apiUrl: string;
  chaveSalva: boolean;
  appUrl: string;
  caixaId: string;
  caixaEndereco: string;
  remetente: string;
}> {
  const [linha, remetente] = await Promise.all([linhaConfig(), remetenteEfetivo()]);
  return {
    provedor: (linha?.emailProvedor ?? "DESLIGADO") as Provedor,
    smtpSalvo: !!linha?.smtpUrl,
    apiUrl: linha?.apiUrl ?? "",
    chaveSalva: !!linha?.apiChave,
    appUrl: linha?.appUrl ?? "",
    caixaId: linha?.apiCaixaId ?? "",
    caixaEndereco: linha?.apiCaixaEndereco ?? "",
    remetente,
  };
}

/** Valida e grava a configuração do envio; smtpUrl/apiChave vazios mantêm o valor salvo. */
export async function salvarConfigEnvio(
  input: { provedor: string; smtpUrl?: string; apiUrl?: string; apiChave?: string; apiCaixaId?: string; apiCaixaEndereco?: string },
  autor: { id: string; name: string },
): Promise<void> {
  if (!PROVEDORES.includes(input.provedor as Provedor)) throw new Error("Escolha o servidor de envio.");
  const provedor = input.provedor as Provedor;
  const linha = await linhaConfig();
  const smtpNovo = input.smtpUrl?.trim() ?? "";
  const smtpSalvo = linha?.smtpUrl ?? "";
  const chaveNova = input.apiChave?.trim() ?? "";
  const chaveSalva = linha?.apiChave ?? "";
  const caixaIdNova = input.apiCaixaId?.trim() ?? "";
  const caixaEnderecoNova = input.apiCaixaEndereco?.trim() ?? "";
  if (provedor === "SMTP") {
    const smtp = smtpNovo || smtpSalvo;
    if (!smtp || !SMTP_OK.test(smtp)) throw new Error("Informe o endereço SMTP (smtp://usuario:senha@servidor:587).");
  }
  if (provedor === "RESEND" || provedor === "BREVO" || provedor === "MAILFLARE") {
    if (!chaveNova && !chaveSalva) throw new Error("Informe a chave da API.");
  }
  if (provedor === "MAILFLARE") {
    const apiUrl = (input.apiUrl?.trim() ?? "") || linha?.apiUrl || "";
    let url: URL | null = null;
    try {
      url = new URL(apiUrl);
    } catch {
      url = null;
    }
    // https:// sempre; http:// só para localhost e 127.0.0.1 (teste local do Mailflare)
    const valido = !!url && (url.protocol === "https:" || (url.protocol === "http:" && HOST_LOCAL.has(url.hostname)));
    if (!valido) throw new Error("Informe o endereço da API do Mailflare (https://...).");
    // Caixa de envio do Mailflare (spec mailflare-caixa): obrigatória no próprio envio do
    // formulário (o campo vem preenchido com o valor salvo); grava exatamente o que foi validado.
    if (!/^mbx_[A-Za-z0-9_-]{4,}$/.test(caixaIdNova)) throw new Error("Informe o ID da caixa do Mailflare (mbx_...).");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(caixaEnderecoNova)) throw new Error("Informe o endereço da caixa do Mailflare.");
  }
  const antes = linha ?? null;
  const depois = await prisma.configServidor.upsert({
    where: { id: "unica" },
    create: {
      id: "unica",
      emailProvedor: provedor,
      smtpUrl: smtpNovo,
      apiUrl: input.apiUrl?.trim() ?? "",
      apiChave: chaveNova,
      apiCaixaId: caixaIdNova,
      apiCaixaEndereco: caixaEnderecoNova,
    },
    update: {
      emailProvedor: provedor,
      ...(smtpNovo ? { smtpUrl: smtpNovo } : {}),
      ...(input.apiUrl !== undefined ? { apiUrl: input.apiUrl.trim() } : {}),
      ...(chaveNova ? { apiChave: chaveNova } : {}),
      ...(provedor === "MAILFLARE"
        ? { apiCaixaId: caixaIdNova, apiCaixaEndereco: caixaEnderecoNova }
        : {
            ...(caixaIdNova ? { apiCaixaId: caixaIdNova } : {}),
            ...(caixaEnderecoNova ? { apiCaixaEndereco: caixaEnderecoNova } : {}),
          }),
    },
  });
  await comUsuario({ id: autor.id, name: autor.name, role: "ADMIN" }, () =>
    registrar(prisma, { entity: "ConfigServidor", entityId: "unica", action: "UPDATE", before: antes, after: depois, summary: "Servidor de envio" }),
  );
}

/** Endereço usado nos links de e-mail: o confirmado na tela, ou o do .env (enderecoBase). */
export async function enderecoDoSistema(env: Env = process.env): Promise<string> {
  const linha = await linhaConfig();
  return linha?.appUrl || enderecoBase(env);
}

export async function estadoEndereco(env: Env = process.env): Promise<{ url: string | null; origem: "tela" | "env" | "padrao"; aviso: boolean }> {
  const linha = await linhaConfig();
  if (linha?.appUrl) return { url: linha.appUrl, origem: "tela", aviso: hostLocal(linha.appUrl) };
  if (env.APP_URL || env.AUTH_URL) {
    try {
      const url = enderecoBase(env);
      return { url, origem: "env", aviso: hostLocal(url) };
    } catch {
      // AUTH_URL malformado em produção etc.: sem endereço, cai para o padrão
    }
  }
  // Sem APP_URL/AUTH_URL: produção não tem link para inventar; fora dela, o localhost da PORT.
  if (env.NODE_ENV === "production") return { url: null, origem: "padrao", aviso: true };
  return { url: `http://localhost:${env.PORT ?? 3000}`, origem: "padrao", aviso: true };
}

const hostLocal = (url: string) => {
  try {
    return HOST_LOCAL.has(new URL(url).hostname) || new URL(url).hostname === "::1";
  } catch {
    return false;
  }
};

/** Confirma o endereço do sistema: só http/https, gravado como origem (sem caminho). */
export async function salvarEndereco(url: string, autor: { id: string; name: string }): Promise<string> {
  let origem: string;
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error();
    origem = u.origin;
  } catch {
    throw new Error("Informe o endereço completo, por exemplo https://financeiro.suaempresa.com.br.");
  }
  const antes = await linhaConfig();
  const depois = await prisma.configServidor.upsert({
    where: { id: "unica" },
    create: { id: "unica", appUrl: origem },
    update: { appUrl: origem },
  });
  await comUsuario({ id: autor.id, name: autor.name, role: "ADMIN" }, () =>
    registrar(prisma, { entity: "ConfigServidor", entityId: "unica", action: "UPDATE", before: antes, after: depois, summary: "Endereço do sistema" }),
  );
  return origem;
}
