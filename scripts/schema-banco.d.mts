export function providerDaUrl(url: string | undefined): "sqlite" | "postgresql";
export function gerarSchema(opcoes?: { raiz?: string; url?: string }): string;
