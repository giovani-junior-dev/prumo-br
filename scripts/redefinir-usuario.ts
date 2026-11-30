/* Link de redefinição de senha pela linha de comando (senha perdida, sem e-mail).
 * Uso: npm run usuario:redefinir -- <email>
 * Imprime o link de uso único (mesmo token e rota de /senha/[token]; vence como o da tela).
 */
import { prisma } from "../src/lib/db";
import { criarLinkRedefinicao } from "../src/lib/servicos/usuarios";
import { estadoEndereco } from "../src/lib/servicos/servidor";

// T4 (spec configuracao-servidor): aviso impresso no stderr quando o endereço não está confirmado.
const AVISO_ENDERECO = "O endereço do sistema não foi confirmado: o link pode não abrir de fora desta máquina. Confirme em Configurações › Servidor.";

export async function main(args: string[]): Promise<void> {
  const email = args[0];
  if (!email) throw new Error("Uso: npm run usuario:redefinir -- <email>");
  const link = await criarLinkRedefinicao(email);
  console.log(link);
  if ((await estadoEndereco()).aviso) console.error(AVISO_ENDERECO);
}

// Só roda pela linha de comando; o teste importa main.
if (/redefinir-usuario\.ts$/.test(process.argv[1] ?? "")) {
  let codigo = 0;
  main(process.argv.slice(2))
    .catch((e) => {
      codigo = 1;
      console.error(e instanceof Error ? e.message : String(e));
    })
    .finally(async () => {
      await prisma.$disconnect();
      process.exit(codigo);
    });
}
