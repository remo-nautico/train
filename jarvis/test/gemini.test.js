import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

const seen = [];
let script = [];
const api = http.createServer(async (req, res) => {
  let b = "";
  for await (const c of req) b += c;
  const model = req.url.match(/models\/([^:]+):/)?.[1];
  const body = JSON.parse(b);
  seen.push({ model, body });
  const step = script.shift();
  if (step.status) {
    res.writeHead(step.status);
    return res.end(JSON.stringify({ error: { code: step.status, message: step.message } }));
  }
  res.end(step.map((c) => `data: ${JSON.stringify(c)}\r\n\r\n`).join(""));
});
await new Promise((r) => api.listen(0, "127.0.0.1", r));
process.env.GEMINI_BASE_URL = `http://127.0.0.1:${api.address().port}`;
const { geminiTurn } = await import("../gemini.js");
test.after(() => api.close());

const part = (p, finishReason) => ({ candidates: [{ content: { role: "model", parts: [p] }, finishReason }] });
const tools = [{ name: "look", description: "d", input_schema: { type: "object", properties: {} } }, { type: "web_search_x", name: "web_search" }];
const user = { role: "user", content: [{ type: "text", text: "hola" }] };
const turn = (messages) => {
  let text = "";
  return geminiTurn({ key: "k", system: "s", tools, messages, effort: "low", onText: (t) => (text += t), onTool() {} }).then((m) => ({ ...m, text }));
};

test("llamada a una herramienta y vuelta con imagen, firma e id", async () => {
  script = [[part({ functionCall: { id: "c1", name: "look", args: {} }, thoughtSignature: "FIRMA" }, "STOP")], [part({ text: "Veo " }), part({ text: "algo." }, "STOP")]];
  const a = await turn([user]);
  assert.equal(a.stop_reason, "tool_use");
  const call = a.content.find((b) => b.type === "tool_use");
  const b = await turn([user, { role: "assistant", content: a.content }, { role: "user", content: [{ type: "tool_result", tool_use_id: call.id, content: [{ type: "image", source: { media_type: "image/jpeg", data: "AAA" } }] }] }]);
  assert.equal(b.text, "Veo algo.");
  assert.equal(b.stop_reason, "end_turn");
  const [, model, result] = seen.at(-1).body.contents;
  assert.equal(model.parts[0].thoughtSignature, "FIRMA");
  assert.equal(result.parts[0].functionResponse.id, "c1");
  assert.equal(result.parts[0].functionResponse.parts[0].inlineData.data, "AAA");
  assert.equal(seen[0].body.tools[0].functionDeclarations.length, 1);
  assert.deepEqual(seen[0].body.tools[1], { googleSearch: {} });
});

test("bloqueos y respuestas cortadas no ejecutan nada", async () => {
  script = [[{ promptFeedback: { blockReason: "SAFETY" } }]];
  assert.equal((await turn([user])).stop_reason, "refusal");
  script = [[part({ functionCall: { name: "look" } }, "MAX_TOKENS")]];
  await assert.rejects(turn([user]));
});

test("si la búsqueda no está en el plan sigue sin ella, y si se agota un modelo usa el otro", async () => {
  seen.length = 0;
  const no = { status: 429, message: "quota" };
  script = [no, no, no, [part({ text: "ok" }, "STOP")]];
  assert.equal((await turn([user])).text, "ok");
  assert.deepEqual(seen.map((s) => [s.model, s.body.tools.length]), [["gemini-flash-latest", 2], ["gemini-flash-latest", 1], ["gemini-flash-lite-latest", 2], ["gemini-flash-lite-latest", 1]]);
  script = [no, no];
  await assert.rejects(turn([user]), /cupo gratuito/);
});
