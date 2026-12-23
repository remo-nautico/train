// Acciones sobre el ordenador. Lo que llega aquí lo decide un modelo de IA, así
// que nada pasa por una shell, todo se valida y lo delicado pide confirmación.
import { app, clipboard, desktopCapturer, dialog, screen, shell, systemPreferences } from "electron";
import { execFile } from "node:child_process";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { bestMatch, isSafeToOpen, norm } from "./match.js";

const run = promisify(execFile);
const { platform } = process;
const WIN = platform === "win32", MAC = platform === "darwin";
const allowed = new Set(); // permisos concedidos hasta cerrar la app

const text = (v, what) => {
  if (typeof v !== "string" || !v.trim()) throw new Error(`Falta ${what}.`);
  return v.trim();
};
const pick = (map, key) => {
  if (!Object.hasOwn(map, key)) throw new Error("Acción no válida.");
  return map[key];
};
const powershell = (script) =>
  run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `[Console]::OutputEncoding=[Text.Encoding]::UTF8;${script}`],
    { windowsHide: true, maxBuffer: 8e6, timeout: 20_000 });
const keys = (code, times = 1) => powershell(`$w=New-Object -ComObject WScript.Shell;1..${times}|%{$w.SendKeys([char]${code})}`);

async function confirm(win, message, detail, accept) {
  win?.show();
  const { response } = await dialog.showMessageBox(win, {
    type: "question", message, detail, buttons: [accept, "Cancelar"], defaultId: 1, cancelId: 1, noLink: true,
  });
  return response === 0;
}
async function permission(win, id, message, detail) {
  if (allowed.has(id)) return;
  if (!(await confirm(win, message, detail, "Permitir"))) throw new Error("El usuario no ha dado permiso.");
  allowed.add(id);
}

/* ---- Programas ---- */

export async function listApps() {
  if (WIN) {
    const { stdout } = await powershell("ConvertTo-Json -Compress @(Get-StartApps)");
    return JSON.parse(stdout || "[]").map((a) => ({ name: a.Name, id: a.AppID }));
  }
  const apps = [];
  if (MAC) {
    for (const dir of ["/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities", path.join(os.homedir(), "Applications")])
      for (const f of await readdir(dir).catch(() => []))
        if (f.endsWith(".app")) apps.push({ name: f.slice(0, -4), id: path.join(dir, f) });
    return apps;
  }
  const dirs = (process.env.XDG_DATA_DIRS || "/usr/local/share:/usr/share:/var/lib/snapd/desktop:/var/lib/flatpak/exports/share").split(":");
  for (const dir of [...dirs, path.join(os.homedir(), ".local/share")])
    for (const f of await readdir(path.join(dir, "applications")).catch(() => [])) {
      if (!f.endsWith(".desktop")) continue;
      const src = await readFile(path.join(dir, "applications", f), "utf8").catch(() => "");
      const name = src.match(/^Name\[es\]=(.+)$/m)?.[1] ?? src.match(/^Name=(.+)$/m)?.[1];
      if (name && !/^NoDisplay=true/m.test(src)) apps.push({ name, id: f });
    }
  return apps;
}

/* ---- Archivos ---- */

const folders = () => ["desktop", "documents", "downloads", "pictures", "music", "videos"].map((n) => app.getPath(n));

async function findFiles(query) {
  const words = norm(query).split(" ").filter(Boolean);
  if (!words.length) throw new Error("Falta el nombre.");
  const found = [];
  const deadline = Date.now() + 5000;
  const queue = [...new Set(folders())].map((dir) => [dir, 0]);
  while (queue.length && Date.now() < deadline && found.length < 200) {
    const [dir, depth] = queue.shift();
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (e.name.startsWith(".") || e.name === "node_modules") continue;
      const full = path.join(dir, e.name);
      const name = norm(e.name);
      if (words.every((w) => name.includes(w))) found.push(full);
      if (e.isDirectory() && depth < 6) queue.push([full, depth + 1]);
    }
  }
  const info = await Promise.all(found.map(async (p) => {
    const s = await stat(p).catch(() => null);
    return s && { name: path.basename(p), path: p, folder: s.isDirectory(), modified: s.mtime.toISOString().slice(0, 10), t: s.mtimeMs };
  }));
  return info.filter(Boolean).sort((a, b) => b.t - a.t).slice(0, 8).map(({ t, ...rest }) => rest);
}

/* ---- Órdenes ---- */

const mediaMac = (verb) => `if application "Spotify" is running then
tell application "Spotify" to ${verb}
else
tell application "Music" to ${verb}
end if`;

export const actions = {
  async open_app({ name }) {
    const apps = await listApps();
    const { match, near } = bestMatch(apps, text(name, "el nombre del programa"));
    if (!match) throw new Error(`No encuentro «${name}» entre los programas instalados.${near.length ? ` Parecidos: ${near.join(", ")}.` : ""}`);
    if (WIN) execFile("explorer.exe", [`shell:AppsFolder\\${match.id}`], () => {}); // explorer devuelve 1 aunque funcione
    else if (MAC) {
      const err = await shell.openPath(match.id);
      if (err) throw new Error(err);
    } else await run("gtk-launch", [match.id], { timeout: 10_000 });
    return `Abro ${match.name}.`;
  },

  find_files: async ({ query }) => JSON.stringify(await findFiles(text(query, "el nombre"))),

  async open_file({ path: p }) {
    const real = await realpath(text(p, "la ruta")).catch(() => { throw new Error("Ese archivo no existe."); });
    const roots = await Promise.all(folders().map((f) => realpath(f).catch(() => f)));
    if (!roots.some((r) => real === r || real.startsWith(r + path.sep))) throw new Error("Solo puedo abrir archivos de tus carpetas personales.");
    if (!isSafeToOpen(real, (await stat(real)).isDirectory())) throw new Error("Por seguridad no abro programas ni scripts, solo documentos, imágenes, audio, vídeo y carpetas.");
    const err = await shell.openPath(real);
    if (err) throw new Error(err);
    return "Archivo abierto.";
  },

  async set_volume({ action, level }) {
    if (action === "set" && !(Number.isInteger(level) && level >= 0 && level <= 100)) throw new Error("El volumen va de 0 a 100.");
    if (WIN) {
      if (action === "set") {
        await keys(174, 50);
        if (level > 1) await keys(175, Math.round(level / 2));
      } else await keys(pick({ up: 175, down: 174, mute: 173 }, action), action === "mute" ? 1 : 5);
    } else if (MAC) {
      const now = "(output volume of (get volume settings))";
      await run("osascript", ["-e", `set volume ${pick({
        set: `output volume ${level}`, up: `output volume (${now} + 10)`, down: `output volume (${now} - 10)`,
        mute: "output muted (not (output muted of (get volume settings)))",
      }, action)}`]);
    } else if (action === "mute") await run("pactl", ["set-sink-mute", "@DEFAULT_SINK@", "toggle"]);
    else await run("pactl", ["set-sink-volume", "@DEFAULT_SINK@", pick({ set: `${level}%`, up: "+10%", down: "-10%" }, action)]);
    return "Volumen ajustado.";
  },

  async control_media({ action }) {
    if (WIN) await keys(pick({ playpause: 179, next: 176, previous: 177 }, action));
    else if (MAC) await run("osascript", ["-e", mediaMac(pick({ playpause: "playpause", next: "next track", previous: "previous track" }, action))]);
    else await run("playerctl", [pick({ playpause: "play-pause", next: "next", previous: "previous" }, action)]);
    return "Orden enviada al reproductor.";
  },

  async control_power({ action }, win) {
    const cmd = pick(WIN ? {
      lock: ["rundll32.exe", "user32.dll,LockWorkStation"], sleep: ["rundll32.exe", "powrprof.dll,SetSuspendState", "0,1,0"],
      restart: ["shutdown.exe", "/r", "/t", "5"], shutdown: ["shutdown.exe", "/s", "/t", "5"],
    } : MAC ? {
      lock: ["pmset", "displaysleepnow"], sleep: ["pmset", "sleepnow"],
      restart: ["osascript", "-e", 'tell application "System Events" to restart'],
      shutdown: ["osascript", "-e", 'tell application "System Events" to shut down'],
    } : {
      lock: ["loginctl", "lock-session"], sleep: ["systemctl", "suspend"],
      restart: ["systemctl", "reboot"], shutdown: ["systemctl", "poweroff"],
    }, action);
    const verb = { sleep: "Suspender", restart: "Reiniciar", shutdown: "Apagar" }[action];
    if (verb && !(await confirm(win, `¿${verb} el ordenador?`, action === "sleep" ? "" : "Guarda antes tu trabajo.", verb)))
      throw new Error("El usuario lo ha cancelado.");
    await run(cmd[0], cmd.slice(1));
    return "Hecho.";
  },

  async look_at_screen(_input, win) {
    await permission(win, "screen", "¿Dejar que Jarvis vea tu pantalla?", "La captura se envía a la IA que uses (Gemini o Claude). El permiso dura hasta que cierres la app.");
    if (MAC && systemPreferences.getMediaAccessStatus("screen") === "denied")
      throw new Error("macOS lo impide. El usuario debe activar Jarvis en Ajustes del Sistema, Privacidad, Grabación de pantalla.");
    const display = screen.getPrimaryDisplay();
    const scale = Math.min(1, 1568 / Math.max(display.size.width, display.size.height));
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width: Math.round(display.size.width * scale), height: Math.round(display.size.height * scale) },
    });
    const shot = (sources.find((s) => s.display_id === String(display.id)) ?? sources[0])?.thumbnail;
    if (!shot || shot.isEmpty()) throw new Error("No he podido capturar la pantalla.");
    return [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: shot.toJPEG(80).toString("base64") } }];
  },

  async read_clipboard(_input, win) {
    await permission(win, "clipboard", "¿Dejar que Jarvis lea lo que copias?", "El texto se envía a la IA que uses (Gemini o Claude). El permiso dura hasta que cierres la app.");
    return (await clipboard.readText()).slice(0, 50_000) || "El portapapeles no tiene texto.";
  },
  async write_clipboard({ text: t }) {
    await clipboard.writeText(text(t, "el texto"));
    return "Copiado.";
  },

  async open_website({ url }) {
    let u;
    try { u = new URL(url); } catch { throw new Error("La dirección no es válida."); }
    if (!/^https?:$/.test(u.protocol)) throw new Error("Solo puedo abrir páginas web.");
    await shell.openExternal(u.href);
    return "Página abierta.";
  },
};
