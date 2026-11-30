// Spec configuracao-servidor: destino de um link aberto pela janela do Electron.
// "janela": mesma origem do sistema; "fora": https ou mailto, abre no navegador;
// "bloqueado": qualquer outra coisa, inclusive URL inválida (file:, javascript:, http de outra origem).
function destinoDoLink(alvo, base) {
  let url;
  let origem;
  try {
    url = new URL(alvo); // alvo absoluto: o setWindowOpenHandler nunca recebe caminho relativo
    origem = new URL(base);
  } catch {
    return "bloqueado";
  }
  if (url.origin === origem.origin) return "janela";
  if (url.protocol === "https:" || url.protocol === "mailto:") return "fora";
  return "bloqueado";
}

module.exports = { destinoDoLink };
