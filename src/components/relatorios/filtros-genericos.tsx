// Filtros da página genérica de relatório, conforme a lista `filters` do registro.
import { prisma } from "@/lib/db";
import { endOfMonth, startOfMonth, startOfYear, toInput, today } from "@/lib/contabil/datas";
import { Input, Select } from "@/components/ui/input";
import type { FilterKind } from "@/lib/servicos/relatorios/registro";
import { BasisFilter, PeriodsFilter } from "./filtros";
import { MONTHS } from "@/lib/contabil/orcamento";
import { categoriasAtivas } from "@/lib/servicos/rastreio";
import { regimePadrao } from "@/lib/servicos/relatorios/parametros";
import { clientesComFaturaveis } from "@/lib/servicos/faturaveis";

const ORIGENS: [string, string][] = [
  ["", "Todas"],
  ["MANUAL", "Lançamento manual"],
  ["INVOICE", "Fatura"],
  ["CREDIT_NOTE", "Nota de crédito"],
  ["BILL", "Conta a pagar"],
  ["PAYMENT", "Pagamento"],
  ["BANK", "Banco"],
  ["TRANSFER", "Transferência"],
  ["EXPENSE", "Despesa"],
  ["EXPENSE_PAYMENT", "Reembolso de despesa"],
  ["ALLOCATION", "Crédito aplicado"],
];

/** Uma lista por categoria de rastreio ativa (posição 1 → rastreio1, posição 2 → rastreio2). */
export async function TrackingFilter({ sp }: { sp: Record<string, string> }) {
  const cats = await categoriasAtivas();
  return (
    <>
      {cats.map((c) => {
        const name = c.position === 2 ? "rastreio2" : "rastreio1";
        return (
          <label key={c.id}>
            <span className="field-label">{c.name}</span>
            <Select name={name} defaultValue={sp[name] ?? ""} className="w-44">
              <option value="">Todas</option>
              {c.options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          </label>
        );
      })}
    </>
  );
}

export async function GenericFilters({ kinds, sp }: { kinds: FilterKind[]; sp: Record<string, string> }) {
  const hoje = today();
  const has = (k: FilterKind) => kinds.includes(k);
  const budgets = has("orcamento") ? await prisma.budget.findMany({ orderBy: [{ year: "desc" }, { name: "asc" }] }) : [];
  const banks = has("banco") || has("banco-um") ? await prisma.bankAccount.findMany({ include: { account: true }, orderBy: { account: { code: "asc" } } }) : [];
  // spec 13 [Z9]: o filtro "Cliente" (despesas faturáveis) lista quem tem despesa a repassar
  const clientes = has("cliente") ? await clientesComFaturaveis() : [];
  if (has("cliente") && sp.contato && !clientes.some((c) => c.id === sp.contato)) {
    const escolhido = await prisma.contact.findUnique({ where: { id: sp.contato }, select: { id: true, name: true } });
    if (escolhido) clientes.unshift(escolhido); // o escolhido continua no seletor mesmo sem nada em aberto
  }
  return (
    <>
      {has("periodo") && (
        <>
          <label>
            <span className="field-label">De</span>
            <Input type="date" name="inicio" defaultValue={sp.inicio ?? toInput(startOfMonth(hoje))} className="w-40" />
          </label>
          <label>
            <span className="field-label">Até</span>
            <Input type="date" name="fim" defaultValue={sp.fim ?? toInput(endOfMonth(hoje))} className="w-40" />
          </label>
        </>
      )}
      {has("data") && (
        <label>
          <span className="field-label">Posição em</span>
          <Input type="date" name="data" defaultValue={sp.data ?? toInput(hoje)} className="w-40" />
        </label>
      )}
      {has("comparar") && (
        <>
          <label className="w-full sm:w-auto">
            <span className="field-label">Comparar com</span>
            <Select name="comparar" defaultValue={sp.comparar ?? ""} className="w-full sm:w-56">
              <option value="">Nenhum</option>
              <option value="anterior">Período anterior</option>
              <option value="ano">Mesmo período do ano anterior</option>
            </Select>
          </label>
          <PeriodsFilter value={sp.periodos} />
        </>
      )}
      {has("regime") && <BasisFilter value={sp.regime} padrao={await regimePadrao()} />}
      {has("rastreio") && <TrackingFilter sp={sp} />}
      {(has("banco") || has("banco-um")) && (
        <label className="w-full sm:w-auto">
          <span className="field-label">Conta bancária</span>
          <Select name="banco" defaultValue={sp.banco ?? (has("banco-um") ? banks[0]?.id : "")} className="w-full sm:w-72">
            {has("banco") && <option value="">Todas</option>}
            {banks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.account.name}
              </option>
            ))}
          </Select>
        </label>
      )}
      {has("dias") && (
        <label>
          <span className="field-label">Há mais de (dias)</span>
          <Input type="number" min={0} name="dias" defaultValue={sp.dias ?? "7"} className="w-28" />
        </label>
      )}
      {has("limite") && (
        <label>
          <span className="field-label">Valor redondo a partir de (R$)</span>
          <Input name="limite" defaultValue={sp.limite ?? "5.000,00"} className="w-40" />
        </label>
      )}
      {has("origem") && (
        <label className="w-full sm:w-auto">
          <span className="field-label">Origem</span>
          <Select name="origem" defaultValue={sp.origem ?? ""} className="w-full sm:w-52">
            {ORIGENS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </label>
      )}
      {has("origem") && (
        <label>
          <span className="field-label">Situação</span>
          <Select name="situacao" defaultValue={sp.situacao ?? ""} className="w-40">
            <option value="">Todas</option>
            <option value="POSTED">Efetivado</option>
            <option value="DRAFT">Rascunho</option>
            <option value="VOIDED">Anulado</option>
          </Select>
        </label>
      )}
      {has("status-doc") && (
        <label>
          <span className="field-label">Situação</span>
          <Select name="status" defaultValue={sp.status ?? ""} className="w-48">
            <option value="">Aprovados e pagos</option>
            <option value="DRAFT">Rascunho</option>
            <option value="SUBMITTED">Aguardando aprovação</option>
            <option value="AUTHORISED">Em aberto</option>
            <option value="PAID">Pagos</option>
            <option value="VOIDED">Anulados</option>
          </Select>
        </label>
      )}
      {has("status-despesa") && (
        <label>
          <span className="field-label">Situação</span>
          <Select name="status" defaultValue={sp.status ?? ""} className="w-48">
            <option value="">Todas</option>
            <option value="DRAFT">Rascunho</option>
            <option value="SUBMITTED">Aguardando aprovação</option>
            <option value="APPROVED">Aprovada</option>
            <option value="PAID">Paga</option>
            <option value="DECLINED">Recusada</option>
          </Select>
        </label>
      )}
      {has("agrupar-despesa") && (
        <label>
          <span className="field-label">Agrupar por</span>
          <Select name="agrupar" defaultValue={sp.agrupar ?? "status"} className="w-40">
            <option value="status">Situação</option>
            <option value="pessoa">Pessoa</option>
            <option value="conta">Conta</option>
          </Select>
        </label>
      )}
      {has("cliente") && (
        <label className="w-full sm:w-auto">
          <span className="field-label">Cliente</span>
          <Select name="contato" defaultValue={sp.contato ?? ""} className="w-full sm:w-56">
            <option value="">Todos</option>
            {clientes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </label>
      )}
      {has("orcamento") && (
        <label className="w-full sm:w-auto">
          <span className="field-label">Orçamento</span>
          <Select name="orcamento" defaultValue={sp.orcamento ?? (budgets.find((b) => b.status === "ACTIVE") ?? budgets.find((b) => b.status === "DRAFT"))?.id ?? ""} className="w-full sm:w-64">
            {budgets.length === 0 && <option value="">Nenhum orçamento</option>}
            {budgets.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} ({b.year})
              </option>
            ))}
          </Select>
        </label>
      )}
      {has("mes") && (
        <label>
          <span className="field-label">Até o mês</span>
          <Select name="mes" defaultValue={sp.mes ?? String(hoje.getUTCMonth() + 1)} className="w-28">
            {MONTHS.map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            ))}
          </Select>
        </label>
      )}
      {has("periodo") && (
        <div className="flex gap-1 self-center text-[12.5px]">
          <a className="link" href={`?inicio=${toInput(startOfMonth(hoje))}&fim=${toInput(endOfMonth(hoje))}`}>
            Este mês
          </a>
          <span className="text-slate-300">·</span>
          <a className="link" href={`?inicio=${toInput(startOfYear(hoje))}&fim=${toInput(hoje)}`}>
            Ano até hoje
          </a>
        </div>
      )}
    </>
  );
}
