import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { exigirAdmin } from "@/lib/permissoes";
import { brCode } from "@/lib/contabil/pix";
import { PageHeader, Page, Alert } from "@/components/ui/misc";
import { ActionForm, Submit } from "@/components/ui/form";
import { Field, Input, Select } from "@/components/ui/input";
import { TIPOS_CHAVE_PIX } from "@/lib/contabil/contatos";
import { salvarPagamentosOnline } from "@/app/acoes/vendas";
import { salvarCobrancaAcao } from "@/app/acoes/boletos";
import { Textarea } from "@/components/ui/input";
import { BANCOS_BOLETO, faltasCobranca } from "@/lib/contabil/boleto";
import { LIMITES } from "@/lib/limites";
import { Button } from "@/components/ui/button";
import { Copiar, DialogoComLink } from "@/components/configuracoes/link-gerado";
import { lerConfigCobranca, urlDoWebhook } from "@/lib/cobranca-online/servico";
import { estadoEndereco } from "@/lib/servicos/servidor";
import { novoTokenWebhook, salvarAsaas, testarAsaas } from "@/app/acoes/cobranca-online";

export const metadata: Metadata = { title: "Pagamentos online" };

export default async function PagamentosOnline() {
  await exigirAdmin("/configuracoes");
  const c = await prisma.company.findFirstOrThrow();
  // spec 13 [Z2]: boleto de cobrança com os dados da conta bancária
  const [bancos, contasCobranca, contasDespesa, asaas, webhookUrl, endereco] = await Promise.all([
    prisma.bankAccount.findMany({ include: { account: true }, orderBy: { account: { code: "asc" } } }),
    prisma.contaCobranca.findMany(),
    prisma.account.findMany({ where: { type: { in: ["EXPENSE", "DIRECT_COST"] }, archived: false }, orderBy: { code: "asc" } }),
    lerConfigCobranca(),
    urlDoWebhook(),
    estadoEndereco(),
  ]);
  const cobranca = contasCobranca.find((x) => x.ativo) ?? contasCobranca[0] ?? null;
  const bancoCobranca = bancos.find((b) => b.id === cobranca?.bankAccountId) ?? null;
  const faltasBoleto = cobranca?.ativo && bancoCobranca ? faltasCobranca({ banco: bancoCobranca.bankCode, agencia: bancoCobranca.agency, conta: bancoCobranca.number, carteira: cobranca.carteira, convenio: cobranca.convenio }) : [];
  const exemplo = c.pixEnabled && c.pixKey ? brCode({ chave: c.pixKey, nome: c.pixName || c.name, cidade: c.pixCity || c.city, valor: 10_000, txid: "FAT0001" }) : null;
  return (
    <>
      <PageHeader crumbs={[{ label: "Configurações", href: "/configuracoes" }]} title="Pagamentos online" />
      <Page narrow className="max-w-[720px] space-y-4">
        <Alert tone="info">
          Pix estático (BR Code): o QR Code e o &quot;Pix copia e cola&quot; aparecem no PDF e na página pública das faturas aprovadas com saldo, com o valor devido e o número da fatura como identificador (txid). A baixa continua manual ou pela conciliação bancária, que dá preferência ao lançamento cujo extrato traz o txid.
        </Alert>
        <ActionForm action={salvarPagamentosOnline} className="card space-y-4 p-5">
          <label className="flex items-center gap-2 text-[13px] font-medium text-slate-800">
            <input type="checkbox" name="pixEnabled" defaultChecked={c.pixEnabled} className="size-4 accent-brand-700" /> Mostrar Pix nas faturas
          </label>
          <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
            <Field label="Tipo da chave">
              <Select name="pixKeyType" defaultValue={c.pixKeyType}>
                <option value="">Escolha…</option>
                {Object.entries(TIPOS_CHAVE_PIX).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Chave Pix" hint="Telefone com +55 e DDD">
              <Input name="pixKey" defaultValue={c.pixKey} />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-[1fr_200px]">
            <Field label="Nome do recebedor (até 25 caracteres)">
              <Input name="pixName" defaultValue={c.pixName || c.name.slice(0, LIMITES.pixNome)} />
            </Field>
            <Field label="Cidade (até 15 caracteres)">
              <Input name="pixCity" defaultValue={c.pixCity || c.city.slice(0, LIMITES.pixCidade)} />
            </Field>
          </div>
          <div className="flex justify-end border-t pt-3">
            <Submit>Salvar</Submit>
          </div>
        </ActionForm>
        <section id="boleto" className="space-y-3">
          <h2 className="text-[15px] font-semibold text-slate-800">Boleto</h2>
          <Alert tone="info">
            Boleto registrado (padrão FEBRABAN) no PDF e na página pública das faturas aprovadas com saldo, ao lado do Pix. O banco, a agência e a conta vêm de Contabilidade › Contas bancárias; aqui ficam a carteira e o convênio de cobrança. A remessa e o retorno ficam em{" "}
            <a href="/vendas/boletos" className="link">
              Vendas › Cobrança por boleto
            </a>
            . Bancos com boleto: {Object.entries(BANCOS_BOLETO).map(([k, b]) => `${k} ${b.nome}`).join(", ")}.
          </Alert>
          {faltasBoleto.map((f) => (
            <Alert key={f} tone="warning">
              {f}
            </Alert>
          ))}
          <ActionForm action={salvarCobrancaAcao} className="card space-y-4 p-5">
            <label className="flex items-center gap-2 text-[13px] font-medium text-slate-800">
              <input type="checkbox" name="ativo" defaultChecked={!!cobranca?.ativo} className="size-4 accent-brand-700" /> Emitir boleto nas faturas
            </label>
            <Field label="Conta bancária de cobrança">
              <Select name="bankAccountId" defaultValue={cobranca?.bankAccountId ?? ""}>
                <option value="">Escolha…</option>
                {bancos.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.account.name} · banco {b.bankCode || "sem código"} · ag. {b.agency || "—"} · conta {b.number || "—"}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="grid gap-3 sm:grid-cols-[140px_1fr_140px]">
              <Field label="Carteira" hint="Ex.: 109 (Itaú), 09 (Bradesco), 17 (BB), 101 (Santander)">
                <Input name="carteira" defaultValue={cobranca?.carteira ?? ""} />
              </Field>
              <Field label="Convênio ou código do beneficiário" hint="BB: convênio de 7 dígitos; Caixa: código de 6; Santander e Bradesco: convênio de cobrança. Itaú não usa.">
                <Input name="convenio" defaultValue={cobranca?.convenio ?? ""} />
              </Field>
              <Field label="Variação da carteira" hint="Só Banco do Brasil (ex.: 019)">
                <Input name="variacao" defaultValue={cobranca?.variacao ?? ""} />
              </Field>
            </div>
            <Field label="Instruções na ficha do boleto">
              <Textarea name="instrucoes" rows={2} defaultValue={cobranca?.instrucoes ?? ""} placeholder="Não receber após 60 dias do vencimento." />
            </Field>
            <div className="flex justify-end border-t pt-3">
              <Submit>Salvar boleto</Submit>
            </div>
          </ActionForm>
        </section>
        {exemplo && (
          <section className="card space-y-2 p-5 text-[13px]">
            <p className="font-medium text-slate-800">Exemplo de Pix copia e cola (fatura FAT-0001 de R$ 100,00)</p>
            <p className="break-all rounded-md bg-slate-50 p-2 font-mono text-[11.5px] text-slate-700">{exemplo}</p>
          </section>
        )}
        <section id="asaas" className="space-y-3">
          <h2 className="text-[15px] font-semibold text-slate-800">Asaas</h2>
          <Alert tone="info">
            Cobrança online pelo Asaas: gera Pix dinâmico e boleto na fatura aprovada, com baixa automática pelo webhook e lançamento da tarifa como despesa.
          </Alert>
          <ActionForm action={salvarAsaas} className="card space-y-4 p-5">
            <label className="flex items-center gap-2 text-[13px] font-medium text-slate-800">
              <input type="checkbox" name="ativo" defaultChecked={asaas.ativo} className="size-4 accent-brand-700" /> Ativar cobrança pelo Asaas
            </label>
            <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
              <Field label="Ambiente">
                <Select name="ambiente" defaultValue={asaas.ambiente}>
                  <option value="SANDBOX">Sandbox</option>
                  <option value="PRODUCAO">Produção</option>
                </Select>
              </Field>
              <Field label="Chave da API" hint="Deixe em branco para manter a salva">
                <Input type="password" name="chave" autoComplete="new-password" placeholder={asaas.chaveSalva ? "••••••••" : ""} />
              </Field>
            </div>
            <label className="flex items-center gap-2 text-[13px] font-medium text-slate-800">
              <input type="checkbox" name="automatico" defaultChecked={asaas.automatico} className="size-4 accent-brand-700" /> Gerar cobrança automaticamente para faturas aprovadas
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Conta bancária que recebe pelo Asaas" hint="Crie uma conta bancária 'Asaas' para o saldo no Asaas">
                <Select name="bankAccountId" defaultValue={asaas.bankAccountId ?? ""}>
                  <option value="">Escolha…</option>
                  {bancos.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.account.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Conta de despesa da tarifa">
                <Select name="tarifaAccountId" defaultValue={asaas.tarifaAccountId ?? ""}>
                  <option value="">Escolha…</option>
                  {contasDespesa.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} {a.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <div className="flex justify-end border-t pt-3">
              <Submit>Salvar Asaas</Submit>
            </div>
          </ActionForm>
          <div className="card space-y-3 p-5">
            <ActionForm action={testarAsaas} className="flex flex-col items-start gap-2">
              <Submit variant="outline">Testar conexão</Submit>
            </ActionForm>
          </div>
          <div className="card space-y-4 p-5">
            <h3 className="text-[14px] font-semibold text-slate-800">Webhook</h3>
            {endereco.aviso && (
              <Alert tone="warning">
                O endereço do sistema não foi confirmado: o link pode não abrir de fora desta máquina. Confirme em Configurações › Servidor.
              </Alert>
            )}
            <Field label="URL do webhook">
              <Copiar valor={webhookUrl} rotulo="URL do webhook" />
            </Field>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className={asaas.webhookConfigurado ? "text-[12.5px] font-medium text-emerald-700" : "text-[12.5px] text-slate-500"}>
                {asaas.webhookConfigurado ? "Token configurado" : "Nenhum token configurado"}
              </span>
              <DialogoComLink
                title="Token do webhook"
                description="O token aparece uma única vez. Cole em Token de autenticação no Asaas."
                action={novoTokenWebhook}
                submitLabel="Gerar token"
                rotuloLink="Token do webhook"
                trigger={
                  <Button type="button" variant="outline">
                    Gerar token
                  </Button>
                }
              >
                <p className="text-[12.5px] text-slate-600">
                  Gerar um novo token substitui o anterior. Depois de copiar, cole no campo Token de autenticação do webhook no Asaas.
                </p>
              </DialogoComLink>
            </div>
            <ol className="list-decimal space-y-1 pl-5 text-[12.5px] text-slate-600">
              <li>No Asaas, abra Integrações › Webhooks e crie uma nova URL com o endereço acima.</li>
              <li>Clique em &quot;Gerar token&quot; e cole o valor em &quot;Token de autenticação&quot;.</li>
              <li>Marque os eventos de cobrança (recebida, confirmada, vencida, estornada e removida).</li>
              <li>Selecione a versão v3 e salve.</li>
            </ol>
          </div>
        </section>
      </Page>
    </>
  );
}
