// Demo (spec configuracao-servidor): numa instalação real, os usuários de demonstração do seed
// (@aurora.example) ativos precisam ser desativados antes do uso de verdade. Na base de
// demonstração (Company.demo), a conta é toda de exemplo e não há aviso.
import { prisma } from "@/lib/db";

/** Quantos usuários de demonstração estão ativos; 0 na base de demonstração. */
export async function usuariosDemoAtivos(): Promise<number> {
  const empresa = await prisma.company.findFirst({ select: { demo: true } });
  if (empresa?.demo) return 0;
  return prisma.user.count({ where: { active: true, email: { endsWith: "@aurora.example" } } });
}
