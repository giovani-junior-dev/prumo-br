import { prisma } from "@/lib/db";
import { endOfMonth, startOfMonth, toInput, today } from "@/lib/contabil/datas";
import { Input, Select } from "@/components/ui/input";

/** Filtros dos relatórios de projeto: projeto, período, pessoa e faturável, conforme o relatório. */
export async function FiltrosProjetos({ slug, sp }: { slug: string; sp: Record<string, string> }) {
  const hoje = today();
  const [projects, users] = await Promise.all([
    prisma.project.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    slug === "horas-detalhadas" ? prisma.user.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }) : [],
  ]);
  const periodo = (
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
  );
  if (slug === "projeto-detalhes")
    return (
      <label className="w-full sm:w-auto">
        <span className="field-label">Projeto</span>
        <Select name="projeto" defaultValue={sp.projeto ?? ""} className="w-full sm:w-80">
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </label>
    );
  if (slug === "projetos-financeiro") return periodo;
  if (slug === "projetos-resumo")
    return (
      <label>
        <span className="field-label">Status</span>
        <Select name="status" defaultValue={sp.status ?? ""} className="w-48">
          <option value="">Todos</option>
          <option value="DRAFT">Rascunho</option>
          <option value="IN_PROGRESS">Em andamento</option>
          <option value="CLOSED">Encerrados</option>
        </Select>
      </label>
    );
  return (
    <>
      {periodo}
      <label>
        <span className="field-label">Pessoa</span>
        <Select name="usuario" defaultValue={sp.usuario ?? ""} className="w-48">
          <option value="">Todas</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </Select>
      </label>
      <label className="w-full sm:w-auto">
        <span className="field-label">Projeto</span>
        <Select name="projeto" defaultValue={sp.projeto ?? ""} className="w-full sm:w-56">
          <option value="">Todos</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </label>
      <label>
        <span className="field-label">Faturável</span>
        <Select name="faturavel" defaultValue={sp.faturavel ?? ""} className="w-32">
          <option value="">Todas</option>
          <option value="sim">Sim</option>
          <option value="nao">Não</option>
        </Select>
      </label>
    </>
  );
}
