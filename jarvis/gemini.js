// Proveedor Gemini. Traduce entre el formato de conversación de la app (el de
// Claude: text, tool_use, tool_result) y el de la API de Google.
const BASE = process.env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com/v1beta";
// Cada modelo tiene su propio cupo gratuito: si uno se agota, se prueba el otro.
const PREFERRED = process.env.JARVIS_GEMINI_MODEL
  ? [process.env.JARVIS_GEMINI_MODEL]
  : ["gemini-flash-latest", "gemini-flash-lite-latest"];

export class GeminiError extends Error {
  constructor(status, body) {
    const e = body?.error ?? {};
    const text = `${e.message ?? ""} ${JSON.stringify(e.details ?? "")}`;
    super(
      /API_KEY_INVALID|API key/i.test(text) ? "la clave de Gemini no es válida"
        : /location is not supported/i.test(text) ? "Google no ofrece la API de Gemini en tu país"
        : status === 429 ? "has agotado el cupo gratuito de Gemini por ahora; espera un minuto o, si es el diario, hasta mañana"
        : status === 403 ? "la clave no tiene permiso para usar Gemini"
        : status === 404 ? "ese modelo de Gemini no está disponible"
        : status >= 500 ? "Gemini está saturado; prueba de nuevo en un momento"
        : `Gemini respondió con un error (${status})`);
    this.status = status;
    this.detail = e.message;
    this.badKey = /API_KEY_INVALID/.test(text);
  }
}

async function call(path, key, init = {}) {
  const res = await fetch(`${BASE}/${path}`, { ...init, headers: { "x-goog-api-key": key, "content-type": "application/json" } });
  if (!res.ok) throw new GeminiError(res.status, await res.json().catch(() => null));
  return res;
}

export async function checkGemini(key) {
  await call("models?pageSize=1", key, { signal: AbortSignal.timeout(8000) });
}

export function toContents(messages) {
  const calls = new Map();
  return messages.map(({ role, content }) => {
    if (role === "assistant") {
      for (const b of content) if (b.type === "tool_use") calls.set(b.id, b);
      // Las partes originales llevan firmas que Gemini exige recibir intactas.
      const raw = content.find((b) => b.type === "gemini");
      return { role: "model", parts: raw?.parts ?? content.filter((b) => b.type === "text").map((b) => ({ text: b.text })) };
    }
    return {
      role: "user",
      parts: content.map((b) => {
        if (b.type !== "tool_result") return { text: b.text };
        const c = calls.get(b.tool_use_id);
        const images = Array.isArray(b.content) ? b.content.filter((x) => x.type === "image") : [];
        return {
          functionResponse: {
            ...(c?.callId && { id: c.callId }),
            name: c?.name ?? "desconocida",
            response: { [b.is_error ? "error" : "result"]: images.length ? "Imagen adjunta." : b.content },
            ...(images.length && { parts: images.map((x) => ({ inlineData: { mimeType: x.source.media_type, data: x.source.data } })) }),
          },
        };
      }),
    };
  });
}

function request({ system, tools, messages, effort }, search) {
  let contents = toContents(messages);
  if (!search)
    contents = contents.map((c) => ({ ...c, parts: c.parts.filter((p) => !p.toolCall && !p.toolResponse) })).filter((c) => c.parts.length);
  return {
    systemInstruction: { parts: [{ text: system }] },
    contents,
    tools: [
      { functionDeclarations: tools.filter((t) => t.input_schema).map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.input_schema })) },
      ...(search ? [{ googleSearch: {} }] : []),
    ],
    ...(search && { toolConfig: { includeServerSideToolInvocations: true } }),
    generationConfig: { maxOutputTokens: 16000, thinkingConfig: { thinkingLevel: effort.toUpperCase() } },
  };
}

let searchOffUntil = 0; // la búsqueda puede no entrar en el cupo gratuito

async function open(options, key, signal) {
  const attempts = PREFERRED.flatMap((model) => [
    ...(Date.now() > searchOffUntil ? [{ model, search: true }] : []),
    { model, search: false },
  ]);
  let first, searchFailed = false;
  for (const { model, search } of attempts) {
    try {
      const res = await call(`models/${model}:streamGenerateContent?alt=sse`, key, {
        method: "POST", body: JSON.stringify(request(options, search)), signal,
      });
      if (searchFailed && !search) searchOffUntil = Date.now() + 3600_000;
      return res;
    } catch (err) {
      if (!(err instanceof GeminiError) || err.badKey) throw err;
      console.error(`Gemini ${model}${search ? " con búsqueda" : ""}: ${err.status} ${err.detail ?? ""}`);
      first ??= err;
      searchFailed = search;
    }
  }
  throw first;
}

async function* events(body) {
  let buffer = "";
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop();
    for (const line of lines) if (line.startsWith("data:")) yield JSON.parse(line.slice(5));
  }
  if (buffer.startsWith("data:")) yield JSON.parse(buffer.slice(5));
}

export async function geminiTurn({ key, signal, onText, onTool, ...options }) {
  const res = await open(options, key, signal);
  const parts = [], calls = [], sources = new Map();
  let text = "", finish = "";
  for await (const e of events(res.body)) {
    if (e.error) throw new GeminiError(e.error.code, e);
    if (e.promptFeedback?.blockReason) finish = "SAFETY";
    const cand = e.candidates?.[0];
    if (!cand) continue;
    for (const p of cand.content?.parts ?? []) {
      const last = parts.at(-1);
      const plain = (x) => x && Object.keys(x).join() === "text";
      if (plain(p) && plain(last)) last.text += p.text;
      else parts.push({ ...p });
      if (p.text && !p.thought) {
        text += p.text;
        onText(p.text);
      }
      if (p.toolCall) onTool("web_search");
      if (p.functionCall)
        calls.push({ type: "tool_use", id: p.functionCall.id ?? `local-${crypto.randomUUID()}`, callId: p.functionCall.id, name: p.functionCall.name, input: p.functionCall.args ?? {} });
    }
    const g = cand.groundingMetadata;
    for (const c of g?.groundingChunks ?? []) if (c.web?.uri) sources.set(c.web.uri, c.web.title);
    for (const q of g?.webSearchQueries ?? []) sources.set(`https://www.google.com/search?q=${encodeURIComponent(q)}`, `Google: ${q}`);
    if (cand.finishReason) finish = cand.finishReason;
  }

  if (/SAFETY|BLOCKLIST|PROHIBITED_CONTENT|SPII|RECITATION/.test(finish)) return { content: [], stop_reason: "refusal" };
  if (finish === "MAX_TOKENS" && calls.length) finish = ""; // una acción cortada no debe ejecutarse
  if (!["STOP", "MAX_TOKENS"].includes(finish) || (!text && !calls.length)) throw new Error("Respuesta incompleta de Gemini");
  return {
    content: [
      { type: "text", text, citations: [...sources].map(([url, title]) => ({ url, title })) },
      ...calls,
      { type: "gemini", parts },
    ],
    stop_reason: calls.length ? "tool_use" : finish === "STOP" ? "end_turn" : "max_tokens",
  };
}
