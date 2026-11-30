// Ações da spec 05 no detalhe de um documento: copiar para, editar aprovada, recorrência, sinal,
// enviar por e-mail e link público. Só aparecem para quem grava.
import { Copy, Repeat } from "lucide-react";
import { prisma } from "@/lib/db";
import { DOC_META } from "@/lib/servicos/documentos";
import type { DocType } from "@/lib/contabil/status";
import { Button } from "@/components/ui/button";
import { ActionButton, FormDialog } from "@/components/ui/form";
import { Input, Select } from "@/components/ui/input";
import { alternarPausaRecorrencia, copiarPara, criarLinkAcao, enviarDocumentoAcao, pedirSinalAcao, renovarLinkAcao, revogarLinkAcao, salvarRecorrencia } from "@/app/acoes/vendas";
import { Mail } from "lucide-react";
import { Textarea } from "@/components/ui/input";
import { rascunhoDeEnvio } from "@/lib/servicos/cobranca";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { linkVencido, urlPublica } from "@/lib/servicos/link-publico";
import { estadoEndereco } from "@/lib/servicos/servidor";
import { CopiarLink } from "./copiar-link";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { formatDate, toInput } from "@/lib/contabil/datas";
import { ACOES_RECORRENCIA, LISTA_FREQUENCIAS, ROTULO_ACAO_RECORRENCIA, ROTULO_FREQUENCIA } from "@/lib/contabil/recorrencia";
import { podePedirSinal } from "@/lib/servicos/vendas";
import { Alert } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { lerConfigCobranca } from "@/lib/cobranca-online/servico";
import { cancelarCobrancaAsaas, gerarCobrancaAsaas } from "@/app/acoes/cobranca-online";
import { lerConfigNota } from "@/lib/nota/servico";
import { atualizarNfse, cancelarNfse, emitirNfse } from "@/app/acoes/nota";
import { LIMITES } from "@/lib/limites";

export interface DocAcoes {
  id: string;
  type: string;
  number: string;
  status: string;
  contactId: string;
}

export interface DocRecorrente {
  id: string;
  type: string;
  number: string;
  frequency: string | null;
  nextRunDate: Date | null;
  endDate: Date | null;
  recurringAction: string;
  recurringPaused: boolean;
  dueDays: number | null;
}

/** Pausar/retomar e editar a programação da recorrência [V10]. */
export function Recorrencia({ doc, size }: { doc: DocRecorrente; size?: "sm" }) {
  return (
    <>
      <ActionButton action={alternarPausaRecorrencia} fields={{ id: doc.id }} size={size} variant="outline">
        {doc.recurringPaused ? "Retomar" : "Pausar"}
      </ActionButton>
      <FormDialog
        trigger={
          <Button variant="outline" size={size}>
            <Repeat /> Editar recorrência
          </Button>
        }
        title={`Recorrência de ${doc.number}`}
        description="Vale para os próximos documentos gerados."
        action={salvarRecorrencia}
      >
        <input type="hidden" name="id" value={doc.id} />
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="field-label">Frequência</span>
            <Select name="frequency" defaultValue={doc.frequency ?? "MENSAL"}>
              {LISTA_FREQUENCIAS.map((f) => (
                <option key={f} value={f}>
                  {ROTULO_FREQUENCIA[f]}
                </option>
              ))}
            </Select>
          </label>
          <label className="block">
            <span className="field-label">Ao gerar</span>
            <Select name="recurringAction" defaultValue={doc.recurringAction}>
              {ACOES_RECORRENCIA.filter((a) => a !== "APPROVE_SEND" || doc.type === "INVOICE").map((a) => (
                <option key={a} value={a}>
                  {ROTULO_ACAO_RECORRENCIA[a]}
                </option>
              ))}
            </Select>
          </label>
          <label className="block">
            <span className="field-label">Próxima emissão</span>
            <Input type="date" name="nextRunDate" defaultValue={toInput(doc.nextRunDate)} />
          </label>
          <label className="block">
            <span className="field-label">Termina em</span>
            <Input type="date" name="endDate" defaultValue={toInput(doc.endDate)} />
          </label>
          <label className="block sm:col-span-2">
            <span className="field-label">Vencimento (dias após a emissão)</span>
            <Input name="dueDays" inputMode="numeric" defaultValue={doc.dueDays ?? ""} placeholder="Vazio: prazo do contato ou da empresa" />
          </label>
        </div>
      </FormDialog>
    </>
  );
}

const STATUS_COBRANCA_ASAAS: Record<string, string> = {
  CRIANDO: "Criando",
  PENDENTE: "Pendente",
  VENCIDA: "Vencida",
  RECEBIDA: "Recebida",
  ESTORNADA: "Estornada",
  CANCELADA: "Cancelada",
  ERRO: "Erro",
};

/** Cobrança online no Asaas para faturas aprovadas: status, link invoiceUrl e botões de gerar/cancelar. */
export async function CobrancaAsaas({ doc, write }: { doc: DocAcoes; write: boolean }) {
  if (doc.type !== "INVOICE") return null;
  const [cfg, cobrancas, docDados] = await Promise.all([
    lerConfigCobranca(),
    prisma.cobrancaOnline.findMany({ where: { documentId: doc.id }, orderBy: { createdAt: "desc" } }),
    prisma.document.findUnique({ where: { id: doc.id }, select: { amountDue: true, currency: true } }),
  ]);
  const vigente = cobrancas.find((c) => c.vigente === doc.id) ?? null;
  const ultima = vigente ?? cobrancas[0] ?? null;
  const podeGerar =
    cfg.ativo &&
    doc.status === "AUTHORISED" &&
    (docDados?.amountDue ?? 0) > 0 &&
    (docDados?.currency ?? "BRL") === "BRL" &&
    (!vigente || !["CRIANDO", "PENDENTE", "VENCIDA"].includes(vigente.status));

  if (!ultima && (!podeGerar || !write)) return null;

  return (
    <Card>
      <CardHeader title="Cobrança Asaas" />
      <CardBody className="space-y-2 text-[13px]">
        {vigente ? (
          <>
            <p>
              Status: <span className="font-medium text-slate-800">{STATUS_COBRANCA_ASAAS[vigente.status] ?? vigente.status}</span>
            </p>
            {vigente.invoiceUrl && (
              <p>
                <a href={vigente.invoiceUrl} target="_blank" rel="noreferrer" className="link">
                  Pagar pelo Asaas
                </a>
              </p>
            )}
            {vigente.status === "RECEBIDA" && (
              <p className="text-slate-600">
                Pago pelo Asaas em {formatDate(vigente.pagoEm ?? vigente.updatedAt)} · tarifa {formatBRL(vigente.tarifa)}
              </p>
            )}
            {vigente.status === "ERRO" && vigente.erro && <Alert tone="danger">{vigente.erro}</Alert>}
            {write && vigente.status !== "RECEBIDA" && vigente.status !== "ESTORNADA" && (
              <ActionButton action={cancelarCobrancaAsaas} fields={{ id: doc.id }} size="sm" variant="outline" confirm="Cancelar a cobrança no Asaas?">
                Cancelar cobrança
              </ActionButton>
            )}
          </>
        ) : (
          ultima && (
            <>
              <p>
                Status: <span className="font-medium text-slate-800">{STATUS_COBRANCA_ASAAS[ultima.status] ?? ultima.status}</span>
              </p>
              {ultima.status === "RECEBIDA" && (
                <p className="text-slate-600">
                  Pago pelo Asaas em {formatDate(ultima.pagoEm ?? ultima.updatedAt)} · tarifa {formatBRL(ultima.tarifa)}
                </p>
              )}
              {ultima.status === "ERRO" && ultima.erro && <Alert tone="danger">{ultima.erro}</Alert>}
            </>
          )
        )}
        {write && podeGerar && (
          <ActionButton action={gerarCobrancaAsaas} fields={{ id: doc.id }} size="sm">
            Gerar cobrança Asaas
          </ActionButton>
        )}
      </CardBody>
    </Card>
  );
}

/** NFS-e de faturas aprovadas ou pagas: emitir, acompanhar processamento, baixar XML/PDF e cancelar. */
export async function NotaFiscalFatura({ doc, write }: { doc: DocAcoes; write: boolean }) {
  if (doc.type !== "INVOICE") return null;
  const [cfg, notas] = await Promise.all([
    lerConfigNota(),
    prisma.notaFiscal.findMany({ where: { documentId: doc.id }, orderBy: { createdAt: "desc" } }),
  ]);
  const provedorAtivo = cfg.provedor !== "NENHUM";
  const vigente = notas.find((n) => n.vigente === doc.id) ?? null;
  const ultima = vigente ?? notas[0] ?? null;
  const podeEmitir = provedorAtivo && write && ["AUTHORISED", "PAID"].includes(doc.status) && !vigente;

  if (!ultima && !podeEmitir) return null;

  return (
    <Card>
      <CardHeader title="Nota fiscal (NFS-e)" />
      <CardBody className="space-y-2 text-[13px]">
        {vigente && vigente.status === "PROCESSANDO" && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="info">Processando</Badge>
            </div>
            {write && provedorAtivo && (
              <ActionButton action={atualizarNfse} fields={{ id: doc.id, notaId: vigente.id }} size="sm" variant="outline">
                Atualizar
              </ActionButton>
            )}
          </>
        )}

        {vigente && vigente.status === "AUTORIZADA" && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="success">Autorizada</Badge>
              {vigente.numero && <span className="font-medium text-slate-800">Nº {vigente.numero}</span>}
            </div>
            {vigente.chaveAcesso && <p className="break-all text-[12px] text-slate-600">Chave: {vigente.chaveAcesso}</p>}
            {(vigente.xmlAnexoId || vigente.pdfAnexoId) && (
              <div className="flex flex-wrap items-center gap-3">
                {vigente.xmlAnexoId && (
                  <a href={`/api/anexos/${vigente.xmlAnexoId}`} target="_blank" rel="noreferrer" className="link">
                    XML
                  </a>
                )}
                {vigente.pdfAnexoId && (
                  <a href={`/api/anexos/${vigente.pdfAnexoId}`} target="_blank" rel="noreferrer" className="link">
                    PDF
                  </a>
                )}
              </div>
            )}
            {write && provedorAtivo && (
              <FormDialog
                trigger={
                  <Button variant="outline" size="sm">
                    Cancelar NFS-e
                  </Button>
                }
                title={`Cancelar NFS-e ${vigente.numero || doc.number}`}
                description="Informe o motivo do cancelamento (15 a 255 caracteres)."
                action={cancelarNfse}
                submitLabel="Cancelar NFS-e"
              >
                <input type="hidden" name="id" value={doc.id} />
                <label className="block">
                  <span className="field-label">Motivo</span>
                  <Textarea name="motivo" rows={3} required maxLength={LIMITES.descricao} placeholder="Motivo do cancelamento" />
                </label>
              </FormDialog>
            )}
          </>
        )}

        {!vigente && ultima?.status === "REJEITADA" && (
          <Alert tone="danger">{ultima.mensagem || "NFS-e rejeitada pelo provedor."}</Alert>
        )}

        {!vigente && ultima?.status === "CANCELADA" && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="neutral">Cancelada</Badge>
            </div>
            {ultima.motivoCancelamento && <p className="text-slate-600">Motivo: {ultima.motivoCancelamento}</p>}
            {ultima.pdfAnexoId && (
              <p>
                <a href={`/api/anexos/${ultima.pdfAnexoId}`} target="_blank" rel="noreferrer" className="link">
                  PDF
                </a>
              </p>
            )}
          </>
        )}

        {podeEmitir && (
          <ActionButton action={emitirNfse} fields={{ id: doc.id }} size="sm">
            Emitir NFS-e
          </ActionButton>
        )}
      </CardBody>
    </Card>
  );
}

/** Link público [V22]: criar, copiar e revogar; mostra quantas vezes o cliente abriu. */
export async function LinkPublico({ doc, write }: { doc: DocAcoes; write: boolean }) {
  if (!["INVOICE", "CREDIT_NOTE", "QUOTE"].includes(doc.type)) return null;
  const share = await prisma.documentShare.findFirst({ where: { documentId: doc.id, revokedAt: null }, orderBy: { createdAt: "desc" } });
  // Link vencido (spec seguranca-dados): sem expiresAt, vale a regra dos 90 dias depois do último pagamento.
  const vencido = share
    ? linkVencido(share, doc, (await prisma.payment.findFirst({ where: { documentId: doc.id }, orderBy: { date: "desc" }, select: { date: true } }))?.date ?? null)
    : false;
  // Sem o endereço do sistema confirmado (produção sem APP_URL), o card mostra o aviso em vez do endereço.
  const endereco = await estadoEndereco();
  const base = endereco.url;
  const semEndereco = "O endereço do sistema não foi confirmado: o link pode não abrir de fora desta máquina. Confirme em Configurações › Servidor.";
  return (
    <>
      <CobrancaAsaas doc={doc} write={write} />
      <NotaFiscalFatura doc={doc} write={write} />
      <Card>
      <CardHeader title="Link público" />
      <CardBody className="space-y-2 text-[13px]">
        {share && vencido ? (
          <>
            <p className="font-medium text-amber-700">Link público vencido.</p>
            {write && (
              <div>
                <ActionButton action={renovarLinkAcao} fields={{ id: doc.id }} size="sm">
                  Renovar link
                </ActionButton>
              </div>
            )}
          </>
        ) : share ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              {base ? <CopiarLink url={urlPublica(share.token, base)} /> : <span className="text-[12px] text-amber-700">{semEndereco}</span>}
              {write && (
                <ActionButton action={revogarLinkAcao} fields={{ id: doc.id }} size="sm" variant="ghost" confirm="Revogar o link? Quem tiver o endereço não consegue mais abrir o documento.">
                  Revogar link
                </ActionButton>
              )}
            </div>
            <p className="text-[12px] text-slate-500">
              {share.views ? `Aberto ${share.views} vez(es); última em ${share.lastViewedAt?.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" })}.` : "Ainda não foi aberto pelo cliente."} O cliente vê o documento, baixa o PDF e paga com Pix, sem login.
            </p>
          </>
        ) : write ? (
          <div className="flex flex-wrap items-center gap-3">
            <ActionButton action={criarLinkAcao} fields={{ id: doc.id }} size="sm">
              Criar link público
            </ActionButton>
            <span className="text-[12px] text-slate-500">Endereço para o cliente ver o documento, baixar o PDF e pagar com Pix, sem login.</span>
          </div>
        ) : (
          <p className="text-slate-500">Sem link público.</p>
        )}
      </CardBody>
    </Card>
    </>
  );
}

/** Diálogo Enviar [V21]: para, cópia, assunto e texto do modelo, PDF e link público. */
export async function EnviarDocumento({ doc }: { doc: DocAcoes & { sentAt: Date | null } }) {
  const pode =
    (["INVOICE", "CREDIT_NOTE"].includes(doc.type) && ["AUTHORISED", "PAID"].includes(doc.status)) ||
    (doc.type === "QUOTE" && ["DRAFT", "SENT", "ACCEPTED"].includes(doc.status)) ||
    (doc.type === "PURCHASE_ORDER" && ["AUTHORISED", "BILLED"].includes(doc.status)); // spec 07 [CP07]
  if (!pode) return null;
  const venda = DOC_META[doc.type as DocType].isSale;
  const r = await rascunhoDeEnvio(doc.id);
  return (
    <FormDialog
      trigger={
        <Button variant={doc.sentAt ? "outline" : "default"}>
          <Mail /> {doc.sentAt ? "Reenviar" : "Enviar"}
        </Button>
      }
      title={`Enviar ${DOC_META[doc.type as DocType].label.toLowerCase()} ${doc.number}`}
      description={venda ? "A mensagem vai para a caixa de saída e sai na próxima rodada de envio. {link} vira o endereço público." : "A mensagem vai para a caixa de saída e sai na próxima rodada de envio, com o PDF do pedido."}
      action={enviarDocumentoAcao}
      submitLabel="Enviar"
      wide
    >
      <input type="hidden" name="id" value={doc.id} />
      <label className="block">
        <span className="field-label">Para (separe vários com ponto e vírgula)</span>
        <Input name="to" defaultValue={r.to} required />
      </label>
      <label className="block">
        <span className="field-label">Cópia</span>
        <Input name="cc" defaultValue={r.cc} />
      </label>
      <label className="block">
        <span className="field-label">Assunto</span>
        <Input name="subject" defaultValue={r.subject} required />
      </label>
      <label className="block">
        <span className="field-label">Mensagem</span>
        <Textarea name="body" defaultValue={r.body} rows={8} />
      </label>
      <div className="flex flex-wrap gap-4 text-[13px] text-slate-700">
        <label className="flex items-center gap-2">
          <input type="checkbox" name="anexarPdf" defaultChecked className="size-4 accent-brand-700" /> Anexar o PDF
        </label>
        {venda && (
          <label className="flex items-center gap-2">
            <input type="checkbox" name="incluirLink" defaultChecked className="size-4 accent-brand-700" /> Incluir o link público
          </label>
        )}
      </div>
    </FormDialog>
  );
}

/** Pedir sinal [X05] em orçamento aceito, fatura ainda não aprovada ou (spec 07) pedido de compra em aberto. */
export function PedirSinal({ doc }: { doc: DocAcoes & { total: number; depositForId: string | null } }) {
  if (!podePedirSinal(doc)) return null;
  const compra = doc.type === "PURCHASE_ORDER";
  return (
    <FormDialog
      trigger={<Button variant="outline">Pedir sinal</Button>}
      title={`Pedir sinal de ${doc.number}`}
      description={
        compra
          ? `Gera e aprova uma conta a pagar de sinal (adiantamento ao fornecedor, em 1.1.40 Adiantamentos a fornecedores). O sinal pago é descontado na conta a pagar gerada do pedido. Total do pedido: ${formatBRL(doc.total)}.`
          : `Gera e aprova uma fatura de sinal (adiantamento do cliente). O sinal pago é descontado na fatura final. Total do documento: ${formatBRL(doc.total)}.`
      }
      action={pedirSinalAcao}
      submitLabel={compra ? "Gerar conta de sinal" : "Gerar fatura de sinal"}
    >
      <input type="hidden" name="id" value={doc.id} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="field-label">Valor (R$)</span>
          <Input name="valor" inputMode="decimal" placeholder="0,00" className="text-right" />
        </label>
        <label className="block">
          <span className="field-label">ou percentual do total (%)</span>
          <Input name="percentual" inputMode="decimal" placeholder="30" className="text-right" />
        </label>
      </div>
    </FormDialog>
  );
}

/** Tipos para onde cada documento pode ser copiado. */
const DESTINOS: Partial<Record<DocType, DocType[]>> = {
  INVOICE: ["INVOICE", "QUOTE", "CREDIT_NOTE", "BILL"],
  QUOTE: ["QUOTE", "INVOICE", "CREDIT_NOTE", "BILL"],
  CREDIT_NOTE: ["CREDIT_NOTE", "INVOICE", "QUOTE", "BILL"],
  // spec 07 [X13, X14]: copiar conta a pagar e pedido (inclusive para fatura de venda)
  BILL: ["BILL", "PURCHASE_ORDER", "INVOICE"],
  PURCHASE_ORDER: ["PURCHASE_ORDER", "BILL", "INVOICE"],
};

export async function CopiarPara({ doc }: { doc: DocAcoes }) {
  const destinos = DESTINOS[doc.type as DocType];
  if (!destinos) return null;
  const contatos = await prisma.contact.findMany({ where: { archived: false }, orderBy: { name: "asc" }, select: { id: true, name: true, isCustomer: true, isSupplier: true } });
  return (
    <FormDialog
      trigger={
        <Button variant="outline">
          <Copy /> Copiar para
        </Button>
      }
      title={`Copiar ${DOC_META[doc.type as DocType].label.toLowerCase()} ${doc.number}`}
      description="Cria um rascunho com as mesmas linhas e a referência da origem."
      action={copiarPara}
      submitLabel="Copiar"
    >
      <input type="hidden" name="id" value={doc.id} />
      <label className="block">
        <span className="field-label">Copiar para</span>
        <Select name="alvo" defaultValue={destinos[0]}>
          {destinos.map((t) => (
            <option key={t} value={t}>
              {t === doc.type ? `Nov${t === "QUOTE" || t === "PURCHASE_ORDER" ? "o" : "a"} ${DOC_META[t].label.toLowerCase()}` : DOC_META[t].label}
            </option>
          ))}
        </Select>
      </label>
      <label className="block">
        <span className="field-label">Contato</span>
        <Select name="contactId" defaultValue="">
          <option value="">Manter o mesmo (quando o papel permite)</option>
          {contatos.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} {c.isCustomer && c.isSupplier ? "· cliente e fornecedor" : c.isSupplier ? "· fornecedor" : "· cliente"}
            </option>
          ))}
        </Select>
        <span className="mt-1 block text-[12px] text-slate-500">Para conta a pagar, escolha um fornecedor se o contato atual não for.</span>
      </label>
    </FormDialog>
  );
}
