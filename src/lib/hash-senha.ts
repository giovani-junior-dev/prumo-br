// Hash e conferência de senha (spec: seguranca-acesso). argon2id novo; bcrypt antigo é conferido
// aqui e convertido no login (rehash). bcryptjs fica só neste arquivo. Este é o único lugar com
// import de bcryptjs, exceto prisma/seed.ts.
import argon2 from "@node-rs/argon2";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";
import { senhaFraca } from "@/lib/forca-senha";

export const PARAMETROS_ARGON2 = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const; // algoritmo argon2id

export class SenhaOcupada extends Error {
  constructor() {
    super("Muitos acessos ao mesmo tempo. Tente de novo em instantes.");
  }
}

export const gerarHash = (senha: string) => argon2.hash(senha, PARAMETROS_ARGON2);

const BCrypt = /^\$2[aby]\$/;

export function precisaRehash(hash: string): boolean {
  return !(hash.startsWith("$argon2id$") && hash.includes("m=19456,t=2,p=1"));
}

// Semáforo do processo: argon2 e bcrypt custam memória e CPU; sem limite, uma rajada de logins
// esgota o servidor. Fila geral: 4 conferências ao mesmo tempo + 8 esperando por até 2 s. Fila
// reservada (aparelho conhecido): 2 vagas só dela, com a mesma fila e a mesma espera.
export const LIMITE_CONFERENCIAS = 4;
const VAGAS_RESERVADAS = 2;
const FILA_MAXIMA = 8;
const ESPERA_MAXIMA_MS = 2000;

const SEMAFORO = { ativos: 0, reservadosAtivos: 0, esperando: 0 };

/** Estado atual do semáforo, para os testes (e diagnóstico). */
export const estadoSemaforo = () => ({ ...SEMAFORO });

interface Espera {
  reservado: boolean;
  entrar: () => void;
  desistir: (e: SenhaOcupada) => void;
}

const fila: Espera[] = [];

function tirar(e: Espera) {
  const i = fila.indexOf(e);
  if (i >= 0) {
    fila.splice(i, 1);
    SEMAFORO.esperando--;
    return true;
  }
  return false;
}

function pump() {
  for (let i = 0; i < fila.length; ) {
    const e = fila[i];
    const livre = e.reservado ? SEMAFORO.reservadosAtivos < VAGAS_RESERVADAS : SEMAFORO.ativos < LIMITE_CONFERENCIAS;
    if (!livre) {
      i++;
      continue;
    }
    tirar(e);
    if (e.reservado) SEMAFORO.reservadosAtivos++;
    else SEMAFORO.ativos++;
    e.entrar();
  }
}

/** Ocupa uma vaga (reservada ou geral), com teto de espera e da fila; SenhaOcupada quando não há. */
function adquirir(reservado: boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    let dentro = false;
    const e: Espera = {
      reservado,
      entrar: () => {
        dentro = true;
        clearTimeout(t);
        resolve();
      },
      desistir: (erro) => {
        if (dentro) return;
        dentro = true;
        clearTimeout(t);
        reject(erro);
      },
    };
    const t = setTimeout(() => {
      tirar(e);
      e.desistir(new SenhaOcupada());
    }, ESPERA_MAXIMA_MS);
    const livre = reservado ? SEMAFORO.reservadosAtivos < VAGAS_RESERVADAS : SEMAFORO.ativos < LIMITE_CONFERENCIAS;
    if (livre) {
      dentro = true;
      clearTimeout(t);
      if (reservado) SEMAFORO.reservadosAtivos++;
      else SEMAFORO.ativos++;
      resolve();
      return;
    }
    if (SEMAFORO.esperando >= FILA_MAXIMA) {
      dentro = true;
      clearTimeout(t);
      reject(new SenhaOcupada());
      return;
    }
    SEMAFORO.esperando++;
    fila.push(e);
  });
}

function liberar(reservado: boolean) {
  if (reservado) SEMAFORO.reservadosAtivos--;
  else SEMAFORO.ativos--;
  pump();
}

/** Conferência da senha por baixo do semáforo: argon2id nativo, bcrypt antigo, resto recusa. */
const conferirHash = async (senha: string, hash: string): Promise<boolean> => {
  if (hash.startsWith("$argon2")) return argon2.verify(hash, senha);
  if (BCrypt.test(hash)) return bcrypt.compare(senha, hash);
  return false;
};

/**
 * Confere a senha contra o hash (argon2id ou bcrypt antigo), dentro do semáforo. `opts.reservado`
 * usa as 2 vagas da fila reservada (aparelho conhecido). Encheu fila ou esperou demais: SenhaOcupada.
 */
export async function conferirSenha(senha: string, hash: string, opts?: { reservado?: boolean }): Promise<boolean> {
  const reservado = !!opts?.reservado;
  await adquirir(reservado);
  try {
    return await conferirHash(senha, hash);
  } finally {
    liberar(reservado);
  }
}

/** Recusa senha fraca com o e-mail do dono (e o nome da empresa, do banco quando não vem). */
export async function exigirSenhaForte(senha: string, ctx: { email: string; empresa?: string }): Promise<void> {
  const empresa = ctx.empresa ?? (await prisma.company.findFirst({ select: { name: true } }))?.name ?? undefined;
  const msg = senhaFraca(senha, { email: ctx.email, empresa });
  if (msg) throw new Error(msg);
}
