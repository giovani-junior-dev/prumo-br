import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { semearBase } from "../prisma/seed-base";

function criarPrismaFake() {
  const currencies = new Map<string, Record<string, unknown>>();
  const sequences = new Map<string, Record<string, unknown>>();
  const taxRates = new Map<string, { id: string; name: string; kind: string; components: unknown[] }>();
  const accounts = new Map<string, Record<string, unknown>>();
  const aliquotaNominal = new Map<number, Record<string, unknown>>();
  let seqId = 1;

  const client = {
    currency: {
      async upsert({ where, update, create }: { where: { code: string }; update: Record<string, unknown>; create: Record<string, unknown> }) {
        const cur = currencies.get(where.code);
        const val = cur ? { ...cur, ...update } : { ...create };
        currencies.set(where.code, val);
        return val;
      },
    },
    sequence: {
      async upsert({ where, update, create }: { where: { type: string }; update: Record<string, unknown>; create: Record<string, unknown> }) {
        const cur = sequences.get(where.type);
        const val = cur ? { ...cur, ...update } : { ...create };
        sequences.set(where.type, val);
        return val;
      },
    },
    taxRate: {
      async findFirst({ where }: { where: { name: string } }) {
        for (const t of taxRates.values()) {
          if (t.name === where.name) return t;
        }
        return null;
      },
      async create({ data }: { data: { name: string; kind: string; components?: { create: unknown[] } } }) {
        const id = `tax-${seqId++}`;
        const val = { id, name: data.name, kind: data.kind, components: data.components?.create ?? [] };
        taxRates.set(id, val);
        return val;
      },
    },
    account: {
      async upsert({ where, update, create }: { where: { code: string }; update: Record<string, unknown>; create: Record<string, unknown> }) {
        const cur = accounts.get(where.code);
        const val = cur ? { ...cur, ...update } : { id: `acc-${seqId++}`, ...create };
        accounts.set(where.code, val);
        return val;
      },
    },
    aliquotaNominal: {
      async upsert({ where, update, create }: { where: { ano: number }; update: Record<string, unknown>; create: Record<string, unknown> }) {
        const cur = aliquotaNominal.get(where.ano);
        const val = cur ? { ...cur, ...update } : { ...create };
        aliquotaNominal.set(where.ano, val);
        return val;
      },
    },
  };

  return {
    prisma: client as unknown as PrismaClient,
    currencies,
    sequences,
    taxRates,
    accounts,
    aliquotaNominal,
  };
}

describe("semearBase", () => {
  it("cria moedas, sequências, alíquotas e plano de contas com as contas de sistema, sem empresa ou usuário", async () => {
    const fake = criarPrismaFake();
    await semearBase(fake.prisma);

    expect(fake.currencies.has("BRL")).toBe(true);
    expect(fake.currencies.get("BRL")?.enabled).toBe(true);

    for (const tipo of ["INVOICE", "CREDIT_NOTE", "QUOTE", "PURCHASE_ORDER", "BILL", "JOURNAL", "EXPENSE"]) {
      expect(fake.sequences.has(tipo), `sequência ${tipo}`).toBe(true);
    }

    expect(fake.taxRates.size).toBeGreaterThanOrEqual(6);

    const systemKeys = new Set(
      Array.from(fake.accounts.values())
        .map((a) => a.systemKey)
        .filter(Boolean),
    );
    for (const k of ["AR", "AP", "TAX_PAYABLE", "TAX_RECOVERABLE", "EXPENSE_CLAIMS", "RETAINED", "INVENTORY", "CBS_RECUPERAR", "IBS_RECUPERAR", "CBS_RECOLHER", "IBS_RECOLHER", "REFORMA_DESPESA", "REFORMA_CREDITO"]) {
      expect(systemKeys.has(k), `conta de sistema ${k}`).toBe(true);
    }
  });

  it("semeia a alíquota nominal de 2026 (0.9 / 0.1 / 0) sem sobrescrever edição", async () => {
    const fake = criarPrismaFake();
    await semearBase(fake.prisma);
    expect(fake.aliquotaNominal.get(2026)).toEqual({ ano: 2026, cbs: 0.9, ibsUf: 0.1, ibsMun: 0 });
    fake.aliquotaNominal.set(2026, { ano: 2026, cbs: 7, ibsUf: 1, ibsMun: 1 });
    await semearBase(fake.prisma);
    expect(fake.aliquotaNominal.get(2026)).toEqual({ ano: 2026, cbs: 7, ibsUf: 1, ibsMun: 1 });
  });

  it("é idempotente: rodar duas vezes não duplica nenhum registro", async () => {
    const fake = criarPrismaFake();
    await semearBase(fake.prisma);
    const antes = {
      currencies: fake.currencies.size,
      sequences: fake.sequences.size,
      taxRates: fake.taxRates.size,
      accounts: fake.accounts.size,
    };

    await semearBase(fake.prisma);
    const depois = {
      currencies: fake.currencies.size,
      sequences: fake.sequences.size,
      taxRates: fake.taxRates.size,
      accounts: fake.accounts.size,
    };

    expect(depois).toEqual(antes);
  });
});
