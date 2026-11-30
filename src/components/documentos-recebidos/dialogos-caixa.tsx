"use client";
import { createContext, useContext, useState } from "react";
import { anexarDocumento, criarDespesaDoDocumento, criarRegistroDoDocumento, moverDocumento } from "@/app/acoes/documentos-recebidos";
import { Button } from "@/components/ui/button";
import { FormDialog } from "@/components/ui/form";
import { Field, Input, Select } from "@/components/ui/input";
import { BuscaRegistro } from "./busca-registro";

type Opcao = { id: string; name: string };
type AcaoArquivo = "BILL" | "INVOICE" | "despesa" | "anexar" | "mover";
type Aberto = { acao: AcaoArquivo; arquivo: { id: string; xml: boolean } };

const Abrir = createContext<(a: Aberto) => void>(() => undefined);

/**
 * Diálogos das ações de cada arquivo da caixa, uma vez por página (spec 14, R34): as listas de
 * contatos, contas, registros e pastas vão ao navegador uma vez, não uma por arquivo. Cada linha
 * abre o diálogo com `<BotaoDaCaixa>`.
 */
export function DialogosDaCaixa({
  children,
  fornecedores,
  clientes,
  contasDespesa,
  registros,
  pastas,
  hoje,
}: {
  children: React.ReactNode;
  fornecedores: Opcao[];
  clientes: Opcao[];
  contasDespesa: { id: string; code: string; name: string }[];
  registros: { valor: string; rotulo: string }[];
  pastas: Opcao[];
  /** Data de hoje (aaaa-mm-dd) para a despesa. */
  hoje: string;
}) {
  const [aberto, setAberto] = useState<Aberto | null>(null);
  const comum = { open: true, onOpenChange: (o: boolean) => !o && setAberto(null) };
  const a = aberto?.arquivo;
  const id = a && <input type="hidden" name="id" value={a.id} />;
  return (
    <Abrir.Provider value={setAberto}>
      {children}
      {aberto?.acao === "BILL" && a && (
        <FormDialog {...comum} title="Criar conta a pagar" description="Cria a conta em rascunho com o arquivo anexado e abre o editor." action={criarRegistroDoDocumento} submitLabel="Criar e abrir">
          {id}
          <input type="hidden" name="tipo" value="BILL" />
          {a.xml && (
            <p className="rounded-md bg-sky-50 px-3 py-2 text-[12px] text-sky-800">
              XML de NF-e: a conta sai preenchida com o fornecedor (achado ou criado pelo CNPJ), os itens, o total, o vencimento da primeira duplicata e a chave da nota. Para revisar antes, use{" "}
              <a className="link" href={`/compras/contas/nfe?arquivos=${a.id}`}>
                Conta a partir da NF-e
              </a>
              .
            </p>
          )}
          <Field label={a.xml ? "Fornecedor (vazio = pelo CNPJ da nota)" : "Fornecedor"}>
            <Select name="contactId" required={!a.xml}>
              {a.xml && <option value="">Pelo CNPJ da nota</option>}
              {fornecedores.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
        </FormDialog>
      )}
      {aberto?.acao === "INVOICE" && (
        <FormDialog {...comum} title="Criar fatura" description="Cria a fatura em rascunho com o arquivo anexado e abre o editor." action={criarRegistroDoDocumento} submitLabel="Criar e abrir">
          {id}
          <input type="hidden" name="tipo" value="INVOICE" />
          <Field label="Cliente">
            <Select name="contactId" required>
              {clientes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
        </FormDialog>
      )}
      {aberto?.acao === "despesa" && (
        <FormDialog {...comum} title="Criar despesa" description="Grava a despesa em rascunho com o arquivo como comprovante." action={criarDespesaDoDocumento} submitLabel="Criar despesa">
          {id}
          <Field label="Favorecido">
            <Input name="payee" required />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Data">
              <Input type="date" name="date" defaultValue={hoje} required />
            </Field>
            <Field label="Valor (R$)">
              <Input name="amount" placeholder="0,00" className="text-right" required />
            </Field>
          </div>
          <Field label="Conta">
            <Select name="accountId" required>
              {contasDespesa.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} · {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Descrição">
            <Input name="description" />
          </Field>
        </FormDialog>
      )}
      {aberto?.acao === "anexar" && (
        <FormDialog {...comum} title="Anexar a um registro" action={anexarDocumento} submitLabel="Anexar" wide>
          {id}
          <BuscaRegistro registros={registros} />
        </FormDialog>
      )}
      {aberto?.acao === "mover" && (
        <FormDialog {...comum} title="Mover para pasta" action={moverDocumento} submitLabel="Mover">
          {id}
          <Field label="Pasta">
            <Select name="pastaId" defaultValue="">
              <option value="">Caixa de entrada</option>
              {pastas.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
        </FormDialog>
      )}
    </Abrir.Provider>
  );
}

/** Botão da linha que abre um dos diálogos de `<DialogosDaCaixa>` para este arquivo. */
export function BotaoDaCaixa({ acao, arquivo, children }: { acao: AcaoArquivo; arquivo: { id: string; xml: boolean }; children: React.ReactNode }) {
  const abrir = useContext(Abrir);
  return (
    <Button type="button" size="sm" variant="ghost" onClick={() => abrir({ acao, arquivo })}>
      {children}
    </Button>
  );
}
