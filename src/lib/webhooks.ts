// Webhooks (spec 03, S15): eventos do sistema avisados a outros sistemas por HTTP POST.
// Os eventos saem da auditoria (registrar → dispararEventos), na mesma transação da alteração;
// a rotina webhooks:enviar da agenda manda as entregas com X-Prumo-Assinatura (HMAC-SHA256 do corpo
// com o segredo do webhook) e tenta até 3 vezes.
import { createHmac } from "node:crypto";
import http from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { prisma, type Tx } from "@/lib/db";
import type { Registro } from "@/lib/auditoria";
import { CAMPOS_CIFRADOS } from "@/lib/cofre";
import { exigirDestinoPublico, resolverDns, type Resolver } from "@/lib/rede";

export const EVENTOS = {
  "documento.aprovado": "Documento aprovado",
  "documento.pago": "Documento pago",
  "documento.anulado": "Documento anulado",
  "pagamento.registrado": "Pagamento registrado",
  "contato.criado": "Contato criado",
} as const;
export type Evento = keyof typeof EVENTOS;

export const CABECALHO_ASSINATURA = "X-Prumo-Assinatura";
export const TENTATIVAS = 3;
/** Espera antes da 2ª e da 3ª tentativa. */
const ESPERA_MS = [5 * 60_000, 30 * 60_000];

/** Valor do cabeçalho de assinatura: "sha256=" + HMAC-SHA256 do corpo, em hexadecimal. */
export function assinar(corpo: string, segredo: string): string {
  return `sha256=${createHmac("sha256", segredo).update(corpo).digest("hex")}`;
}

/** Token do cabeçalho "Authorization: Bearer <token>", ou null. */
export function lerBearer(cabecalho: string | null | undefined): string | null {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(cabecalho ?? "");
  return m ? m[1] : null;
}

type Foto = Record<string, unknown> | null | undefined;
const status = (f: Foto) => (f ? (f.status as string | undefined) : undefined);

/** Eventos que uma linha de auditoria representa (documento.pago depende do banco: ver dispararEventos). */
export function eventosDe(r: Registro): Evento[] {
  const antes = r.before as Foto;
  const depois = r.after as Foto;
  if (r.entity === "Contact" && r.action === "CREATE") return ["contato.criado"];
  if (r.entity === "Payment" && r.action === "CREATE") return ["pagamento.registrado"];
  if (r.entity === "Document") {
    if (r.action === "VOID") return ["documento.anulado"];
    if (status(depois) === "AUTHORISED" && status(antes) !== "AUTHORISED") return ["documento.aprovado"];
  }
  return [];
}

const resumoDocumento = (d: Record<string, unknown>) => {
  const { id, type, number, status, contactId, currency, total, amountPaid, amountDue, issueDate, dueDate } = d;
  return { id, type, number, status, contactId, currency, total, amountPaid, amountDue, issueDate, dueDate };
};

const CAMPOS_RESUMO_CONTATO = ["id", "name", "email", "isCustomer", "isSupplier", "createdAt"] as const;

/** B1 (spec correcoes-bughunter): payload de contato.criado, sem nenhum dado do cofre. */
export const resumoContato = (c: Record<string, unknown>) => {
  const resumo: Record<string, unknown> = {};
  for (const k of CAMPOS_RESUMO_CONTATO) if (k in c) resumo[k] = c[k];
  return resumo;
};

/**
 * B1: `dados` do evento. Document vira resumoDocumento; Contact, resumoContato; qualquer outro
 * modelo de CAMPOS_CIFRADOS sai sem os campos cifrados; fora da lista, sai como está.
 */
export function dadosDoEvento(entity: string, foto: Record<string, unknown>): unknown {
  if (entity === "Document") return resumoDocumento(foto);
  if (entity === "Contact") return resumoContato(foto);
  const campos = CAMPOS_CIFRADOS[entity as keyof typeof CAMPOS_CIFRADOS] as readonly string[] | undefined;
  if (!campos) return foto;
  const copia: Record<string, unknown> = { ...foto };
  for (const campo of campos) delete copia[campo];
  return copia;
}

/** Cria as entregas dos eventos da linha de auditoria para os webhooks ativos que os assinam. */
export async function dispararEventos(tx: Tx, r: Registro) {
  const eventos: { evento: Evento; dados: unknown }[] = eventosDe(r).map((evento) => ({
    evento,
    dados: dadosDoEvento(r.entity, (r.after ?? r.before) as Record<string, unknown>),
  }));
  if (r.entity === "Payment" && r.action === "CREATE") {
    const docId = (r.after as Foto)?.documentId as string | undefined;
    const doc = docId ? await tx.document.findUnique({ where: { id: docId } }) : null;
    if (doc?.status === "PAID") eventos.push({ evento: "documento.pago", dados: resumoDocumento(doc) });
  }
  if (!eventos.length) return;
  const ganchos = await tx.webhook.findMany({ where: { active: true } });
  const em = new Date().toISOString();
  for (const g of ganchos) {
    const assinados = JSON.parse(g.events || "[]") as string[];
    for (const e of eventos) {
      if (!assinados.includes(e.evento)) continue;
      await tx.webhookDelivery.create({ data: { webhookId: g.id, event: e.evento, payload: JSON.stringify({ evento: e.evento, em, dados: e.dados }) } });
    }
  }
}

/** Faz o POST; `ip` é o endereço já validado do host (null com WEBHOOK_PERMITIR_PRIVADO=1). */
export type Enviar = (url: string, init: RequestInit, ip: string | null) => Promise<Response>;

/**
 * POST pelo node:http(s), conectado no IP já validado (o host continua no Host e no SNI do TLS, sem
 * nova consulta ao DNS) e sem seguir redirecionamento (R5).
 */
export const enviarNoIp: Enviar = (url, init, ip) =>
  new Promise((resolve, reject) => {
    const u = new URL(url);
    const lookup: LookupFunction | undefined = ip
      ? (_host, opcoes, cb) => (opcoes.all ? cb(null, [{ address: ip, family: isIP(ip) }]) : cb(null, ip, isIP(ip)))
      : undefined;
    const req = (u.protocol === "https:" ? https : http).request(u, { method: init.method, headers: init.headers as Record<string, string>, signal: init.signal ?? undefined, lookup }, (res) => {
      res.resume();
      resolve(new Response(null, { status: res.statusCode! }));
    });
    req.on("error", reject);
    req.end(init.body as string);
  });

/**
 * Manda as entregas pendentes. 2xx = enviada; destino na rede interna, redirecionamento (3xx, nunca
 * seguido), outra resposta ou erro de rede conta uma tentativa.
 */
export async function enviarWebhooks(agora: Date = new Date(), enviar: Enviar = enviarNoIp, resolver: Resolver = resolverDns) {
  const fila = await prisma.webhookDelivery.findMany({
    where: { status: "PENDING", nextAttemptAt: { lte: agora } },
    include: { webhook: true },
    orderBy: { createdAt: "asc" },
    take: 50,
  });
  let enviados = 0;
  let falhas = 0;
  for (const d of fila) {
    let erro = "";
    try {
      const ip = await exigirDestinoPublico(d.webhook.url, resolver); // confere de novo, com o DNS de agora
      const r = await enviar(d.webhook.url, {
        method: "POST",
        redirect: "manual",
        headers: { "Content-Type": "application/json", "User-Agent": "Prumo-Webhooks/1", "X-Prumo-Evento": d.event, [CABECALHO_ASSINATURA]: assinar(d.payload, d.webhook.secret) },
        body: d.payload,
        signal: AbortSignal.timeout(10_000),
      }, ip);
      if (r.status >= 300 && r.status < 400) erro = `Resposta ${r.status}: redirecionamento não é seguido; cadastre a URL final.`;
      else if (!r.ok) erro = `Resposta ${r.status}`;
    } catch (e) {
      erro = e instanceof Error ? e.message : String(e);
    }
    const attempts = d.attempts + 1;
    if (!erro) {
      enviados++;
      await prisma.webhookDelivery.update({ where: { id: d.id }, data: { status: "SENT", attempts, sentAt: agora, lastError: "" } });
    } else {
      falhas++;
      const desiste = attempts >= TENTATIVAS;
      await prisma.webhookDelivery.update({
        where: { id: d.id },
        data: { attempts, lastError: erro.slice(0, 500), status: desiste ? "FAILED" : "PENDING", nextAttemptAt: new Date(agora.getTime() + (ESPERA_MS[attempts - 1] ?? 0)) },
      });
    }
  }
  return { enviados, falhas };
}
