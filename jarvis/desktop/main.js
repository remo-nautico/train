import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, protocol, safeStorage, session, shell, systemPreferences, Tray, utilityProcess } from "electron";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setApiKey, start } from "../server.js";
import { actions, listApps } from "./actions.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const ORIGIN = "jarvis://app";
const HOTKEY = "CommandOrControl+Shift+J";
const MODELS = app.isPackaged ? path.join(process.resourcesPath, "models") : path.join(root, "models");
const SMOKE = process.env.JARVIS_SMOKE; // prueba automática: escribe el resultado en este archivo
const MAC = process.platform === "darwin";

if (SMOKE) app.setPath("userData", `${SMOKE}.data`);
app.setAppUserModelId("com.remonautico.jarvis");
app.commandLine.appendSwitch("enable-speech-dispatcher"); // voz en Linux
protocol.registerSchemesAsPrivileged([
  { scheme: "jarvis", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

let win, tray, speech, quitting = false, hotkeyOk = false;

/* ---- Ajustes ---- */

const file = path.join(app.getPath("userData"), "settings.json");
let settings = { key: "", background: false };
try { settings = { ...settings, ...JSON.parse(readFileSync(file, "utf8")) }; } catch { /* primera vez */ }

function apiKey() {
  if (!settings.key) return "";
  try { return safeStorage.decryptString(Buffer.from(settings.key, "base64")); } catch { return ""; }
}

function saveSettings({ key, login, background }) {
  let error;
  if (key) {
    if (safeStorage.isEncryptionAvailable()) settings.key = safeStorage.encryptString(String(key)).toString("base64");
    else error = "Tu sistema no permite guardar la clave cifrada: funcionará solo hasta que cierres la app.";
    setApiKey(String(key));
  }
  settings.background = Boolean(background);
  writeFileSync(file, JSON.stringify(settings), { mode: 0o600 });
  if (process.platform !== "linux") app.setLoginItemSettings({ openAtLogin: Boolean(login) });
  updateTray();
  return { error };
}

/* ---- Voz ---- */

function speechProcess() {
  if (speech) return speech;
  // Las bibliotecas nativas van junto al módulo de cada plataforma.
  const unpacked = root.replace("app.asar", "app.asar.unpacked");
  const arch = `sherpa-onnx-${process.platform === "win32" ? "win" : process.platform}-${process.arch}`;
  const libs = path.join(unpacked, "node_modules", arch);
  const child = utilityProcess.fork(path.join(here, "speech.js"), [MODELS], {
    env: { ...process.env, LD_LIBRARY_PATH: libs, DYLD_LIBRARY_PATH: libs },
    serviceName: "Jarvis: voz",
  });
  child.on("message", (m) => {
    win?.webContents.send("speech", m);
    child.emit("result", m);
  });
  child.on("exit", (code) => {
    if (speech === child) speech = null;
    if (!quitting && code) win?.webContents.send("speech", { type: "error", message: "el proceso se cerró" });
  });
  return (speech = child);
}

/* ---- Comunicación con la interfaz ---- */

const trusted = (e) => e.senderFrame?.url.startsWith(`${ORIGIN}/`);
const handle = (channel, fn) => ipcMain.handle(channel, (e, ...args) => {
  if (!trusted(e)) throw new Error("Origen no permitido");
  return fn(...args);
});

handle("run", async (name, input) => {
  if (!Object.hasOwn(actions, name)) return { error: "Acción desconocida." };
  try {
    return { value: await actions[name](input ?? {}, win) };
  } catch (err) {
    // ENOENT: falta la utilidad del sistema (p. ej. playerctl en Linux)
    return { error: err.code === "ENOENT" ? `Falta «${err.path}» en este sistema.` : err.message };
  }
});
handle("settings:get", () => ({
  hasKey: Boolean(settings.key), background: settings.background,
  login: app.getLoginItemSettings().openAtLogin, hotkey: hotkeyOk ? (MAC ? "Cmd+Mayús+J" : "Ctrl+Mayús+J") : "",
}));
handle("settings:save", (s) => saveSettings(s ?? {}));
ipcMain.on("speech:start", (e) => trusted(e) && speechProcess().postMessage({ type: "start" }));
ipcMain.on("speech:audio", (e, samples) => trusted(e) && samples instanceof Float32Array && speech?.postMessage({ type: "audio", samples }));
ipcMain.on("speech:stop", () => {}); // el proceso sigue cargado para la próxima vez

/* ---- Ventana ---- */

function updateTray() {
  if (!settings.background) {
    tray?.destroy();
    tray = null;
    return;
  }
  if (tray) return;
  tray = new Tray(nativeImage.createFromPath(path.join(root, "public", "tray.png")));
  tray.setToolTip("Jarvis");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Abrir Jarvis", click: show },
    { label: "Salir", click: () => app.quit() },
  ]));
  tray.on("click", show);
}

function show() {
  if (!win) createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1320, height: 840, minWidth: 380, minHeight: 600, show: !SMOKE,
    backgroundColor: "#030a10", autoHideMenuBar: true, icon: path.join(root, "public", "tray.png"),
    webPreferences: { preload: path.join(here, "preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, autoplayPolicy: "no-user-gesture-required" },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.on("before-input-event", (_e, input) => {
    if (input.type === "keyDown" && input.key === "F11") win.setFullScreen(!win.isFullScreen());
  });
  win.on("close", (e) => {
    if (settings.background && !quitting) {
      e.preventDefault();
      win.hide();
    }
  });
  win.on("closed", () => (win = null));
  return win.loadURL(`${ORIGIN}/`);
}

/* ---- Arranque ---- */

if (!SMOKE && !app.requestSingleInstanceLock()) app.quit();
else main().catch((err) => {
  dialog.showErrorBox("Jarvis no ha podido arrancar", err.message);
  app.exit(1);
});

async function main() {
  app.on("second-instance", show);
  app.on("activate", show);
  app.on("before-quit", () => (quitting = true));
  app.on("window-all-closed", () => app.quit());
  app.on("will-quit", () => {
    globalShortcut.unregisterAll();
    speech?.kill();
  });

  await app.whenReady();
  nativeTheme.themeSource = "dark";
  setApiKey(apiKey());

  // El servidor interno solo atiende a esta app: puerto al azar y código secreto.
  const token = randomBytes(24).toString("hex");
  const port = await start({ port: 0, token, isDesktop: true });
  protocol.handle("jarvis", (req) => {
    const { host, pathname } = new URL(req.url);
    if (host !== "app") return new Response(null, { status: 404 });
    const headers = new Headers(req.headers);
    headers.set("x-jarvis-token", token);
    return fetch(`http://127.0.0.1:${port}${pathname}`, { method: req.method, headers, body: req.body, duplex: "half", signal: req.signal });
  });

  const allow = (permission, url) => ["media", "notifications"].includes(permission) && url?.startsWith(ORIGIN);
  session.defaultSession.setPermissionCheckHandler((_wc, p, origin) => allow(p, origin));
  session.defaultSession.setPermissionRequestHandler(async (wc, p, done, details) => {
    if (!allow(p, wc.getURL()) || details.mediaTypes?.includes("video")) return done(false);
    done(p === "media" && MAC ? await systemPreferences.askForMediaAccess("microphone") : true);
  });

  if (SMOKE) return smoke();
  hotkeyOk = globalShortcut.register(HOTKEY, () => {
    show();
    win.webContents.send("hotkey");
  });
  updateTray();
  await createWindow();
}

// Comprueba en cada sistema que la app empaquetada funciona de verdad.
async function smoke() {
  const out = { platform: process.platform, arch: process.arch };
  try {
    if (!existsSync(MODELS)) throw new Error("faltan los modelos de voz");
    await createWindow();
    await new Promise((r) => setTimeout(r, 3000));
    out.link = await win.webContents.executeJavaScript('document.getElementById("link").textContent');
    out.local = await win.webContents.executeJavaScript('import("jarvis://app/local.js").then((m) => m.localReply("cuánto es 6 por 7"))');
    out.apps = (await listApps()).length;
    const t = Date.now();
    out.heard = await new Promise((resolve, reject) => {
      const child = speechProcess();
      setTimeout(() => reject(new Error("la voz no respondió")), 60_000);
      child.on("exit", (c) => reject(new Error(`el proceso de voz terminó (${c})`)));
      child.on("result", (m) => (m.type === "text" ? resolve(m.text) : m.type === "error" && reject(new Error(m.message))));
      child.postMessage({ type: "file", path: process.env.JARVIS_SMOKE_WAV });
    });
    out.voiceMs = Date.now() - t;
    out.ok = /hora es/i.test(out.heard) && /42/.test(out.local) && /Modo local/.test(out.link);
  } catch (err) {
    out.ok = false;
    out.error = err.message;
  }
  writeFileSync(SMOKE, JSON.stringify(out, null, 2));
  quitting = true;
  app.exit(out.ok ? 0 : 1);
}
