import { DocumentPage } from "@/components/documentos/pagina";

export default async function Detalhe({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  return <DocumentPage id={id} expected={["INVOICE", "CREDIT_NOTE"]} editar={sp.editar === "1"} />;
}
