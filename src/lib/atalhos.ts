// Atalhos de criação: menu + da barra superior (spec 12, N03).
import type { MenuItem } from "@/components/ui/menus";

/** Rota da despesa nova; fica aqui (sem banco) para o menu e os atalhos do cliente. */
export const ROTA_NOVA_DESPESA = "/compras/despesas/nova";

export const MENU_CRIAR: MenuItem[] = [
  { heading: "Criar" },
  { label: "Fatura", href: "/vendas/faturas/nova" },
  { label: "Nota de crédito", href: "/vendas/faturas/nova?tipo=nota" },
  { label: "Orçamento", href: "/vendas/orcamentos/novo" },
  { label: "Conta a pagar", href: "/compras/contas/nova" },
  { label: "Pedido de compra", href: "/compras/pedidos/novo" },
  { label: "Despesa", href: ROTA_NOVA_DESPESA },
  { separator: true },
  { label: "Pagamento avulso", href: "/contabilidade/bancos/avulso?tipo=pagamento" },
  { label: "Recebimento avulso", href: "/contabilidade/bancos/avulso?tipo=recebimento" },
  { label: "Transferência", href: "/contabilidade/bancos/transferir" },
  { separator: true },
  { label: "Contato", href: "/contatos/novo" },
  { label: "Lançamento manual", href: "/contabilidade/lancamentos/novo" },
  { label: "Enviar documento", href: "/contabilidade/documentos?enviar=1" },
  { label: "Projeto", href: "/projetos/novo" },
];

// Teclado (spec 12, N05): Alt+Shift + letra do nome em português. Alt sozinho fica de fora porque
// Alt+F e Alt+D já são do Chrome no Windows; Ctrl+Alt (AltGr) também, para não roubar caracteres.
export type Atalho = { tecla: string; rotulo: string; href: string };
export type EventoTecla = { key: string; code: string; altKey: boolean; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; repeat?: boolean; editavel: boolean };
export type AcaoAtalho = { tipo: "ir"; href: string } | { tipo: "busca" } | { tipo: "ajuda" } | null;

export const ATALHOS: Atalho[] = [
  { tecla: "F", rotulo: "Nova fatura", href: "/vendas/faturas/nova" },
  { tecla: "C", rotulo: "Nova conta a pagar", href: "/compras/contas/nova" },
  { tecla: "O", rotulo: "Novo orçamento", href: "/vendas/orcamentos/novo" },
  { tecla: "K", rotulo: "Novo contato", href: "/contatos/novo" },
  { tecla: "L", rotulo: "Novo lançamento manual", href: "/contabilidade/lancamentos/novo" },
  { tecla: "D", rotulo: "Nova despesa", href: "/compras/despesas/nova" },
];

/** O que a tecla pede, ou null. Dentro de campo de texto nada vale. */
export function atalhoDoEvento(e: EventoTecla, atalhos: Atalho[] = ATALHOS): AcaoAtalho {
  if (e.editavel || e.repeat || e.ctrlKey || e.metaKey) return null;
  if (e.altKey && e.shiftKey) {
    // e.code (posição da tecla) e não e.key: com Alt/Option o caractere muda conforme o teclado.
    const letra = /^Key([A-Z])$/.exec(e.code)?.[1];
    const a = letra ? atalhos.find((x) => x.tecla === letra) : undefined;
    return a ? { tipo: "ir", href: a.href } : null;
  }
  if (e.altKey) return null;
  if (e.key === "/") return { tipo: "busca" };
  if (e.key === "?") return { tipo: "ajuda" };
  return null;
}

/** Atalhos de quem está logado: só os que o menu + dele mostra (ex.: sem despesa para quem não lança). */
export function atalhosDoMenu(menu: MenuItem[]): Atalho[] {
  const hrefs = new Set(menu.flatMap((i) => ("href" in i ? [i.href] : [])));
  return ATALHOS.filter((a) => hrefs.has(a.href));
}

/** Menu + de quem está logado: tudo nele cria registro, então quem só lê fica sem nada; despesa só para quem lança. */
export function menuDoPapel(menu: MenuItem[], pode: { escrita: boolean; despesa: boolean }): MenuItem[] {
  if (!pode.escrita) return [];
  return pode.despesa ? menu : menu.filter((i) => !("href" in i) || i.href !== ROTA_NOVA_DESPESA);
}
