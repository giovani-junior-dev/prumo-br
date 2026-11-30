import { NewDocumentPage } from "@/components/documentos/pagina";
import type { SearchParams } from "@/lib/utils";

export default async function Novo({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const contato = typeof sp.contato === "string" ? sp.contato : undefined;
  const projeto = typeof sp.projeto === "string" ? sp.projeto : undefined;
  return <NewDocumentPage type={"PURCHASE_ORDER"} contactId={contato} projectId={projeto} />;
}
