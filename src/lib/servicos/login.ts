// Login por e-mail e senha (spec 14, R4, R6 e revisões F1, F2, F9, F10):
// - aparelho conhecido (cookie de dispositivo válido para o e-mail, F9): limite próprio de 10 falhas em
//   15 minutos por aparelho, fora da vaga da conta. É assim que o dono entra durante um ataque;
// - aparelho desconhecido: vaga por conta. A próxima conferência da senha só depois da falha mais
//   recente + atrasoLogin(falhas confirmadas na janela de 15 min); fora da vez, recusa na hora, sem
//   bcrypt e sem gravar nada. A conta nunca trava; o sucesso não zera as falhas (vencem com a janela);
// - por IP confiável (PROXY_CONFIAVEIS), 10 falhas em 15 minutos param aquele IP. Sem teto geral
//   (revisão F10): quem esgotasse o teto pararia o login de todos.
// Usado pelo Credentials do Auth.js (src/auth.ts), que é o único caminho de login.
import { prisma } from "@/lib/db";
import { IP_DESCONHECIDO } from "@/lib/endereco";
import { emitirDispositivo, lerDispositivo } from "@/lib/dispositivo";
import { emailValido, hashEmail } from "@/lib/email-chave";
import { comUsuario } from "@/lib/contexto";
import type { CurrentUser } from "@/lib/permissoes";
import { registrar } from "@/lib/auditoria";
import { conferirSenha, gerarHash, precisaRehash } from "@/lib/hash-senha";
import { apagarTentativa, esperaDaVaga, liberarVaga, registrarDentroDoLimite, registrarFalha, reservarVaga, tentativas } from "./limite";

export const LIMITE_LOGIN = { falhas: 10, janelaMs: 15 * 60_000 };
const ATRASO = { semAtraso: 2, inicialMs: 1_000, maximoMs: 30_000 };

let falso: Promise<string> | undefined;
const hashFalso = () => (falso ??= gerarHash("senha-que-ninguem-usa")); // argon2id, gerado uma vez

// Chave do e-mail com o sha256 do e-mail normalizado: tamanho fixo, sem o e-mail no banco (F16).
const chaves = (email: string, ip: string) => ({ email: `login:email:${hashEmail(email)}`, ip: `login:ip:${ip}` });
const chaveAparelho = (nonce: string) => `login:aparelho:${nonce}`;

/** Versão da sessão do usuário do e-mail (-1 sem usuário: nenhum cookie confere). */
const versaoDe = (user: { sessionVersion: number } | null) => user?.sessionVersion ?? -1;

/** Aparelho conhecido do e-mail (cookie válido na versão atual) que ainda não passou de 10 falhas na janela. */
async function aparelhoConfiavel(email: string, cookie: string | undefined, agora: Date) {
  if (!cookie) return false;
  const user = await prisma.user.findUnique({ where: { email }, select: { sessionVersion: true } });
  const nonce = lerDispositivo(cookie, email, versaoDe(user), agora);
  return !!nonce && (await tentativas(chaveAparelho(nonce), LIMITE_LOGIN.janelaMs, agora)) < LIMITE_LOGIN.falhas;
}

/** IP desconhecido (sem proxy confiável, R4) fica fora do limite por IP: seria um balde só para todos. */
const contaIp = (ip: string) => ip !== IP_DESCONHECIDO;

/** IP confiável com 10 falhas na janela: o login desse IP espera a janela passar. */
export async function ipBloqueado(ip: string, agora = new Date()): Promise<boolean> {
  return contaIp(ip) && (await tentativas(chaves("", ip).ip, LIMITE_LOGIN.janelaMs, agora)) >= LIMITE_LOGIN.falhas;
}

/** Atraso, em ms, entre conferências de um e-mail com `falhas` erros na janela: 0 até 2, depois 1 s dobrando até 30 s. */
export function atrasoLogin(falhas: number): number {
  if (falhas <= ATRASO.semAtraso) return 0;
  return Math.min(ATRASO.inicialMs * 2 ** (falhas - ATRASO.semAtraso - 1), ATRASO.maximoMs);
}

/** Mensagem para a tela de login depois de uma recusa (IP ou vaga do e-mail), ou null. */
export async function avisoDeLogin(email: string, ip: string, agora = new Date(), cookieDispositivo?: string): Promise<string | null> {
  if (await ipBloqueado(ip, agora)) return "Muitas tentativas sem sucesso deste endereço. Espere 15 minutos e tente de novo.";
  const valido = emailValido(email);
  if (!valido) return null;
  if (await aparelhoConfiavel(valido, cookieDispositivo, agora)) return null;
  const espera = await esperaDaVaga(chaves(valido, ip).email, LIMITE_LOGIN.janelaMs, atrasoLogin, agora);
  return espera > 0 ? `E-mail ou senha inválidos. Aguarde ${Math.ceil(espera / 1000)} s antes de tentar de novo.` : null;
}

/**
 * Usuário ativo com a senha certa (e o cookie de dispositivo novo para gravar), ou null. Ordem: limite
 * do IP confiável (grava antes de conferir, R4); aparelho conhecido (grava antes de conferir, com limite
 * próprio) ou, sem ele, a vaga da conta. Só quem passa chega ao bcrypt.
 */
export async function autenticar(emailBruto: string, senha: string, ip: string, agora = new Date(), cookieDispositivo?: string) {
  // E-mail inválido ou com mais de 254 caracteres: recusa sem gravar nada (F16).
  const email = emailValido(emailBruto);
  if (!email) return null;
  const k = chaves(email, ip);
  const porIp = contaIp(ip) ? await registrarDentroDoLimite(k.ip, LIMITE_LOGIN.janelaMs, LIMITE_LOGIN.falhas, agora) : null;
  if (contaIp(ip) && !porIp) return null;
  const user = await prisma.user.findUnique({ where: { email } });
  const nonce = lerDispositivo(cookieDispositivo, email, versaoDe(user), agora);
  // Aparelho com 10 falhas na janela: vale como desconhecido até a janela passar.
  const porAparelho = nonce ? await registrarDentroDoLimite(chaveAparelho(nonce), LIMITE_LOGIN.janelaMs, LIMITE_LOGIN.falhas, agora) : null;
  const vaga = porAparelho ? null : await reservarVaga(k.email, LIMITE_LOGIN.janelaMs, atrasoLogin, agora);
  if (vaga && !("posse" in vaga)) return null;
  // Sem usuário, compara com um hash qualquer: o tempo da resposta não revela quem tem conta.
  // Aparelho conhecido usa as vagas reservadas do semáforo (spec: seguranca-acesso). SenhaOcupada
  // sobe sem gravar falha: o servidor está ocupado, não é tentativa errada.
  const confere = await conferirSenha(senha, user?.passwordHash ?? (await hashFalso()), { reservado: !!porAparelho });
  if (!user || !user.active || !confere) {
    if (user) {
      // Auditoria de login: só quando o e-mail é de um usuário existente (e-mail aleatório não enche a tabela).
      const motivo = !user.active ? "Conta desativada" : "Senha errada";
      const sujeito = { id: user.id, name: user.name, role: user.role as CurrentUser["role"] };
      await comUsuario(sujeito, () => registrar(prisma, { entity: "User", entityId: user.id, action: "LOGIN_FALHA", summary: `${motivo} (IP ${ip})` }));
    }
    if (vaga) await registrarFalha(k.email, agora); // no aparelho conhecido, a falha fica só na conta dele
    return null;
  }
  // Sucesso não é falha: sai a própria tentativa; as falhas anteriores ficam (F2).
  if (vaga) await liberarVaga(vaga.posse);
  if (porAparelho) await apagarTentativa(porAparelho);
  if (porIp) await apagarTentativa(porIp);
  // Rehash silencioso: hash antigo em bcrypt vira argon2id, sem mexer em sessionVersion (a sessão aberta continua).
  if (precisaRehash(user.passwordHash)) await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await gerarHash(senha) } });
  await comUsuario({ id: user.id, name: user.name, role: user.role as CurrentUser["role"] }, () =>
    registrar(prisma, { entity: "User", entityId: user.id, action: "LOGIN", summary: `Entrou (IP ${ip})` }),
  );
  return { id: user.id, name: user.name, email: user.email, role: user.role, sv: user.sessionVersion, dispositivo: emitirDispositivo(email, user.sessionVersion, agora) };
}
