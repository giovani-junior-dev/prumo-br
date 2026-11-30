/* Cria (ou redefine) um usuário pela linha de comando.
 * Uso: npm run usuario:criar -- "Nome Completo" email@empresa.com.br [ADMIN]   (senha lida do stdin)
 * Forma antiga (aceita, com aviso): npm run usuario:criar -- "Nome" email SenhaForte123 ADMIN
 * Papéis: ADMIN | FINANCEIRO | LEITURA (padrão ADMIN)
 */
import { z } from "zod";
import { prisma } from "../src/lib/db";
import { exigirSenhaForte, gerarHash } from "../src/lib/hash-senha";
import { lim, senha } from "../src/lib/limites";

/** Mesmas regras do sistema (spec 14): nome e e-mail da tabela de limites, senha de 10 caracteres a 72 bytes. */
const usuario = z.object({
  name: z.string().trim().max(...lim("nome", "Nome")).min(2, "Informe o nome."),
  email: z.string().trim().toLowerCase().max(...lim("email", "E-mail")).email("E-mail inválido."),
  password: senha(),
  role: z.enum(["ADMIN", "FINANCEIRO", "LEITURA"], { errorMap: () => ({ message: "Papel inválido: use ADMIN, FINANCEIRO ou LEITURA." }) }),
});

/** Confere os argumentos: a senha vem do stdin (forma nova) ou do 3º argumento (forma antiga, com aviso). */
export function dadosDoUsuario(args: string[], senhaStdin?: string) {
  const [name, email, terceiro, quarto] = args;
  if (!name || !email) throw new Error('Uso: npm run usuario:criar -- "Nome" email [ADMIN|FINANCEIRO|LEITURA]  (a senha é pedida pelo stdin)');
  if (senhaStdin === undefined && terceiro !== undefined) {
    console.log("Aviso: senha na linha de comando fica no histórico do terminal. Prefira digitar quando pedir.");
    return usuario.parse({ name, email, password: terceiro, role: quarto ?? "ADMIN" });
  }
  if (!senhaStdin) throw new Error('Uso: npm run usuario:criar -- "Nome" email [ADMIN|FINANCEIRO|LEITURA]  (a senha é pedida pelo stdin)');
  return usuario.parse({ name, email, password: senhaStdin, role: terceiro ?? "ADMIN" });
}

/** Monta a senha a partir dos bytes lidos: Backspace apaga, Enter encerra, Ctrl+C cancela. */
export function montarSenha(bytes: ArrayLike<number>): string {
  const texto = Buffer.from(Array.from(bytes)).toString("utf8");
  let senha = "";
  for (const c of texto) {
    if (c === "\x03") throw new Error("Cancelado pelo usuário.");
    if (c === "\b" || c === "\x7f") {
      senha = senha.slice(0, -1);
      continue;
    }
    if (c === "\r" || c === "\n") break;
    senha += c;
  }
  return senha;
}

/** Lê a senha do stdin. Em terminal, em modo raw sem eco (prompt "Senha: "); em pipe, a linha inteira. */
export async function lerSenhaStdin(): Promise<string> {
  const chunks: number[] = [];
  if (process.stdin.isTTY) {
    process.stderr.write("Senha: ");
    process.stdin.setRawMode(true);
    process.stdin.resume();
    try {
      await new Promise<void>((resolve) => {
        const onData = (b: Buffer) => {
          chunks.push(...b);
          if (b.includes(0x0d) || b.includes(0x0a) || b.includes(0x03)) {
            process.stdin.off("data", onData);
            process.stdin.setRawMode(false);
            process.stdin.pause();
            resolve();
          }
        };
        process.stdin.on("data", onData);
      });
    } finally {
      if (process.stdin.isRaw) process.stdin.setRawMode(false);
      process.stderr.write("\n");
    }
  } else {
    for await (const chunk of process.stdin) chunks.push(...(chunk as Buffer));
  }
  return montarSenha(chunks);
}

async function main() {
  const args = process.argv.slice(2);
  const [terceiro] = args.slice(2);
  // O 3º argumento é papel na forma nova e senha na forma antiga (papel nunca é a senha pedido antes do stdin).
  const formaAntiga = terceiro !== undefined && !["ADMIN", "FINANCEIRO", "LEITURA"].includes(terceiro);
  const senhaStdin = formaAntiga ? undefined : await lerSenhaStdin();
  const { name, email, password, role } = dadosDoUsuario(args, senhaStdin);
  await exigirSenhaForte(password, { email });
  const passwordHash = await gerarHash(password);
  const user = await prisma.user.upsert({
    where: { email },
    update: { name, passwordHash, role, active: true, sessionVersion: { increment: 1 } }, // redefine: sessões abertas caem (spec 14, R3)
    create: { name, email, passwordHash, role },
  });
  console.log(`Usuário ${user.email} pronto (${user.role}).`);
}

// Só roda pela linha de comando; o teste importa dadosDoUsuario.
if (/criar-usuario\.ts$/.test(process.argv[1] ?? ""))
  main()
    .catch((e) => {
      console.error(e instanceof z.ZodError ? e.issues.map((i) => i.message).join(" · ") : (e.message ?? e));
      process.exit(1);
    })
    .finally(() => prisma.$disconnect());
