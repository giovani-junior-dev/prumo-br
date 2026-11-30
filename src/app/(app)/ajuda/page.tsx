import Link from "next/link";
import { PageHeader, Page } from "@/components/ui/misc";

export const metadata = { title: "Ajuda" };

const TOPICS: [string, string, string][] = [
  ["Faturas", "Crie em rascunho, envie para aprovação e aprove. Ao aprovar, o sistema lança D Clientes a receber / C Receita / C Impostos a recolher. Registre pagamentos parciais ou totais na própria fatura; saldo zerado marca como paga.", "/vendas/faturas"],
  ["Contas a pagar", "Mesmo fluxo das faturas. Aprovar lança D Despesa / D Impostos a recuperar / C Fornecedores a pagar. O bloco “Registrar pagamento” baixa a conta pelo banco escolhido.", "/compras/contas"],
  ["Orçamentos e pedidos", "Orçamentos aceitos viram fatura em rascunho; pedidos de compra aprovados viram conta a pagar. O documento de origem fica marcado como faturado.", "/vendas/orcamentos"],
  ["Conciliação bancária", "Importe o extrato (OFX ou CSV). Para cada linha: Conciliar com uma fatura/conta/lançamento (sugestões em verde), Criar um lançamento direto, Transferir entre contas ou Comentar a dúvida.", "/contabilidade/bancos"],
  ["Lançamentos manuais", "Para ajustes, depreciação e provisões. O botão Lançar só fica ativo quando débito = crédito.", "/contabilidade/lancamentos"],
  ["Relatórios", "DRE, Balanço, Balancete, vencidos e razão leem só do razão (lançamentos efetivados). Exporte em PDF ou CSV pelos botões no topo.", "/relatorios"],
  ["Projetos", "Cadastre tarefas com valor por hora, lance horas e gere a fatura das horas ainda não faturadas.", "/projetos"],
  ["Papéis de usuário", "Administrador configura tudo; Financeiro lança e aprova; Somente leitura consulta.", "/configuracoes/usuarios"],
];

export default function Ajuda() {
  return (
    <>
      <PageHeader title="Ajuda" />
      <Page narrow className="max-w-[860px]">
        <div className="grid gap-3 md:grid-cols-2">
          {TOPICS.map(([t, d, h]) => (
            <Link key={t} href={h} className="card block p-4 hover:border-brand-400">
              <h2 className="font-semibold text-brand-800">{t}</h2>
              <p className="mt-1 text-[12.5px] text-slate-600">{d}</p>
            </Link>
          ))}
        </div>
      </Page>
    </>
  );
}
