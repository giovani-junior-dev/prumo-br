import Link from "next/link";
import { Bell, CircleHelp, Plus, Search } from "lucide-react";
import { prisma } from "@/lib/db";
import { canWrite, currentUser, ROLE_LABEL } from "@/lib/permissoes";
import { today } from "@/lib/contabil/datas";
import { MenuButton, type MenuItem } from "@/components/ui/menus";
import { Logo } from "./logo";
import { MainNav, Popover } from "./client";
import { sair } from "@/app/acoes/auth";
import { initials } from "@/lib/utils";
import { approvalNotifications } from "@/lib/painel/notificacoes";
import { aguardandoMinhaAprovacao } from "@/lib/servicos/aprovacao";
import { logoAtual } from "@/lib/logo";
import { podeLancarDespesa } from "@/lib/despesas";
import { Cronometro } from "@/components/projetos/cronometro";
import { MENU_CRIAR, atalhosDoMenu, menuDoPapel } from "@/lib/atalhos";
import { Atalhos } from "./atalhos";
import { MenuCelular } from "./menu-celular";
import { LIMITES } from "@/lib/limites";

const NAV: { key: string; label: string; items: MenuItem[] }[] = [
  { key: "/", label: "Início", items: [{ label: "Painel", href: "/" }] },
  {
    key: "/vendas",
    label: "Vendas",
    items: [
      { label: "Visão geral de vendas", href: "/vendas" },
      { separator: true },
      { label: "Faturas", href: "/vendas/faturas" },
      { label: "Faturas recorrentes", href: "/vendas/faturas?aba=recorrentes" },
      { label: "Orçamentos", href: "/vendas/orcamentos" },
      { label: "Cobrança por boleto", href: "/vendas/boletos" },
      { label: "Produtos e serviços", href: "/vendas/produtos" },
      { separator: true },
      { label: "Clientes", href: "/contatos?aba=clientes" },
      { label: "Relatório de vendas por vencimento", href: "/relatorios/contas-a-receber" },
    ],
  },
  {
    key: "/compras",
    label: "Compras",
    items: [
      { label: "Visão geral de compras", href: "/compras" },
      { separator: true },
      { label: "Contas a pagar", href: "/compras/contas" },
      { label: "Pedidos de compra", href: "/compras/pedidos" },
      { label: "Despesas e reembolsos", href: "/compras/despesas" },
      { separator: true },
      { label: "Fornecedores", href: "/contatos?aba=fornecedores" },
      { label: "Contas a pagar por vencimento", href: "/relatorios/contas-a-pagar" },
    ],
  },
  {
    key: "/relatorios",
    label: "Relatórios",
    items: [
      { label: "Todos os relatórios", href: "/relatorios" },
      { separator: true },
      { label: "DRE", href: "/relatorios/dre" },
      { label: "Balanço patrimonial", href: "/relatorios/balanco" },
      { label: "Contas a receber por vencimento", href: "/relatorios/contas-a-receber" },
      { label: "Fluxo de caixa de curto prazo", href: "/relatorios/fluxo-de-caixa" },
      { label: "Balancete", href: "/relatorios/balancete" },
    ],
  },
  {
    key: "/contabilidade",
    label: "Contabilidade",
    items: [
      { label: "Contas bancárias", href: "/contabilidade/bancos" },
      { label: "Plano de contas", href: "/contabilidade/plano-de-contas" },
      { label: "Lançamentos manuais", href: "/contabilidade/lancamentos" },
      { label: "Caixa de documentos", href: "/contabilidade/documentos" },
      { label: "Regras bancárias", href: "/contabilidade/bancos/regras" },
      { label: "Localizar e reclassificar", href: "/contabilidade/reclassificar" },
      { label: "Painel de auditoria", href: "/contabilidade/auditoria" },
      { label: "Histórico e notas", href: "/contabilidade/historico" },
      { label: "Ativo imobilizado", href: "/contabilidade/ativos" },
      { separator: true },
      { label: "Razão por conta", href: "/relatorios/razao" },
      { label: "Configurações", href: "/configuracoes" },
    ],
  },
  {
    key: "/contatos",
    label: "Contatos",
    items: [
      { label: "Todos os contatos", href: "/contatos" },
      { label: "Clientes", href: "/contatos?aba=clientes" },
      { label: "Fornecedores", href: "/contatos?aba=fornecedores" },
      { label: "Arquivados", href: "/contatos?aba=arquivados" },
    ],
  },
  {
    key: "/projetos",
    label: "Projetos",
    items: [
      { label: "Todos os projetos", href: "/projetos" },
      { label: "Novo projeto", href: "/projetos/novo" },
      { separator: true },
      { label: "Planilha de horas", href: "/projetos/horas" },
      { label: "Horas por pessoa", href: "/projetos/pessoas" },
    ],
  },
];

export async function TopBar() {
  const user = await currentUser();
  const hoje = today();
  const [company, overdueInv, overdueBills, submittedDocs, submittedExpenses, unrec, logo, lanca, minhas] = await Promise.all([
    prisma.company.findFirst(),
    prisma.document.count({ where: { type: "INVOICE", status: "AUTHORISED", amountDue: { gt: 0 }, dueDate: { lt: hoje } } }),
    prisma.document.count({ where: { type: "BILL", status: "AUTHORISED", amountDue: { gt: 0 }, dueDate: { lt: hoje } } }),
    prisma.document.groupBy({ by: ["type"], where: { status: "SUBMITTED" }, _count: { _all: true } }),
    prisma.expenseClaim.count({ where: { status: "SUBMITTED" } }),
    prisma.statementLine.count({ where: { status: "UNRECONCILED" } }),
    logoAtual(),
    podeLancarDespesa(user),
    aguardandoMinhaAprovacao(user), // spec 07 [X07]
  ]);
  const quick = menuDoPapel(MENU_CRIAR, { escrita: canWrite(user.role), despesa: lanca });
  const submitted = (type: string) => submittedDocs.find((d) => d.type === type)?._count._all ?? 0;
  const notifications = [
    unrec && { href: "/contabilidade/bancos", text: `${unrec} linhas do extrato para conciliar` },
    overdueInv && { href: "/vendas/faturas?aba=pagamento", text: `${overdueInv} faturas vencidas` },
    overdueBills && { href: "/compras/contas?aba=pagamento", text: `${overdueBills} contas a pagar vencidas` },
    minhas && { href: "/compras/contas?aba=aprovacao", text: `${minhas} ${minhas === 1 ? "documento aguarda" : "documentos aguardam"} a sua aprovação` },
    ...approvalNotifications({
      INVOICE: submitted("INVOICE"),
      BILL: submitted("BILL"),
      PURCHASE_ORDER: submitted("PURCHASE_ORDER"),
      CREDIT_NOTE: submitted("CREDIT_NOTE"),
      EXPENSE: submittedExpenses,
    }),
  ].filter(Boolean) as { href: string; text: string }[];

  return (
    <header className="sticky top-0 z-30 min-w-0 bg-brand-900 text-white shadow-sm lg:min-w-[auto]">
      <div className="flex h-12 min-w-0 items-stretch gap-2 px-2 sm:px-4 lg:min-w-[auto]">
        <MenuCelular nav={NAV} />
        <Link href="/" className="flex shrink-0 items-center pr-2 lg:shrink" aria-label="Início">
          <Logo />
        </Link>
        <span className="my-2.5 hidden items-center gap-2 rounded bg-white/10 px-2.5 text-[12.5px] font-medium text-white/90 2xl:flex">
          {logo && <img src={`/api/anexos/${logo.id}`} alt="" className="h-5 max-w-16 rounded-sm bg-white object-contain p-px" />}
          {company?.name ?? "Empresa"}
        </span>
        <MainNav nav={NAV} />
        <div className="ml-auto flex min-w-0 items-center gap-0.5 sm:gap-1">
          <div className="hidden items-center sm:flex">
            <Cronometro user={user} />
          </div>
          {quick.length > 0 && <MenuButton label={<Plus className="!size-[18px]" />} items={quick} variant="ghost" size="sm" className="text-white hover:bg-white/10 hover:text-white" />}
          <form action="/busca" className="relative hidden items-center xl:flex">
            <Search className="pointer-events-none absolute left-2 size-3.5 text-white/60" />
            <input name="q" maxLength={LIMITES.busca} placeholder="Buscar contatos, documentos…" aria-label="Busca global" className="h-8 w-44 rounded-md bg-white/10 pl-7 pr-2 text-[12.5px] text-white placeholder:text-white/55 focus:bg-white/15 focus:outline-none focus:ring-1 focus:ring-brand-400 2xl:w-56" />
          </form>
          <Link href="/busca" className="hidden rounded p-1.5 text-white/80 hover:bg-white/10 hover:text-white sm:block xl:hidden" aria-label="Buscar" title="Buscar">
            <Search className="size-[18px]" />
          </Link>
          <Atalhos atalhos={atalhosDoMenu(quick)} />
          <Link href="/ajuda" className="hidden rounded p-1.5 text-white/80 hover:bg-white/10 hover:text-white sm:block" aria-label="Ajuda" title="Ajuda">
            <CircleHelp className="size-[18px]" />
          </Link>
          <Popover
            label="Notificações"
            trigger={
              <span className="relative block">
                <Bell className="size-[18px]" />
                {notifications.length > 0 && <span className="absolute -right-1 -top-1 flex size-3.5 items-center justify-center rounded-full bg-rose-500 text-[9px] font-bold">{notifications.length}</span>}
              </span>
            }
          >
            <p className="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Notificações</p>
            {notifications.length === 0 && <p className="px-2 py-3 text-[13px] text-slate-500">Nada pendente.</p>}
            {notifications.map((n) => (
              <Link key={n.text} href={n.href} className="block rounded px-2 py-1.5 text-[13px] text-slate-700 hover:bg-slate-100">
                {n.text}
              </Link>
            ))}
          </Popover>
          <Popover
            label="Usuário"
            trigger={<span className="flex size-8 items-center justify-center rounded-full bg-amber-300 text-[12px] font-bold text-amber-950">{initials(user.name)}</span>}
          >
            <div className="px-2 pb-2 pt-1">
              <p className="font-semibold text-slate-800">{user.name}</p>
              <p className="text-[12px] text-slate-500">{user.email}</p>
              <p className="mt-1 inline-block rounded bg-brand-50 px-1.5 py-0.5 text-[11px] font-medium text-brand-800">{ROLE_LABEL[user.role]}</p>
            </div>
            <div className="border-t pt-1">
              <Link href="/perfil" className="block rounded px-2 py-1.5 text-[13px] text-slate-700 hover:bg-slate-100">
                Meu perfil
              </Link>
              <Link href="/configuracoes" className="block rounded px-2 py-1.5 text-[13px] text-slate-700 hover:bg-slate-100">
                Configurações
              </Link>
              <form action={sair}>
                <button className="w-full rounded px-2 py-1.5 text-left text-[13px] text-slate-700 hover:bg-slate-100">Sair</button>
              </form>
            </div>
          </Popover>
        </div>
      </div>
    </header>
  );
}
