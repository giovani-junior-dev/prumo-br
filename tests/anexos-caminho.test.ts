// B2 e B3 (spec correcoes-bughunter): contenção de caminho em caminhoDoAnexo, lerAnexo e apagarAnexo.
import path from "node:path";
import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("@/lib/db", () => {
  const achados: Record<string, unknown> = {};
  return {
    prisma: {
      attachment: {
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => achados[where.id] ?? null),
        delete: vi.fn(async () => ({})),
      },
      document: { findUnique: vi.fn() },
      company: { findFirst: vi.fn() },
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({ attachment: { delete: async () => ({}) } })),
    },
    prismaBase: {},
    __achados: achados,
  };
});
vi.mock("@/lib/auditoria", () => ({ registrar: vi.fn(async () => ({})) }));
vi.mock("@/lib/contexto", () => ({ usuarioAtual: () => ({ userName: "tester", role: "ADMIN" }), comUsuario: (u: unknown, fn: () => unknown) => fn() }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...real,
    rm: vi.fn(async () => undefined),
    writeFile: vi.fn(async () => undefined),
    mkdir: vi.fn(async () => undefined),
    readFile: vi.fn(async () => new Uint8Array([1, 2, 3])),
  };
});
vi.mock("@/lib/permissoes", () => ({
  ALL_ROLES: ["ADMIN", "GESTOR", "LEITOR"],
  WRITE_ROLES: ["ADMIN", "GESTOR"],
  requireApi: vi.fn(async () => ({ userName: "tester", role: "ADMIN" })),
}));

const HEX32 = "a".repeat(32);
const REL = `2026/01/${HEX32}`;

describe("caminhoDoAnexo (A5)", () => {
  it("aceita aaaa/mm/<32 hex>", async () => {
    const { caminhoDoAnexo, pastaAnexos } = await import("@/lib/anexos");
    expect(caminhoDoAnexo(REL)).toBe(`${pastaAnexos()}${path.sep}${REL.split("/").join(path.sep)}`);
  });

  it("recusa ../x, id curto e caminho absoluto", async () => {
    const { caminhoDoAnexo } = await import("@/lib/anexos");
    expect(() => caminhoDoAnexo("../x")).toThrow("Caminho de anexo inválido.");
    expect(() => caminhoDoAnexo("2026/01/abc")).toThrow("Caminho de anexo inválido.");
    expect(() => caminhoDoAnexo("C:/temp/x")).toThrow("Caminho de anexo inválido.");
  });
});

describe("lerAnexo e apagarAnexo com path inválido (A5)", () => {
  beforeEach(async () => {
    const db = (await import("@/lib/db")) as unknown as { __achados: Record<string, unknown> };
    db.__achados["a1"] = {
      id: "a1",
      ownerType: "COMPANY",
      ownerId: null,
      fileName: "logo.svg",
      mime: "image/svg+xml",
      path: "../x",
    };
  });

  it("lerAnexo devolve null para path inválido (vira 404)", async () => {
    const { lerAnexo } = await import("@/lib/anexos");
    expect(await lerAnexo("a1")).toBeNull();
  });

  it("apagarAnexo apaga o registro e não toca no disco", async () => {
    const fs = await import("node:fs/promises");
    const { apagarAnexo } = await import("@/lib/anexos");
    expect(await apagarAnexo("a1")).toBe(true);
    expect(fs.rm).not.toHaveBeenCalled();
  });
});

describe("B2: GET /api/anexos/[id] com SVG", () => {
  beforeEach(async () => {
    const db = (await import("@/lib/db")) as unknown as { __achados: Record<string, unknown> };
    db.__achados["svg1"] = {
      id: "svg1",
      ownerType: "COMPANY",
      ownerId: null,
      fileName: "logo.svg",
      mime: "image/svg+xml",
      path: REL,
    };
  });

  it("responde Content-Disposition: attachment e mantém o CSP sandbox", async () => {
    const { GET } = await import("@/app/api/anexos/[id]/route");
    const r = await GET(new Request("http://x/api/anexos/svg1"), { params: Promise.resolve({ id: "svg1" }) });
    expect(r.headers.get("Content-Disposition")).toContain("attachment");
    expect(r.headers.get("Content-Security-Policy")).toContain("sandbox");
  });

  it("imagem png continua inline", async () => {
    const db = (await import("@/lib/db")) as unknown as { __achados: Record<string, unknown> };
    db.__achados["png1"] = { id: "png1", ownerType: "COMPANY", ownerId: null, fileName: "logo.png", mime: "image/png", path: REL };
    const { GET } = await import("@/app/api/anexos/[id]/route");
    const r = await GET(new Request("http://x/api/anexos/png1"), { params: Promise.resolve({ id: "png1" }) });
    expect(r.headers.get("Content-Disposition")).toContain("inline");
  });
});
