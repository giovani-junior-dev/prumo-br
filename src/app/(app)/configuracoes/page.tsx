import Link from "next/link";
import type { Metadata } from "next";
import { PageHeader, Page } from "@/components/ui/misc";
import { currentUser } from "@/lib/permissoes";
import { ultimoBackup } from "@/lib/backup";
import { caminhoDaChave } from "@/lib/cofre";
import { estadoEndereco, estadoEnvio } from "@/lib/servicos/servidor";
import { passosPendentes } from "@/lib/servicos/proximos-passos";

export const metadata: Metadata = { title: "Configurações" };

const SECTIONS: { title: string; items: [string, string, string][] }[] = [
  {
    title: "Geral",
    items: [
      ["Dados da empresa", "Razão social, CNPJ, endereço e logo", "/configuracoes/empresa"],
      ["Configurações financeiras", "Exercício fiscal, datas de bloqueio, fuso horário e regime dos relatórios", "/configuracoes/financeiro"],
      ["Usuários e permissões", "Convide usuários e defina papéis: administrador, financeiro ou somente leitura", "/configuracoes/usuarios"],
      ["E-mail", "Remetente, assinatura, modelos de mensagem e caixa de saída", "/configuracoes/email"],
      ["Rotinas automáticas", "Envio de e-mails e outras tarefas que o sistema roda sozinho", "/configuracoes/rotinas"],
      ["Aplicativos conectados", "Tokens da API e webhooks para outros sistemas", "/configuracoes/integracoes"],
    ],
  },
  {
    title: "Contatos",
    items: [["Links de contato", "Botões no contato que abrem outros sistemas com o CPF/CNPJ, o nome ou o e-mail", "/configuracoes/links-de-contato"]],
  },
  {
    title: "Vendas",
    items: [
      ["Modelo de fatura", "Prazo padrão, impostos por padrão e numeração dos documentos", "/configuracoes/modelo-fatura"],
      ["Temas de documento", "Cor, fonte, layout, logo, rodapé e instruções de pagamento do PDF e da página pública", "/configuracoes/temas"],
      ["Pagamentos online", "Chave Pix para o QR Code no PDF e na página pública das faturas", "/configuracoes/pagamentos-online"],
      ["Nota fiscal", "Emissão de NFS-e por provedor", "/configuracoes/nota-fiscal"],
      ["Lembretes de cobrança", "Quando avisar o cliente antes e depois do vencimento", "/configuracoes/lembretes"],
    ],
  },
  {
    title: "Compras",
    items: [
      ["Despesas", "Taxa por km, quem pode lançar despesas e as contas que aparecem", "/configuracoes/despesas"],
      ["Regras de aprovação", "Quem aprova contas a pagar, pedidos de compra e despesas a partir de cada valor", "/configuracoes/aprovacoes"],
    ],
  },
  {
    title: "Impostos e moedas",
    items: [
      ["Alíquotas de imposto", "ISS, PIS, COFINS, ICMS e outras alíquotas compostas", "/configuracoes/impostos"],
      ["Moedas", "Moeda base (BRL) e moedas estrangeiras com cotação", "/configuracoes/moedas"],
    ],
  },
  {
    title: "Contabilidade",
    items: [
      ["Plano de contas", "Contas de ativo, passivo, patrimônio, receitas e despesas", "/contabilidade/plano-de-contas"],
      ["Contas bancárias", "Bancos, extratos e conciliação", "/contabilidade/bancos"],
      ["Lançamentos manuais", "Ajustes, depreciação e provisões em partidas dobradas", "/contabilidade/lancamentos"],
      ["Categorias de rastreio", "Centro de custo, região ou filial nas linhas dos documentos e do razão", "/configuracoes/rastreio"],
      ["Saldos de abertura", "Data de conversão e saldos das contas de balanço vindos do sistema anterior", "/configuracoes/saldos-de-abertura"],
      ["Exportar dados contábeis", "ZIP com plano de contas, lançamentos, documentos e cadastros do período, para o contador", "/configuracoes/exportar"],
      ["Ativo imobilizado", "Tipos de ativo, contas, método de depreciação e data de início", "/configuracoes/ativos"],
    ],
  },
];

/** Telas de /configuracoes/* são só do administrador; as de contabilidade têm controle próprio. */
const adminOnly = (href: string) => href.startsWith("/configuracoes/");

const PROXIMOS_PASSOS: [string, string, string][] = [
  ["Contas bancárias", "Cadastre suas contas e importe extratos", "/contabilidade/bancos"],
  ["Usuários e permissões", "Crie acessos para sua equipe", "/configuracoes/usuarios"],
  ["E-mail", "Configure o remetente e os modelos de mensagem", "/configuracoes/email"],
  ["Modelo de fatura", "Defina prazo padrão e numeração das faturas", "/configuracoes/modelo-fatura"],
  ["Saldos de abertura", "Informe os saldos iniciais das contas contábeis", "/configuracoes/saldos-de-abertura"],
];

export default async function Configuracoes({ searchParams }: { searchParams: Promise<{ "primeiro-acesso"?: string }> }) {
  const user = await currentUser();
  const admin = user.role === "ADMIN";
  const sp = await searchParams;
  const primeiroAcesso = sp["primeiro-acesso"] === "1";
  const ultimo = admin ? await ultimoBackup() : null;
  const backupAtrasado = admin && (!ultimo || Date.now() - ultimo.getTime() > 2 * 24 * 3600_000);
  const [envio, endereco] = admin ? await Promise.all([estadoEnvio(), estadoEndereco()]) : [null, null];
  const pendentes = admin && envio && endereco ? passosPendentes({ envioLigado: envio.ligado, enderecoAviso: endereco.aviso }) : [];
  return (
    <>
      <PageHeader title="Configurações" />
      <Page narrow className="max-w-[820px] space-y-6">
        {admin && (
          <section className="rounded-lg border bg-white p-4">
            <h2 className="font-semibold text-slate-800">Backup e chave dos dados</h2>
            <p className="mt-1 text-[13px] text-slate-600">
              {ultimo ? `Último backup: ${ultimo.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}.` : "Nenhum backup ainda."}
            </p>
            {backupAtrasado && (
              <p className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-[13px] text-amber-800">
                O backup está atrasado. Rode npm run backup ou confira a rotina backup:diario em Configurações → Rotinas.
              </p>
            )}
            <p className="mt-2 text-[12.5px] text-slate-600">
              A chave dos dados fica em {caminhoDaChave()}. Guarde uma cópia fora do servidor, junto dos backups: sem ela, nem o banco nem os backups abrem.
            </p>
          </section>
        )}
        {primeiroAcesso && admin && (
          <section className="rounded-lg border border-brand-200 bg-brand-50/50 p-4">
            <h2 className="font-semibold text-brand-900">Próximos passos</h2>
            <p className="mt-1 text-[13px] text-slate-600">Instalação concluída. Recomendamos configurar estes itens antes dos primeiros lançamentos:</p>
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {[...pendentes.map((p) => [p.titulo, p.descricao, p.href] as [string, string, string]), ...PROXIMOS_PASSOS].map(([t, d, h]) => (
                <li key={h}>
                  <Link href={h} className="block rounded-md border bg-white px-3 py-2 hover:bg-slate-50">
                    <span className="font-medium text-brand-800">{t}</span>
                    <span className="block text-[12px] text-slate-600">{d}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
        {SECTIONS.map((s) => (
          <section key={s.title}>
            <h2 className="mb-2 font-semibold text-slate-800">{s.title}</h2>
            <ul className="card divide-y">
              {s.items.map(([t, d, h]) => (
                <li key={h}>
                  {admin || !adminOnly(h) ? (
                    <Link href={h} className="block px-4 py-2.5 hover:bg-slate-50">
                      <span className="font-medium text-brand-800">{t}</span>
                      <span className="block text-[12.5px] text-slate-600">{d}</span>
                    </Link>
                  ) : (
                    <div className="px-4 py-2.5" title="Só administradores">
                      <span className="font-medium text-slate-500">{t}</span>
                      <span className="block text-[12.5px] text-slate-500">{d} · só administradores</span>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </Page>
    </>
  );
}
