// Cabeçalhos de segurança aplicados em todas as respostas (spec 14, item 14).
// X-Frame-Options é SAMEORIGIN, não DENY: a prévia de anexos usa iframe do próprio site.
export const CABECALHOS_SEGURANCA: { key: string; value: string }[] = [
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];
