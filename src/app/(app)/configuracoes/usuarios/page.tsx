import { Mail, Plus } from "lucide-react";
import { prisma } from "@/lib/db";
import { exigirAdmin, ROLE_LABEL, type Role } from "@/lib/permissoes";
import { formatDate } from "@/lib/contabil/datas";
import { PageHeader, Page, Avatar, Alert } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ActionForm, ActionButton, FormDialog, Submit } from "@/components/ui/form";
import { Field, Input, Select } from "@/components/ui/input";
import { criarUsuario, alterarUsuario } from "@/app/acoes/config";
import { convidarUsuario } from "@/app/acoes/usuarios";
import { DialogoComLink } from "@/components/configuracoes/link-gerado";
import { salvarCustoHora } from "@/app/acoes/horas";
import { LIMITES } from "@/lib/limites";
import { SENHA_MINIMA } from "@/lib/senha";
import { estadoEndereco } from "@/lib/servicos/servidor";
import { usuariosDemoAtivos } from "@/lib/servicos/demo";

export const metadata = { title: "Usuários e permissões" };

const PERMS: [string, boolean, boolean, boolean][] = [
  ["Ver painéis, documentos e relatórios", true, true, true],
  ["Criar e aprovar faturas, contas e pagamentos", true, true, false],
  ["Conciliar banco e lançar manualmente", true, true, false],
  ["Plano de contas, impostos e moedas", true, false, false],
  ["Usuários e dados da empresa", true, false, false],
];

// T4 e T6 (spec configuracao-servidor): endereço não confirmado e usuários de demonstração ativos.
const AVISO_ENDERECO = "O endereço do sistema não foi confirmado: o link pode não abrir de fora desta máquina. Confirme em Configurações › Servidor.";
const AVISO_DEMO = "Há usuários de demonstração (@aurora.example) ativos. Desative-os antes de usar o sistema de verdade.";

export default async function Usuarios() {
  const me = await exigirAdmin("/configuracoes");
  const admin = me.role === "ADMIN";
  const [users, endereco, demoAtivos] = await Promise.all([prisma.user.findMany({ orderBy: { name: "asc" } }), estadoEndereco(), usuariosDemoAtivos()]);
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Configurações", href: "/configuracoes" }]}
        title="Usuários e permissões"
        actions={
          admin && (
            <span className="flex gap-2">
              <DialogoComLink
                title="Convidar usuário"
                description="A pessoa recebe um link por e-mail para criar a própria senha. O link vale 7 dias."
                action={convidarUsuario}
                submitLabel="Convidar"
                rotuloLink="Link do convite"
                trigger={
                  <Button>
                    <Mail /> Convidar usuário
                  </Button>
                }
              >
                <Field label="Nome">
                  <Input name="name" required />
                </Field>
                <Field label="E-mail">
                  <Input name="email" type="email" required />
                </Field>
                <Field label="Papel">
                  <Select name="role" defaultValue="FINANCEIRO">
                    {Object.entries(ROLE_LABEL).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </Select>
                </Field>
              </DialogoComLink>
              <FormDialog
                title="Novo usuário com senha"
                description="Para quem não recebe e-mail: você define a senha inicial e a pessoa troca depois em Meu perfil."
                action={criarUsuario}
                trigger={
                  <Button variant="outline">
                    <Plus /> Definir senha
                  </Button>
                }
              >
                <Field label="Nome">
                  <Input name="name" required />
                </Field>
                <Field label="E-mail">
                  <Input name="email" type="email" required />
                </Field>
                <Field label="Senha inicial" hint={`Mínimo de ${SENHA_MINIMA} caracteres`}>
                  <Input name="password" type="password" required minLength={SENHA_MINIMA} maxLength={LIMITES.senha} />
                </Field>
                <Field label="Papel">
                  <Select name="role" defaultValue="FINANCEIRO">
                    {Object.entries(ROLE_LABEL).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </Select>
                </Field>
              </FormDialog>
            </span>
          )
        }
      />
      <Page narrow className="max-w-[960px] space-y-4">
        {endereco.aviso && <Alert tone="warning">{AVISO_ENDERECO}</Alert>}
        {demoAtivos > 0 && <Alert tone="warning">{AVISO_DEMO}</Alert>}
        {!admin && <Alert tone="warning">Só administradores gerenciam usuários.</Alert>}
        <div className="card overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="border-b bg-slate-50/80">
              <tr>
                <th className="th">Usuário</th>
                <th className="th">Papel</th>
                <th className="th">Situação</th>
                <th className="th">Desde</th>
                {admin && <th className="th">Custo por hora</th>}
                <th className="th" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="td">
                    <span className="flex items-center gap-2">
                      <Avatar name={u.name} className="rounded-full" />
                      <span>
                        <b className="text-slate-800">{u.name}</b>
                        {u.id === me.id && <span className="text-slate-500"> (você)</span>}
                        <span className="block text-[12px] text-slate-500">{u.email}</span>
                      </span>
                    </span>
                  </td>
                  <td className="td">
                    {admin && u.id !== me.id ? (
                      <ActionForm action={alterarUsuario} className="flex items-center gap-1">
                        <input type="hidden" name="id" value={u.id} />
                        <input type="hidden" name="op" value="papel" />
                        <Select name="role" defaultValue={u.role} className="h-7 w-44">
                          {Object.entries(ROLE_LABEL).map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                        </Select>
                        <Submit size="sm" variant="outline">
                          Salvar
                        </Submit>
                      </ActionForm>
                    ) : (
                      ROLE_LABEL[u.role as Role]
                    )}
                  </td>
                  <td className="td">{u.active ? <Badge tone="success">Ativo</Badge> : <Badge>Inativo</Badge>}</td>
                  <td className="td tabular-nums text-slate-600">{formatDate(u.createdAt)}</td>
                  {admin && (
                    <td className="td">
                      <ActionForm action={salvarCustoHora} className="flex items-center gap-1">
                        <input type="hidden" name="userId" value={u.id} />
                        <Input name="costRate" defaultValue={u.costRate === null ? "" : (u.costRate / 100).toFixed(2).replace(".", ",")} placeholder="R$ 0,00" aria-label={`Custo por hora de ${u.name}`} className="h-7 w-24" />
                        <Submit size="sm" variant="outline">
                          Salvar
                        </Submit>
                      </ActionForm>
                    </td>
                  )}
                  <td className="td text-right">
                    {admin && (
                      <span className="flex justify-end gap-1">
                        <FormDialog title={`Nova senha para ${u.name}`} action={alterarUsuario} trigger={<Button size="sm" variant="ghost">Senha</Button>}>
                          <input type="hidden" name="id" value={u.id} />
                          <input type="hidden" name="op" value="senha" />
                          {u.id === me.id && (
                            <Field label="Senha atual">
                              <Input name="current" type="password" autoComplete="current-password" required />
                            </Field>
                          )}
                          <Field label="Nova senha">
                            <Input name="password" type="password" minLength={SENHA_MINIMA} maxLength={LIMITES.senha} required />
                          </Field>
                        </FormDialog>
                        {u.id !== me.id && (
                          <ActionButton action={alterarUsuario} fields={{ id: u.id, op: "ativo" }} size="sm" variant="ghost">
                            {u.active ? "Desativar" : "Ativar"}
                          </ActionButton>
                        )}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card">
          <h2 className="border-b px-4 py-3 font-semibold text-slate-800">O que cada papel pode fazer</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
            <thead className="border-b bg-slate-50/80">
              <tr>
                <th className="th">Permissão</th>
                <th className="th text-center">Administrador</th>
                <th className="th text-center">Financeiro</th>
                <th className="th text-center">Somente leitura</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {PERMS.map(([p, a, f, l]) => (
                <tr key={p}>
                  <td className="td">{p}</td>
                  {[a, f, l].map((v, i) => (
                    <td key={i} className={`td text-center ${v ? "text-emerald-700" : "text-slate-300"}`}>
                      {v ? "✓" : "—"}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      </Page>
    </>
  );
}
