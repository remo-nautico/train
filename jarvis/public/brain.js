// Conversación con la IA a través del servidor propio.
import { store } from "./store.js";
import { runTool, weather } from "./tools.js";

let history = [];
let container = null;
export function resetHistory() {
  history = [];
  container = null;
}

export const headers = () => (store.token ? { "x-jarvis-token": encodeURIComponent(store.token) } : {});

function context() {
  return "<contexto>\n" + JSON.stringify({
    tu_nombre: store.name,
    tratamiento: store.address || "neutro, sin suponer género",
    hora_local: new Date().toLocaleString("es", { dateStyle: "full", timeStyle: "short" }),
    zona_horaria: Intl.DateTimeFormat().resolvedOptions().timeZone,
    memoria: store.memory,
    tareas: store.tasks,
    temporizadores: store.timers.map((t) => ({ id: t.id, label: t.label, quedan_s: Math.max(0, Math.round((t.end - Date.now()) / 1000)) })),
    clima: weather && `${weather.city}: ${weather.temp} °C, ${weather.sky}`,
  }) + "\n</contexto>";
}

async function turn(on, signal) {
  const res = await fetch("api/chat", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers() },
    body: JSON.stringify({ messages: history, container }),
    signal,
  });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `El servidor respondió ${res.status}.`);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "", final = null;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += value;
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const line of lines) {
      const e = JSON.parse(line);
      if (e.type === "text") on.text(e.text);
      else if (e.type === "tool") on.tool(e.name);
      else if (e.type === "final") final = e;
      else if (e.type === "error") throw new Error(`No puedo responder: ${e.error}.`);
    }
  }
  if (!final) throw new Error("Se cortó la conexión con el servidor.");
  return final;
}

export async function ask(text, on, signal) {
  const start = history.length;
  history.push({ role: "user", content: [{ type: "text", text: context() }, { type: "text", text }] });
  try {
    for (let i = 0; i < 12; i++) {
      const msg = await turn(on, signal);
      if (msg.container) container = msg.container;
      const calls = msg.content.filter((b) => b.type === "tool_use");
      if (msg.stop_reason === "refusal") throw new Error("Con eso no puedo ayudarte.");
      if (calls.length && msg.stop_reason !== "tool_use") throw new Error("La respuesta quedó a medias. Prueba de nuevo.");
      history.push({ role: "assistant", content: msg.content });
      on.sources(msg.content.flatMap((b) => b.citations ?? []).filter((c) => c.url));
      if (msg.stop_reason === "pause_turn") continue;
      if (!calls.length) return;

      const results = await Promise.all(calls.map(async (b) => {
        on.tool(b.name);
        try {
          return { type: "tool_result", tool_use_id: b.id, content: String(await runTool(b.name, b.input)) };
        } catch (err) {
          return { type: "tool_result", tool_use_id: b.id, content: err.message, is_error: true };
        }
      }));
      signal.throwIfAborted();
      history.push({ role: "user", content: results });
      on.text("\n");
    }
    throw new Error("Demasiados pasos para una sola petición.");
  } catch (err) {
    // Un turno incompleto dejaría la conversación inválida para la API.
    history.length = start;
    throw err;
  }
}
