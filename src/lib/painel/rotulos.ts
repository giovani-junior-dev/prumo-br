// Textos curtos do painel, sem nada fixo de uma empresa ou banco.

const CONNECTORS = new Set(["de", "da", "do", "das", "dos", "e", "&"]);

/** Duas primeiras iniciais da razão social, pulando conectivos ("de", "da", "e"...). */
export function companyInitials(legalName: string): string {
  const words = legalName
    .replace(/[^\p{L}\p{N}& ]/gu, " ")
    .split(/\s+/)
    .filter((w) => w && !CONNECTORS.has(w.toLowerCase()));
  if (!words.length) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

/** Nome da conta sem o nome do banco na frente ("Banco X — Conta Movimento" vira "Conta Movimento"). */
export function accountTitle(accountName: string, bankName: string): string {
  if (!bankName || !accountName.startsWith(bankName)) return accountName;
  const rest = accountName.slice(bankName.length).trimStart();
  const dash = ["—", "–", "-"].find((d) => rest.startsWith(d));
  const title = dash ? rest.slice(dash.length).trim() : "";
  return title || accountName;
}
