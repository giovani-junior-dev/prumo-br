// Serviço de emissão de NFS-e (spec nfse-emissao): configuração, montagem da DPS (com IBS/CBS da D5),
// emissão, consulta, cancelamento, anexos (XML/PDF) e rotina de acompanhamento.
import { prisma } from "@/lib/db";
import { registrar } from "@/lib/auditoria";
import { comUsuario, usuarioAtual } from "@/lib/contexto";
import { apagarAnexo, lerAnexo, salvarAnexo } from "@/lib/anexos";
import { criarFocus } from "./focus";
import { criarAsaasNfse } from "./asaas-nfse";
import { gerarDanfse, urlDanfse } from "./danfse";
import { ErroNota, type Dps, type ProvedorNota, type SituacaoNota, type StatusNota } from "./provedor";

const ID_UNICO = "unica";
const TRINTA_SEGUNDOS_MS = 30_000;
const LIMITE_CONSULTAR_POR_RODADA = 20;

export type ProvedorNotaTipo = "NENHUM" | "FOCUS" | "ASAAS";
export type AmbienteNota = "HOMOLOGACAO" | "PRODUCAO";

function normalizarProvedor(v: string): ProvedorNotaTipo {
  if (v === "FOCUS" || v === "ASAAS") return v;
  return "NENHUM";
}

function normalizarAmbiente(v: string): AmbienteNota {
  return v === "PRODUCAO" ? "PRODUCAO" : "HOMOLOGACAO";
}

function mensagemErro(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function parseJsonSeguro(texto: string): unknown {
  if (!texto) return null;
  try {
    return JSON.parse(texto);
  } catch {
    return null;
  }
}

/** Lê a configuração pública de NFS-e (sem expor o token da Focus). */
export async function lerConfigNota(): Promise<{
  provedor: ProvedorNotaTipo;
  ambiente: AmbienteNota;
  chaveSalva: boolean;
  inscricaoMunicipal: string;
  serie: string;
  proximoNumero: number | null;
  codigoServicoMunicipal: string;
  itemListaServico: string;
  codigoTributacaoNacional: string;
  aliquotaIss: number | null;
}> {
  const linha = await prisma.configNota.findUnique({ where: { id: ID_UNICO } });
  return {
    provedor: normalizarProvedor(linha?.provedor ?? "NENHUM"),
    ambiente: normalizarAmbiente(linha?.ambiente ?? "HOMOLOGACAO"),
    chaveSalva: !!linha?.chave,
    inscricaoMunicipal: linha?.inscricaoMunicipal ?? "",
    serie: linha?.serie ?? "",
    proximoNumero: linha?.proximoNumero ?? null,
    codigoServicoMunicipal: linha?.codigoServicoMunicipal ?? "",
    itemListaServico: linha?.itemListaServico ?? "",
    codigoTributacaoNacional: linha?.codigoTributacaoNacional ?? "",
    aliquotaIss: linha?.aliquotaIss ?? null,
  };
}

/** Valida e salva a configuração de NFS-e; token vazio mantém o salvo. */
export async function salvarConfigNota(i: Record<string, string>, autor: { id: string; name: string }): Promise<void> {
  const provedor = (i.provedor ?? "").trim();
  if (provedor !== "NENHUM" && provedor !== "FOCUS" && provedor !== "ASAAS") {
    throw new Error("Escolha o provedor.");
  }
  const ambiente = normalizarAmbiente((i.ambiente ?? "").trim());
  const chaveNova = (i.chave ?? "").trim();
  const antes = await prisma.configNota.findUnique({ where: { id: ID_UNICO } });
  const chaveSalva = antes?.chave ?? "";
  const codigoTributacaoNacional = (i.codigoTributacaoNacional ?? "").trim();

  if (provedor === "FOCUS" && !chaveNova && !chaveSalva) {
    throw new Error("Informe o token da Focus NFe.");
  }
  if (provedor === "ASAAS") {
    const cobranca = await prisma.configCobranca.findUnique({ where: { id: ID_UNICO } });
    if (!cobranca?.chave) {
      throw new Error("Configure primeiro a conta Asaas em Pagamentos online.");
    }
  }
  if (provedor !== "NENHUM" && !/^\d{6}$/.test(codigoTributacaoNacional)) {
    throw new Error("Informe o código de tributação nacional (6 dígitos).");
  }

  const proxRaw = (i.proximoNumero ?? "").trim();
  const proximoNumero = proxRaw === "" ? null : Number.isFinite(Number(proxRaw)) ? Math.trunc(Number(proxRaw)) : null;
  const aliqRaw = (i.aliquotaIss ?? "").trim().replace(",", ".");
  const aliquotaIss = aliqRaw === "" ? null : Number.isFinite(Number(aliqRaw)) ? Number(aliqRaw) : null;

  const dadosComuns = {
    provedor,
    ambiente,
    inscricaoMunicipal: (i.inscricaoMunicipal ?? "").trim(),
    serie: (i.serie ?? "").trim(),
    proximoNumero,
    codigoServicoMunicipal: (i.codigoServicoMunicipal ?? "").trim(),
    itemListaServico: (i.itemListaServico ?? "").trim(),
    codigoTributacaoNacional,
    aliquotaIss,
  };

  const depois = await prisma.configNota.upsert({
    where: { id: ID_UNICO },
    create: { id: ID_UNICO, ...dadosComuns, chave: chaveNova },
    update: { ...dadosComuns, ...(chaveNova ? { chave: chaveNova } : {}) },
  });

  await comUsuario({ id: autor.id, name: autor.name, role: "ADMIN" }, () =>
    registrar(prisma, {
      entity: "ConfigNota",
      entityId: ID_UNICO,
      action: antes ? "UPDATE" : "CREATE",
      before: antes,
      after: depois,
      summary: provedor === "NENHUM" ? "Emissão de NFS-e desligada" : `Configuração NFS-e salva (${provedor})`,
    }),
  );
}

/** Testa a conexão com o provedor configurado. */
export async function testarNota(): Promise<{ ok: true; detalhe: string } | { ok: false; erro: string }> {
  const linha = await prisma.configNota.findUnique({ where: { id: ID_UNICO } });
  if (!linha || linha.provedor === "NENHUM") {
    return { ok: false, erro: "Emissão de NFS-e desligada." };
  }
  if (linha.provedor === "FOCUS" && !linha.chave) {
    return { ok: false, erro: "Informe o token da Focus NFe." };
  }
  if (linha.provedor === "ASAAS") {
    const cobranca = await prisma.configCobranca.findUnique({ where: { id: ID_UNICO } });
    if (!cobranca?.chave) {
      return { ok: false, erro: "Configure primeiro a conta Asaas em Pagamentos online." };
    }
  }
  const provedor = await provedorNotaAtivo();
  if (!provedor) return { ok: false, erro: "Emissão de NFS-e desligada." };
  try {
    return await provedor.testar();
  } catch (e) {
    return { ok: false, erro: mensagemErro(e) };
  }
}

/** Instancia o provedor ativo conforme ConfigNota (e ConfigCobranca no caso do Asaas), ou null se desligado. */
export async function provedorNotaAtivo(opts?: { fetch?: typeof fetch; baseUrl?: string }): Promise<ProvedorNota | null> {
  const linha = await prisma.configNota.findUnique({ where: { id: ID_UNICO } });
  if (!linha || linha.provedor === "NENHUM") return null;
  if (linha.provedor === "FOCUS") {
    if (!linha.chave) return null;
    return criarFocus({ ambiente: normalizarAmbiente(linha.ambiente), chave: linha.chave }, opts);
  }
  if (linha.provedor === "ASAAS") {
    const cobranca = await prisma.configCobranca.findUnique({ where: { id: ID_UNICO } });
    if (!cobranca?.chave) return null;
    const ambiente = linha.ambiente === "PRODUCAO" ? "PRODUCAO" : "SANDBOX";
    return criarAsaasNfse({ ambiente, chave: cobranca.chave }, opts);
  }
  return null;
}

/** Monta a DPS a partir de uma fatura aprovada ou paga, validando os campos obrigatórios de prestador e tomador. */
export async function montarDps(documentId: string): Promise<Dps> {
  const doc = await prisma.document.findUniqueOrThrow({
    where: { id: documentId },
    include: {
      contact: true,
      lines: { orderBy: { position: "asc" }, include: { item: true } },
    },
  });
  if (doc.type !== "INVOICE" || (doc.status !== "AUTHORISED" && doc.status !== "PAID")) {
    throw new Error("Só é possível emitir NFS-e para fatura aprovada ou paga.");
  }

  const [empresa, config, qtdNotas, cobranca] = await Promise.all([
    prisma.company.findFirstOrThrow(),
    prisma.configNota.findUnique({ where: { id: ID_UNICO } }),
    prisma.notaFiscal.count({ where: { documentId } }),
    prisma.cobrancaOnline.findUnique({ where: { vigente: documentId } }),
  ]);

  const cnpj = (empresa.cnpj ?? "").replace(/\D/g, "");
  const municipioEmpresa = (empresa.municipioIbge ?? "").trim();
  const docTomador = (doc.contact.document ?? "").replace(/\D/g, "");
  const municipioTomador = (doc.contact.municipioIbge ?? "").trim();

  const pendencias: string[] = [];
  if (!cnpj) pendencias.push("CNPJ da empresa");
  if (!municipioEmpresa) pendencias.push("município IBGE da empresa");
  if (!docTomador) pendencias.push("CPF/CNPJ do cliente");
  if (!municipioTomador) pendencias.push("município IBGE do cliente");
  if (pendencias.length > 0) {
    throw new Error(`Para emitir a NFS-e, preencha: ${pendencias.join(", ")}.`);
  }

  const descricao =
    doc.lines
      .map((l) => l.description.trim())
      .filter(Boolean)
      .join("; ") ||
    doc.title ||
    `Fatura ${doc.number}`;

  let ibsCbs: Dps["ibsCbs"] = null;
  if (doc.reformaEstado === "CALCULADO" || doc.reformaEstado === "SIMULADO") {
    const calcLines = doc.lines.filter(
      (l) => l.reformaEstado === "CALCULADO" || l.reformaEstado === "CALCULO_SIMULADO",
    );
    const primeira = calcLines[0];
    ibsCbs = {
      cst: primeira?.item?.cstIbsCbs ?? "",
      cClassTrib: primeira?.item?.cClassTrib ?? "",
      vCBS: doc.reformaCBS,
      vIBS: doc.reformaIBS,
      tribCalc: calcLines.map((l) => parseJsonSeguro(l.reformaTrib)).filter((x) => x !== null),
    };
  }

  return {
    referencia: `prumo-${documentId}-${qtdNotas + 1}`,
    competencia: doc.issueDate,
    emissao: new Date(),
    prestador: {
      cnpj,
      inscricaoMunicipal: (config?.inscricaoMunicipal ?? "").trim(),
      municipioIbge: municipioEmpresa,
      simples: empresa.reformaRegime === "SIMPLES",
    },
    tomador: {
      documento: docTomador,
      nome: doc.contact.name,
      email: doc.contact.email ?? "",
      municipioIbge: municipioTomador,
      logradouro: doc.contact.billingStreet ?? "",
      cep: (doc.contact.billingZip ?? "").replace(/\D/g, ""),
    },
    servico: {
      descricao,
      codigoTributacaoNacional: (config?.codigoTributacaoNacional ?? "").trim(),
      codigoServicoMunicipal: (config?.codigoServicoMunicipal ?? "").trim(),
      itemListaServico: (config?.itemListaServico ?? "").trim(),
      aliquotaIss: config?.aliquotaIss ?? null,
    },
    valor: doc.total,
    ibsCbs,
    ...(cobranca?.externoId ? { cobrancaExternaId: cobranca.externoId } : {}),
  };
}

async function aplicarRejeicao(
  nota: { id: string; documentId: string; externoId: string },
  mensagem: string,
  externoId: string,
  autor: { id: string; name: string },
  auditoriaAcao: "CREATE" | "STATUS",
  antes?: object,
) {
  const depois = await prisma.notaFiscal.update({
    where: { id: nota.id },
    data: {
      status: "REJEITADA",
      vigente: null,
      externoId: externoId || nota.externoId,
      mensagem,
    },
  });
  await prisma.history.create({
    data: {
      documentId: nota.documentId,
      userName: autor.name,
      action: `NFS-e rejeitada: ${mensagem}`,
      detail: mensagem,
    },
  });
  await comUsuario({ id: autor.id, name: autor.name, role: "FINANCEIRO" }, () =>
    registrar(prisma, {
      entity: "NotaFiscal",
      entityId: nota.id,
      action: auditoriaAcao,
      before: antes,
      after: depois,
      summary: `NFS-e rejeitada: ${mensagem}`,
    }),
  );
  return depois;
}

async function aplicarAutorizacao(
  nota: {
    id: string;
    documentId: string;
    referencia: string;
    externoId: string;
    xmlAnexoId: string | null;
    pdfAnexoId: string | null;
    pdfDoProvedor: boolean;
    emitidaEm: Date | null;
  },
  sit: SituacaoNota,
  provedor: ProvedorNota,
  danfseFn: typeof gerarDanfse,
  autor: { id: string; name: string },
) {
  let xmlAnexoId = nota.xmlAnexoId;
  let xmlBytes: Uint8Array | null = null;
  if (sit.xmlUrl && !xmlAnexoId) {
    xmlBytes = await provedor.baixar(sit.xmlUrl);
    const xmlAnexo = await salvarAnexo({
      ownerType: "NotaFiscal",
      ownerId: nota.id,
      fileName: `nfse-${sit.numero || nota.referencia}.xml`,
      bytes: xmlBytes,
    });
    xmlAnexoId = xmlAnexo.id;
  } else if (xmlAnexoId && !sit.pdfUrl && !nota.pdfAnexoId) {
    const lido = await lerAnexo(xmlAnexoId);
    xmlBytes = lido?.bytes ?? null;
  }

  let pdfAnexoId = nota.pdfAnexoId;
  let pdfDoProvedor = nota.pdfDoProvedor;
  if (!pdfAnexoId) {
    if (sit.pdfUrl) {
      const pdfBytes = await provedor.baixar(sit.pdfUrl);
      const pdfAnexo = await salvarAnexo({
        ownerType: "NotaFiscal",
        ownerId: nota.id,
        fileName: `nfse-${sit.numero || nota.referencia}.pdf`,
        bytes: pdfBytes,
      });
      pdfAnexoId = pdfAnexo.id;
      pdfDoProvedor = true;
    } else {
      const danfseUrl = urlDanfse();
      if (danfseUrl && xmlBytes) {
        const pdfBytes = await danfseFn(danfseUrl, xmlBytes, "VALIDA");
        const pdfAnexo = await salvarAnexo({
          ownerType: "NotaFiscal",
          ownerId: nota.id,
          fileName: `nfse-${sit.numero || nota.referencia}.pdf`,
          bytes: pdfBytes,
        });
        pdfAnexoId = pdfAnexo.id;
        pdfDoProvedor = false;
      }
    }
  }

  const depois = await prisma.notaFiscal.update({
    where: { id: nota.id },
    data: {
      status: "AUTORIZADA",
      externoId: sit.externoId || nota.externoId,
      numero: sit.numero,
      chaveAcesso: sit.chaveAcesso,
      codigoVerificacao: sit.codigoVerificacao,
      mensagem: sit.mensagem,
      xmlAnexoId,
      pdfAnexoId,
      pdfDoProvedor,
      emitidaEm: nota.emitidaEm ?? new Date(),
    },
  });

  await prisma.history.create({
    data: {
      documentId: nota.documentId,
      userName: autor.name,
      action: `NFS-e autorizada nº ${sit.numero}`,
      detail: sit.chaveAcesso ? `Chave ${sit.chaveAcesso}` : "",
    },
  });

  await comUsuario({ id: autor.id, name: autor.name, role: "FINANCEIRO" }, () =>
    registrar(prisma, {
      entity: "NotaFiscal",
      entityId: nota.id,
      action: "STATUS",
      before: nota,
      after: depois,
      summary: `NFS-e autorizada nº ${sit.numero}`,
    }),
  );

  return depois;
}

/** Emite a NFS-e da fatura pelo provedor ativo (ou injetado). Nunca altera a fatura em erro/rejeição. */
export async function emitirNota(
  documentId: string,
  autor: { id: string; name: string },
  opts?: { provedor?: ProvedorNota },
): Promise<{ ok: true; notaId: string } | { ok: false; erro: string }> {
  const provedor = opts?.provedor ?? (await provedorNotaAtivo());
  if (!provedor) {
    return { ok: false, erro: "Emissão de NFS-e desligada." };
  }

  const vigente = await prisma.notaFiscal.findUnique({ where: { vigente: documentId } });
  if (vigente && (vigente.status === "PROCESSANDO" || vigente.status === "AUTORIZADA")) {
    return { ok: false, erro: "Esta fatura já tem NFS-e." };
  }

  let dps: Dps;
  try {
    dps = await montarDps(documentId);
  } catch (e) {
    return { ok: false, erro: mensagemErro(e) };
  }

  const config = await prisma.configNota.findUnique({ where: { id: ID_UNICO } });
  let nota;
  try {
    nota = await prisma.notaFiscal.create({
      data: {
        documentId,
        vigente: documentId,
        provedor: config?.provedor && config.provedor !== "NENHUM" ? config.provedor : "FOCUS",
        ambiente: normalizarAmbiente(config?.ambiente ?? "HOMOLOGACAO"),
        referencia: dps.referencia,
        status: "PROCESSANDO",
        comGrupoIbsCbs: dps.ibsCbs !== null,
      },
    });
  } catch {
    return { ok: false, erro: "Esta fatura já tem NFS-e." };
  }

  try {
    const sit = await provedor.emitir(dps);
    if (sit.status === "REJEITADA") {
      const msg = sit.mensagem || "NFS-e rejeitada pelo provedor.";
      await aplicarRejeicao(nota, msg, sit.externoId, autor, "CREATE", nota);
      return { ok: false, erro: msg };
    }
    if (sit.status === "AUTORIZADA") {
      await aplicarAutorizacao(nota, sit, provedor, gerarDanfse, autor);
      return { ok: true, notaId: nota.id };
    }
    const atualizada = await prisma.notaFiscal.update({
      where: { id: nota.id },
      data: {
        externoId: sit.externoId || nota.externoId,
        mensagem: sit.mensagem,
      },
    });
    await prisma.history.create({
      data: {
        documentId,
        userName: autor.name,
        action: "NFS-e enviada",
        detail: `Referência ${nota.referencia}`,
      },
    });
    await comUsuario({ id: autor.id, name: autor.name, role: "FINANCEIRO" }, () =>
      registrar(prisma, {
        entity: "NotaFiscal",
        entityId: nota.id,
        action: "CREATE",
        after: atualizada,
        summary: `NFS-e enviada (${nota.referencia})`,
      }),
    );
    return { ok: true, notaId: nota.id };
  } catch (e) {
    if (e instanceof ErroNota && e.temporaria) {
      await prisma.history.create({
        data: {
          documentId,
          userName: autor.name,
          action: "NFS-e enviada",
          detail: `Aguardando consulta (${mensagemErro(e)})`,
        },
      });
      await comUsuario({ id: autor.id, name: autor.name, role: "FINANCEIRO" }, () =>
        registrar(prisma, {
          entity: "NotaFiscal",
          entityId: nota.id,
          action: "CREATE",
          after: nota,
          summary: `NFS-e enviada (${nota.referencia})`,
        }),
      );
      return { ok: true, notaId: nota.id };
    }
    const msg = mensagemErro(e);
    await aplicarRejeicao(nota, msg, "", autor, "CREATE", nota);
    return { ok: false, erro: msg };
  }
}

/** Consulta o provedor e atualiza o status da nota; ao autorizar, baixa XML/PDF ou gera DANFSe. */
export async function atualizarNota(
  notaId: string,
  opts?: { provedor?: ProvedorNota; danfse?: typeof gerarDanfse },
): Promise<StatusNota> {
  const nota = await prisma.notaFiscal.findUniqueOrThrow({ where: { id: notaId } });
  const provedor = opts?.provedor ?? (await provedorNotaAtivo());
  if (!provedor) {
    throw new Error("Emissão de NFS-e desligada.");
  }

  const u = usuarioAtual();
  const autor = { id: u.userId ?? "sistema", name: u.userName };
  const sit = await provedor.consultar(nota.referencia, nota.externoId);

  if (sit.status === "PROCESSANDO") {
    if (sit.externoId !== nota.externoId || sit.mensagem !== nota.mensagem) {
      await prisma.notaFiscal.update({
        where: { id: nota.id },
        data: {
          externoId: sit.externoId || nota.externoId,
          mensagem: sit.mensagem,
        },
      });
    }
    return "PROCESSANDO";
  }

  if (sit.status === "REJEITADA") {
    const msg = sit.mensagem || "NFS-e rejeitada pelo provedor.";
    await aplicarRejeicao(nota, msg, sit.externoId, autor, "STATUS", nota);
    return "REJEITADA";
  }

  if (sit.status === "AUTORIZADA") {
    await aplicarAutorizacao(nota, sit, provedor, opts?.danfse ?? gerarDanfse, autor);
    return "AUTORIZADA";
  }

  await prisma.notaFiscal.update({
    where: { id: nota.id },
    data: {
      status: "CANCELADA",
      vigente: null,
      canceladaEm: nota.canceladaEm ?? new Date(),
      mensagem: sit.mensagem,
    },
  });
  return "CANCELADA";
}

/** Cancela a nota AUTORIZADA vigente com motivo (15 a 255 caracteres) e regenera o PDF como CANCELADA via DANFSe. */
export async function cancelarNota(
  documentId: string,
  motivo: string,
  autor: { id: string; name: string },
  opts?: { provedor?: ProvedorNota; danfse?: typeof gerarDanfse },
): Promise<{ ok: true } | { ok: false; erro: string }> {
  const motivoLimpo = motivo.trim();
  if (motivoLimpo.length < 15 || motivoLimpo.length > 255) {
    return { ok: false, erro: "Informe o motivo do cancelamento (15 a 255 caracteres)." };
  }

  const nota = await prisma.notaFiscal.findUnique({ where: { vigente: documentId } });
  if (!nota || nota.status !== "AUTORIZADA") {
    return { ok: false, erro: "Esta fatura não tem NFS-e autorizada para cancelar." };
  }

  const provedor = opts?.provedor ?? (await provedorNotaAtivo());
  if (!provedor) {
    return { ok: false, erro: "Emissão de NFS-e desligada." };
  }

  let sit: SituacaoNota;
  try {
    sit = await provedor.cancelar(nota.referencia, nota.externoId, motivoLimpo);
  } catch (e) {
    return { ok: false, erro: mensagemErro(e) };
  }

  if (sit.status !== "CANCELADA") {
    const msg = sit.mensagem || "Cancelamento recusado pelo provedor.";
    await prisma.notaFiscal.update({
      where: { id: nota.id },
      data: { mensagem: msg },
    });
    return { ok: false, erro: msg };
  }

  let pdfAnexoId = nota.pdfAnexoId;
  let pdfDoProvedor = nota.pdfDoProvedor;
  const danfseUrl = urlDanfse();
  if (danfseUrl && nota.xmlAnexoId) {
    const xmlLido = await lerAnexo(nota.xmlAnexoId);
    if (xmlLido) {
      const danfseFn = opts?.danfse ?? gerarDanfse;
      const pdfBytes = await danfseFn(danfseUrl, xmlLido.bytes, "CANCELADA");
      const antigoPdfId = nota.pdfAnexoId;
      const novoPdf = await salvarAnexo({
        ownerType: "NotaFiscal",
        ownerId: nota.id,
        fileName: `nfse-${nota.numero || nota.referencia}-cancelada.pdf`,
        bytes: pdfBytes,
      });
      pdfAnexoId = novoPdf.id;
      pdfDoProvedor = false;
      if (antigoPdfId) await apagarAnexo(antigoPdfId);
    }
  }

  const depois = await prisma.notaFiscal.update({
    where: { id: nota.id },
    data: {
      status: "CANCELADA",
      vigente: null,
      canceladaEm: new Date(),
      motivoCancelamento: motivoLimpo,
      mensagem: sit.mensagem,
      pdfAnexoId,
      pdfDoProvedor,
    },
  });

  await prisma.history.create({
    data: {
      documentId,
      userName: autor.name,
      action: `NFS-e cancelada: ${motivoLimpo}`,
      detail: motivoLimpo,
    },
  });

  await comUsuario({ id: autor.id, name: autor.name, role: "FINANCEIRO" }, () =>
    registrar(prisma, {
      entity: "NotaFiscal",
      entityId: nota.id,
      action: "STATUS",
      before: nota,
      after: depois,
      summary: `NFS-e cancelada: ${motivoLimpo}`,
    }),
  );

  return { ok: true };
}

/** Consulta notas PROCESSANDO há mais de 30 s, no máximo 20 por rodada. */
export async function consultarPendentes(opts?: { provedor?: ProvedorNota }): Promise<{ atualizadas: number; erros: number }> {
  const provedor = opts?.provedor ?? (await provedorNotaAtivo());
  if (!provedor) return { atualizadas: 0, erros: 0 };

  const corte = new Date(Date.now() - TRINTA_SEGUNDOS_MS);
  const pendentes = await prisma.notaFiscal.findMany({
    where: { status: "PROCESSANDO", createdAt: { lt: corte } },
    orderBy: { createdAt: "asc" },
    take: LIMITE_CONSULTAR_POR_RODADA,
  });

  let atualizadas = 0;
  let erros = 0;
  for (const nota of pendentes) {
    try {
      const status = await atualizarNota(nota.id, { provedor });
      if (status !== "PROCESSANDO") atualizadas++;
    } catch {
      erros++;
    }
  }
  return { atualizadas, erros };
}

/** Ids dos Attachment (XML e PDF) da nota AUTORIZADA vigente da fatura. */
export async function anexosDaNota(documentId: string): Promise<string[]> {
  const nota = await prisma.notaFiscal.findUnique({ where: { vigente: documentId } });
  if (!nota || nota.status !== "AUTORIZADA") return [];
  return [nota.xmlAnexoId, nota.pdfAnexoId].filter((id): id is string => !!id);
}
