import http from "node:http";
import os from "node:os";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { timingSafeEqual, createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { checkGemini, geminiTurn, GeminiError } from "./gemini.js";
import { SYSTEM, TOOLS, DESKTOP_SYSTEM, DESKTOP_TOOLS } from "./prompt.js";

let TOKEN = "";
let LOCAL = true;
let desktop = false; // añade las acciones que solo existen en la app de escritorio
const MODEL = process.env.JARVIS_MODEL || "claude-opus-5-6";
const EFFORT = process.env.JARVIS_EFFORT || "low";
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");
const MAX_BODY = 8 * 1024 * 1024;

let client = null; // Claude
let geminiKey = "";
const brain = { ok: false, reason: "sin comprobar", checkedAt: 0 };

export function setApiKey(apiKey) {
  client = null;
  geminiKey = "";
  try {
    // Sin argumento se leen las variables de entorno. Las claves de Claude empiezan por sk-ant-.
    if (apiKey === undefined && process.env.GEMINI_API_KEY) geminiKey = process.env.GEMINI_API_KEY;
    else if (apiKey === undefined) client = new Anthropic();
    else if (apiKey.startsWith("sk-ant-")) client = new Anthropic({ apiKey });
    else geminiKey = apiKey;
  } catch {
    client = null; // sin credenciales: la interfaz funciona en modo local
  }
  Object.assign(brain, { ok: false, reason: "sin comprobar", checkedAt: 0 });
}

/* ---------- Estado ---------- */

// Consulta gratuita que confirma que la clave funciona y el modelo existe.
async function checkBrain() {
  if (brain.ok || Date.now() - brain.checkedAt < 30_000) return;
  brain.checkedAt = Date.now();
  if (!client && !geminiKey) return void (brain.reason = "falta la clave de IA");
  try {
    if (geminiKey) await checkGemini(geminiKey);
    else await client.models.retrieve(MODEL, {}, { timeout: 8000, maxRetries: 0 });
    brain.ok = true;
    brain.reason = "";
  } catch (err) {
    brain.reason = explain(err);
  }
}

function explain(err) {
  if (err instanceof GeminiError) return err.message;
  if (geminiKey) return err instanceof TypeError || err.name === "TimeoutError" ? "no hay conexión con Gemini" : "Gemini no completó la respuesta; prueba de nuevo";
  if (err instanceof Anthropic.AuthenticationError) return "la clave de API no es válida";
  if (err instanceof Anthropic.PermissionDeniedError) return "la clave no tiene permiso para este modelo";
  if (err instanceof Anthropic.NotFoundError) return `el modelo ${MODEL} no está disponible`;
  if (err instanceof Anthropic.RateLimitError) return "límite de uso alcanzado, espera un momento";
  if (err instanceof Anthropic.APIConnectionError) return "no hay conexión con la API de Claude";
  if (err instanceof Anthropic.APIError) return `la API respondió con un error (${err.status ?? "desconocido"})`;
  return client?.apiKey ? "error interno del servidor" : "falta la clave de API";
}

let lastCpu = cpuTimes();
let cpuLoad = 0;
function cpuTimes() {
  let idle = 0, total = 0;
  for (const { times } of os.cpus()) {
    idle += times.idle;
    for (const t of Object.values(times)) total += t;
  }
  return { idle, total };
}
setInterval(() => {
  const now = cpuTimes();
  const total = now.total - lastCpu.total;
  if (total > 0) cpuLoad = 1 - (now.idle - lastCpu.idle) / total;
  lastCpu = now;
}, 2000).unref();

/* ---------- Rutas ---------- */

const sha = (s) => createHash("sha256").update(s).digest();
// El navegador envía el código con encodeURIComponent para admitir cualquier carácter.
const authorized = (req) =>
  !TOKEN || timingSafeEqual(sha(String(req.headers["x-jarvis-token"] || "")), sha(encodeURIComponent(TOKEN)));

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new RangeError("too large");
    chunks.push(c);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function status(res) {
  await checkBrain();
  json(res, 200, {
    brain: brain.ok,
    reason: brain.reason,
    provider: geminiKey ? "Gemini" : "Claude",
    cpu: cpuLoad,
    ram: 1 - os.freemem() / os.totalmem(),
    uptime: os.uptime(),
  });
}

// Un turno del modelo, retransmitido como NDJSON. Las herramientas se ejecutan
// en el navegador, que vuelve a llamar aquí con los resultados.
async function chat(req, res) {
  // Exigir JSON impide que otra web haga esta petición sin permiso (CORS).
  if (!String(req.headers["content-type"]).startsWith("application/json"))
    return json(res, 415, { error: "Se esperaba JSON." });

  let body;
  try {
    body = await readJson(req);
  } catch (err) {
    return err instanceof RangeError
      ? json(res, 413, { error: "La conversación es demasiado larga. Inicia una nueva." })
      : json(res, 400, { error: "Petición no válida." });
  }
  if (!Array.isArray(body?.messages) || !body.messages.length)
    return json(res, 400, { error: "Faltan los mensajes." });
  if (!client && !geminiKey) return json(res, 503, { error: "Falta la clave de IA." });

  res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
  const send = (o) => res.write(JSON.stringify(o) + "\n");

  const system = desktop ? SYSTEM + DESKTOP_SYSTEM : SYSTEM;
  const tools = desktop ? [...DESKTOP_TOOLS, ...TOOLS] : TOOLS;
  const abort = new AbortController();
  res.on("close", () => abort.abort());

  try {
    if (geminiKey) {
      const msg = await geminiTurn({
        key: geminiKey, system, tools, messages: body.messages, effort: EFFORT, signal: abort.signal,
        onText: (text) => send({ type: "text", text }),
        onTool: (name) => send({ type: "tool", name }),
      });
      send({ type: "final", ...msg, container: null });
      return res.end();
    }
    const stream = client.beta.messages.stream({
      model: MODEL,
      max_tokens: 16000,
      system,
      tools,
      messages: body.messages,
      output_config: { effort: EFFORT },
      cache_control: { type: "ephemeral" },
      // Si el modelo rechaza por error una petición, la API prueba con otro.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      ...(typeof body.container === "string" && { container: body.container }),
    });
    abort.signal.addEventListener("abort", () => stream.abort());
    stream.on("text", (t) => send({ type: "text", text: t }));
    stream.on("streamEvent", (e) => {
      if (e.type === "content_block_start" && e.content_block.type === "server_tool_use")
        send({ type: "tool", name: e.content_block.name });
    });
    const msg = await stream.finalMessage();
    send({
      type: "final",
      content: msg.content,
      stop_reason: msg.stop_reason,
      container: msg.container?.id ?? null,
    });
  } catch (err) {
    if (!abort.signal.aborted) {
      console.error(err);
      if (err instanceof Anthropic.AuthenticationError || err.badKey) brain.ok = false;
      send({ type: "error", error: explain(err) });
    }
  }
  res.end();
}

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".woff2": "font/woff2", ".svg": "image/svg+xml",
};
async function file(res, pathname) {
  const target = path.join(PUBLIC, path.normalize(pathname === "/" ? "/index.html" : pathname));
  const type = MIME[path.extname(target)];
  if (!target.startsWith(PUBLIC + path.sep) || !type) return json(res, 404, { error: "No existe." });
  try {
    const data = await readFile(target);
    res.writeHead(200, {
      "content-type": type,
      "cache-control": "no-cache",
      "x-content-type-options": "nosniff",
      "content-security-policy":
        "default-src 'self'; connect-src 'self' https://api.open-meteo.com https://geocoding-api.open-meteo.com; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    });
    res.end(data);
  } catch {
    json(res, 404, { error: "No existe." });
  }
}

const server = http.createServer(async (req, res) => {
  try {
    // Evita que una web externa apunte su dominio a tu máquina (DNS rebinding).
    const host = String(req.headers.host || "").replace(/:\d+$/, "");
    if (LOCAL && !["localhost", "127.0.0.1", "[::1]"].includes(host)) return json(res, 403, { error: "Host no permitido." });

    const { pathname } = new URL(req.url, "http://x");
    if (pathname.startsWith("/api/")) {
      if (!authorized(req)) return json(res, 401, { error: "Código de acceso incorrecto." });
      if (pathname === "/api/status" && req.method === "GET") return await status(res);
      if (pathname === "/api/chat" && req.method === "POST") return await chat(req, res);
      return json(res, 404, { error: "No existe." });
    }
    if (req.method !== "GET") return json(res, 405, { error: "Método no permitido." });
    await file(res, decodeURIComponent(pathname));
  } catch (err) {
    console.error(err);
    if (!res.headersSent) json(res, 500, { error: "Error interno." });
    else res.end();
  }
});

export function start({ port = 3000, host = "127.0.0.1", token = "", isDesktop = false } = {}) {
  LOCAL = ["127.0.0.1", "localhost", "::1"].includes(host);
  // Sin esto, cualquiera que alcance el puerto gastaría tu saldo de la API.
  if (!LOCAL && !token) throw new Error("HOST no es local: define JARVIS_TOKEN en .env para proteger el acceso.");
  TOKEN = token;
  desktop = isDesktop;
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve(server.address().port));
  });
}

// Ejecutado directamente con `npm start`: versión web.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const host = process.env.HOST || "127.0.0.1";
  setApiKey();
  try {
    const port = await start({ port: Number(process.env.PORT || 3000), host, token: process.env.JARVIS_TOKEN });
    console.log(`Jarvis en http://${LOCAL ? "localhost" : host}:${port}`);
    await checkBrain();
    console.log(brain.ok ? `IA conectada: ${geminiKey ? "Gemini" : MODEL}` : `Modo local (${brain.reason}).`);
  } catch (err) {
    console.error(err.code === "EADDRINUSE" ? "El puerto ya está en uso. Cambia PORT en .env." : err.message);
    process.exit(1);
  }
}
