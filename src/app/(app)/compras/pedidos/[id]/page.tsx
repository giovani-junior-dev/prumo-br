import { DocumentPage } from "@/components/documentos/pagina";

export default async function Detalhe({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <DocumentPage id={id} expected={["PURCHASE_ORDER"]} />;
}
