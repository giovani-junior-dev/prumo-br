import { NewDocumentPage } from "@/components/documentos/pagina";
import type { SearchParams } from "@/lib/utils";

export default async function Novo({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const contato = typeof sp.contato === "string" ? sp.contato : undefined;
  const projeto = typeof sp.projeto === "string" ? sp.projeto : undefined;
  const item = typeof sp.item === "string" ? sp.item : undefined;
  const orcamento = typeof sp.orcamento === "string" ? sp.orcamento : undefined;
  return <NewDocumentPage type={sp.tipo === "nota" ? "CREDIT_NOTE" : "INVOICE"} contactId={contato} projectId={projeto} itemId={item} sourceId={orcamento} recurring={sp.recorrente === "1"} />;
}
