import { listarAnexos } from "@/lib/anexos";
import { AnexosLista } from "./anexos-lista";

/** Anexos de um registro: lista, envio por arrastar ou escolher e prévia. `write` libera envio e exclusão; `aceitos` restringe a escolha de arquivo (ex.: ".png,.svg"). */
export async function Anexos({ ownerType, ownerId, write, aceitos, titulo }: { ownerType: string; ownerId: string; write: boolean; aceitos?: string; titulo?: string }) {
  const itens = await listarAnexos(ownerType, ownerId);
  return (
    <AnexosLista
      ownerType={ownerType}
      ownerId={ownerId}
      write={write}
      aceitos={aceitos}
      titulo={titulo}
      itens={itens.map((a) => ({ id: a.id, fileName: a.fileName, mime: a.mime, size: a.size, uploadedBy: a.uploadedBy, createdAt: a.createdAt.toISOString() }))}
    />
  );
}
