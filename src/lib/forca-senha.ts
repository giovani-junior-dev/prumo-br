// Regras de senha fraca (spec: senha forte). Sem dependência de Node: telas e servidor importam.
// Devolve a mensagem de recusa, ou null quando a senha passa.

const MENOS_DISTINTOS = "A senha repete poucos caracteres. Use pelo menos 5 caracteres diferentes.";
const SEQUENCIA = "A senha é uma sequência do teclado. Escolha outra.";
const COMUM = "Essa senha é muito comum. Escolha outra.";
const CONTEXTO = "A senha não pode conter o seu e-mail nem o nome da empresa.";

export const PALAVRAS_COMUNS = [
  "senha", "password", "admin", "administrador", "brasil", "prumo", "prummo", "qwerty", "iloveyou", "teamo",
  "flamengo", "corinthians", "palmeiras", "saopaulo", "vasco", "gremio", "cruzeiro", "mudar", "trocar",
  "mudarsenha", "bemvindo", "welcome", "abc", "abcd", "empresa", "financeiro", "contabil", "letmein",
  "dragon", "monkey", "master",
] as const;

export const SENHAS_COMUNS = [
  "1234567890", "12345678900", "12345678910", "123456789123", "0123456789", "9876543210",
  "1q2w3e4r5t", "1q2w3e4r5t6y", "5tgb6yhn7uj", "1qaz2wsx3edc", "qwertyuiop", "qwertyuiopa",
  "qwertyuiopasdfghjklzxcvbnm", "asdfghjkl;", "zxcvbnm,./", "senha12345", "senha123456",
  "senha1234567", "password123", "password1234", "password12345", "admin12345", "admin123456",
  "administrador123", "iloveyou123", "iloveyousomuch", "teamo123456", "flamengo1905", "corinthians1910",
  "palmeiras1914", "saopaulo1935", "vascodagama1898", "gremio1903", "cruzeiro1921", "bemvindo1234",
  "welcome123456", "letmein123456", "dragon123456", "monkey123456", "master123456", "mudarsenha123",
  "brasil2024abc", "financeiro2024", "contabilidade1", "abc123456789", "abcd123456789",
  "abcd1234abcd", "abcdefghijk", "abcdefghij12", "prumo2024senha", "bemvindo2024", "teste1234567",
  "senha2024abcd", "1qazxsw23edc", "zaq12wsx3edc", "1234qwer5678", "qwer12345678", "1234554321a",
  "mudar12345678", "trocar123456", "meusdados12345", "novasenha2024", "senha123456789",
] as const;

const SEQUENCIAS = [
  "abcdefghijklmnopqrstuvwxyz",
  "01234567890123456789",
  "qwertyuiopasdfghjklzxcvbnm",
];

const trechoDeTeclado = (s: string) => {
  for (const seq of SEQUENCIAS) {
    if (seq.includes(s) || seq.split("").reverse().join("").includes(s)) return true;
  }
  return false;
};

const letras = (s: string) => (s.match(/\p{Ll}/gu) ?? []).length;

/**
 * Mensagem de recusa da senha, ou null quando aceita. `ctx` (quando há) acrescenta a regra do
 * e-mail e do nome da empresa; as regras 1 a 3 valem sempre.
 */
export function senhaFraca(senha: string, ctx?: { email?: string; empresa?: string }): string | null {
  if (new Set(senha).size < 5) return MENOS_DISTINTOS;
  const s = senha.toLowerCase();
  if (trechoDeTeclado(s)) return SEQUENCIA;
  if (SENHAS_COMUNS.includes(s as never)) return COMUM;
  const resto = s.replace(/[\d\p{P}\p{S}\p{Z}_]+$/u, "");
  if (letras(resto) < 4 || (resto && (PALAVRAS_COMUNS as readonly string[]).includes(resto))) return COMUM;
  if (ctx) {
    const local = ctx.email?.split("@")[0]?.toLowerCase() ?? "";
    const empresa = ctx.empresa?.replace(/\s+/g, "").toLowerCase() ?? "";
    if ((local.length >= 4 && s.includes(local)) || (empresa.length >= 4 && s.includes(empresa))) return CONTEXTO;
  }
  return null;
}
