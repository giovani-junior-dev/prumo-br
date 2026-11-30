// Janela de desktop do Prumo: inicia o servidor Next.js local e abre o sistema numa janela.
//   npx electron .                          abre o sistema (tela de login)
//   npx electron . --screenshot foto.png    abre sem roubar o foco, entra com o usuário
//                                           de demonstração, fotografa o painel e sai
const { app, BrowserWindow, shell } = require("electron");
const { spawn, spawnSync, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const http = require("node:http");
const { ambienteDoServidor } = require("./ambiente.cjs");
const { destinoDoLink } = require("./links.cjs");

const ROOT = path.resolve(__dirname, "..");
const IS_WIN = process.platform === "win32";
const argv = process.argv.slice(1);
const shotIdx = argv.findIndex((a) => a === "--screenshot" || a.startsWith("--screenshot="));
const SHOT = shotIdx < 0 ? null : argv[shotIdx].includes("=") ? argv[shotIdx].split("=")[1] : argv[shotIdx + 1];
const PAGE = (argv.find((a) => a.startsWith("--pagina=")) || "--pagina=/").split("=")[1];

if (SHOT) app.disableHardwareAcceleration();

let server = null;

function nodeCommand() {
  const sys = IS_WIN ? "node.exe" : "node";
  try {
    const found = execFileSync(IS_WIN ? "where" : "which", [sys], { encoding: "utf8" }).split(/\r?\n/)[0].trim();
    if (found) return { cmd: found, env: process.env };
  } catch {}
  return { cmd: process.execPath, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } };
}

function prepare() {
  const npm = IS_WIN ? "npm.cmd" : "npm";
  const opts = { cwd: ROOT, stdio: SHOT ? "ignore" : "inherit", shell: IS_WIN };
  if (!fs.existsSync(path.join(ROOT, ".next", "BUILD_ID"))) spawnSync(npm, ["run", "build"], opts);
  else if (!fs.existsSync(path.join(ROOT, "prisma", "dev.db"))) spawnSync(npm, ["run", "db:prepare"], opts);
}

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
    s.on("error", () => resolve(3000));
  });
}

function waitReady(url, timeoutMs = 120000) {
  const end = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tryOnce = () => {
      const req = http.get(url + "/login", (res) => {
        res.resume();
        if (res.statusCode >= 200 && res.statusCode < 400) resolve();
        else retry();
      });
      req.on("error", retry);
      req.setTimeout(3000, () => req.destroy());
    };
    const retry = () => (Date.now() > end ? reject(new Error("O servidor não respondeu a tempo.")) : setTimeout(tryOnce, 400));
    tryOnce();
  });
}

function stopServer() {
  if (!server || server.exitCode !== null) return;
  if (IS_WIN) spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  else {
    try {
      process.kill(-server.pid, "SIGTERM");
    } catch {}
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  prepare();
  const port = SHOT ? await freePort() : 3000;
  const url = `http://127.0.0.1:${port}`;
  const { cmd, env } = nodeCommand();
  server = spawn(cmd, [path.join(ROOT, "node_modules", "next", "dist", "bin", "next"), "start", "-p", String(port), "-H", "127.0.0.1"], {
    cwd: ROOT,
    env: ambienteDoServidor(env, url, ROOT), // F8: links de e-mail com o endereço local, se não houver APP_URL
    stdio: SHOT ? "ignore" : "inherit",
    windowsHide: true,
    detached: !IS_WIN,
  });
  server.on("error", (e) => console.error("Prumo: falha ao iniciar o servidor.", e)); // sem listener, derruba o app
  await waitReady(url);

  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    show: false,
    title: "Prumo — Sistema financeiro",
    backgroundColor: "#f4f6f8",
    autoHideMenuBar: true,
    focusable: !SHOT,
    paintWhenInitiallyHidden: true,
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      sandbox: true,
      // modo foto: sessão só na memória, sem cookies de execuções anteriores
      ...(SHOT ? { partition: `foto-${process.pid}-${Date.now()}` } : {}),
    },
  });
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    const destino = destinoDoLink(target, url);
    if (destino === "janela") win.loadURL(target);
    else if (destino === "fora") shell.openExternal(target);
    // "bloqueado": nem na janela, nem no navegador.
    return { action: "deny" };
  });

  if (!SHOT) {
    win.once("ready-to-show", () => {
      win.maximize();
      win.show();
    });
    await win.loadURL(url + "/login");
    return;
  }

  // Modo foto: janela sem foco e, no Windows, atrás das outras.
  win.showInactive();
  if (IS_WIN) {
    win.setAlwaysOnTop(false);
    win.blur();
  }
  await win.loadURL(url + "/login");
  const onLogin = () => {
    try {
      return new URL(win.webContents.getURL()).pathname === "/login";
    } catch {
      return true;
    }
  };
  // Entra com o usuário de demonstração (se a página de login estiver aberta).
  for (let attempt = 0; attempt < 3 && onLogin(); attempt++) {
    const clicked = await win.webContents
      .executeJavaScript(
        `(() => {
          const email = document.querySelector("input[name=email]");
          const pass = document.querySelector("input[name=password]");
          const btn = document.querySelector("button[type=submit]");
          if (!email || !pass || !btn) return false;
          email.value = "admin@aurora.example";
          pass.value = "admin123";
          btn.click();
          return true;
        })()`,
        true,
      )
      .catch(() => false);
    const until = Date.now() + 20000;
    while (Date.now() < until && onLogin()) await sleep(250);
    if (!clicked && onLogin()) await sleep(1000);
  }
  if (onLogin()) await win.loadURL(url + "/");
  if (PAGE !== "/") await win.loadURL(url + PAGE);
  // aprox. 120 quadros para os gráficos terminarem de animar
  await new Promise((resolve) => {
    let frames = 0;
    const tick = () => (++frames >= 120 ? resolve() : setTimeout(tick, 16));
    tick();
  });
  await sleep(600);
  const image = await win.webContents.capturePage();
  const out = path.resolve(process.cwd(), SHOT);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, image.toPNG());
  console.log("Foto salva em", out);
  app.quit();
}

app.whenReady().then(() =>
  main().catch((err) => {
    console.error(err);
    stopServer();
    app.exit(1);
  }),
);
app.on("window-all-closed", () => app.quit());
app.on("will-quit", stopServer);
process.on("exit", stopServer);
