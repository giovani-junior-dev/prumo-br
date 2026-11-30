// "Próximos passos" de /configuracoes (spec configuracao-servidor): o que ainda falta configurar
// depois da instalação, derivado do estado do servidor.
export function passosPendentes(e: { envioLigado: boolean; enderecoAviso: boolean }): { titulo: string; descricao: string; href: string }[] {
  const passos: { titulo: string; descricao: string; href: string }[] = [];
  if (e.enderecoAviso) passos.push({ titulo: "Endereço do sistema", descricao: "Confirme o endereço usado nos links de e-mail", href: "/configuracoes/servidor" });
  if (!e.envioLigado) passos.push({ titulo: "Servidor de envio", descricao: "Configure o envio de e-mail", href: "/configuracoes/email" });
  return passos;
}
