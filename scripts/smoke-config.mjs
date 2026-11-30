// Porta e endereço do smoke. Vários agentes rodam o smoke ao mesmo tempo, cada um na sua porta.
//   PORT      porta do `next start` que o smoke sobe (padrão 3000)
//   BASE_URL  servidor já rodando; o smoke não sobe outro (SMOKE_URL é sinônimo antigo)
export function configSmoke(env) {
  const porta = env.PORT ? Number(env.PORT) : 3000;
  if (!Number.isInteger(porta) || porta < 1 || porta > 65535) throw new Error(`PORT inválida: ${env.PORT}`);
  const externo = env.BASE_URL || env.SMOKE_URL;
  return {
    porta,
    base: (externo || `http://localhost:${porta}`).replace(/\/$/, ""),
    usarServidorExterno: Boolean(externo),
  };
}

// Modo estresse: reproduz o erro de hidratação intermitente (#418) abrindo as rotas várias vezes
// com a CPU ocupada por processos em laço. Sem SMOKE_ESTRESSE=1, o smoke roda normal.
//   SMOKE_ESTRESSE     1 liga o modo
//   SMOKE_REPETICOES   quantas vezes cada rota é aberta (padrão 3)
//   SMOKE_CARGA        processos ocupando a CPU (padrão: número de núcleos)
//   SMOKE_PAPEIS       papéis que entram, separados por vírgula (padrão ADMIN)
export function configEstresse(env, nucleos) {
  if (env.SMOKE_ESTRESSE !== "1") return null;
  const inteiro = (nome, padrao, minimo) => {
    if (env[nome] === undefined || env[nome] === "") return padrao;
    const n = Number(env[nome]);
    if (!Number.isInteger(n) || n < minimo) throw new Error(`${nome} inválido: ${env[nome]}`);
    return n;
  };
  const papeis = (env.SMOKE_PAPEIS || "ADMIN").split(",").map((p) => p.trim().toUpperCase()).filter(Boolean);
  const validos = ["ADMIN", "FINANCEIRO", "LEITURA"];
  const errado = papeis.find((p) => !validos.includes(p));
  if (errado) throw new Error(`SMOKE_PAPEIS inválido: ${errado}`);
  return { repeticoes: inteiro("SMOKE_REPETICOES", 3, 1), carga: inteiro("SMOKE_CARGA", nucleos, 0), papeis };
}

// Modo navegação: em vez de abrir cada rota com page.goto, clica em links e envia formulários e
// espera a troca de tela no cliente (URL e título da página nova). Pega o defeito em que o roteador
// do Next recebia a resposta do servidor e a tela não trocava (React #35821, corrigido no Next 16.4.6).
//   SMOKE_NAVEGACAO     1 liga o modo (casos em scripts/smoke-navegacao.json)
//   SMOKE_REPETICOES    quantas vezes cada caso roda (padrão 1)
//   SMOKE_NAV_ESPERA    milissegundos de espera pela troca de tela (padrão 10000)
//   SMOKE_PAPEIS        papéis que entram, separados por vírgula (padrão FINANCEIRO; os casos enviam formulários)
export function configNavegacao(env) {
  if (env.SMOKE_NAVEGACAO !== "1") return null;
  const inteiro = (nome, padrao, minimo) => {
    if (env[nome] === undefined || env[nome] === "") return padrao;
    const n = Number(env[nome]);
    if (!Number.isInteger(n) || n < minimo) throw new Error(`${nome} inválido: ${env[nome]}`);
    return n;
  };
  const papeis = (env.SMOKE_PAPEIS || "FINANCEIRO").split(",").map((p) => p.trim().toUpperCase()).filter(Boolean);
  const errado = papeis.find((p) => !["ADMIN", "FINANCEIRO"].includes(p));
  if (errado) throw new Error(`SMOKE_PAPEIS inválido no modo navegação (só ADMIN e FINANCEIRO enviam formulários): ${errado}`);
  return { repeticoes: inteiro("SMOKE_REPETICOES", 1, 1), espera: inteiro("SMOKE_NAV_ESPERA", 10_000, 1_000), papeis };
}

/** Troca "{n}" nos valores do caso por um sufixo único, para que cada envio crie um registro novo. */
export function prepararCasoNavegacao(caso, sufixo) {
  const troca = (v) => (typeof v === "string" ? v.replaceAll("{n}", sufixo) : v);
  return {
    ...caso,
    preencher: (caso.preencher || []).map((c) => ({ ...c, valor: troca(c.valor) })),
    titulo: troca(caso.titulo),
  };
}

/** Confere se a tela trocou: caminho certo (exato ou por prefixo) e o título da página nova no <h1>. */
export function telaTrocou(caso, { pathname, titulo }) {
  const caminhoOk = caso.paraPrefixo ? pathname.startsWith(caso.paraPrefixo) && pathname !== caso.de : pathname === caso.para;
  return caminhoOk && typeof titulo === "string" && titulo.includes(caso.titulo);
}

// Spec 05: papel SEM_LOGIN é um navegador sem sessão; abre só as rotas marcadas com "semLogin".
export const SEM_LOGIN = "SEM_LOGIN";
export function rotasDoPapel(lista, papel) {
  if (papel === SEM_LOGIN) return lista.filter((r) => r.semLogin);
  return lista.filter((r) => !r.papeis || r.papeis.includes(papel));
}

// Rotas de arquivo ("arquivo": "pdf" no smoke-rotas.json): o Chrome abre o visualizador de PDF e o
// page.goto não chega a networkidle0. O smoke busca a rota com a sessão da página e confere a resposta.
const ARQUIVOS = { pdf: { tipo: "application/pdf", inicio: "%PDF-" } };
export function conferirArquivo(rota, { status, tipo, inicio }) {
  const esperado = ARQUIVOS[rota.arquivo];
  if (!esperado) throw new Error(`arquivo desconhecido em ${rota.rota}: ${rota.arquivo}`);
  const erros = [];
  if (status !== 200) erros.push(`status ${status}`);
  if (!(tipo || "").startsWith(esperado.tipo)) erros.push(`tipo ${tipo}, esperava ${esperado.tipo}`);
  if (inicio !== esperado.inicio) erros.push(`início "${inicio}", esperava "${esperado.inicio}"`);
  return erros;
}
