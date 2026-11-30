import { DocumentPage } from "@/components/documentos/pagina";
import { LinhasImobilizado } from "@/components/ativos/linhas-imobilizado";

export default async function Detalhe({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <>
      <DocumentPage id={id} expected={["BILL"]} />
      <LinhasImobilizado documentId={id} />
    </>
  );
}
