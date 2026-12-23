import { Core } from "./core.js";
import { store, save, events } from "./store.js";
import { runTool, weather } from "./tools.js";
import { localReply } from "./local.js";
import { ask, resetHistory, headers } from "./brain.js";
import { Voice, voices, canListen } from "./voice.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
};
const cap = (s) => s[0].toUpperCase() + s.slice(1);

const ACTIONS = {
  set_timer: "Preparando temporizador", cancel_timer: "Cancelando temporizador", add_task: "Apuntando tarea",
  complete_task: "Completando tarea", remember: "Guardando en memoria", forget: "Borrando de memoria",
  get_weather: "Consultando el clima", open_website: "Abriendo página", set_accent: "Cambiando color",
  web_search: "Buscando en la web", open_app: "Abriendo programa", find_files: "Buscando archivos",
  open_file: "Abriendo archivo", set_volume: "Ajustando volumen", control_media: "Controlando la música",
  control_power: "Controlando el equipo", look_at_screen: "Mirando la pantalla",
  read_clipboard: "Leyendo el portapapeles", write_clipboard: "Copiando",
};
const STATES = { idle: "En espera", listening: "Te escucho", thinking: "Pensando", speaking: "Respondiendo" };

const core = new Core($("core"), document.querySelector(".stage"));
let online = false;
let busy = null; // AbortController de la petición en curso
let activity = "";
let writing = false; // el texto ya está llegando
let answering = false; // hay una respuesta que aún se está dando
let byVoice = false;

/* ---------- Estado ---------- */

const voice = new Voice({
  onCommand: (text) => submit(text, true),
  onInterim: (text) => ($("input").value = text),
  onChange: refresh,
  onError: (text) => addMessage("error", text),
});

function refresh() {
  if (answering && !busy && !voice.speaking) {
    answering = false;
    voice.resume(byVoice);
  }
  const state = voice.speaking || (busy && writing) ? "speaking" : busy ? "thinking" : voice.listening ? "listening" : "idle";
  core.state = state;
  document.body.dataset.state = state;
  const label = state === "thinking" && activity ? activity
    : state === "idle" && store.wake && canListen ? `Di «${store.name}»` : STATES[state];
  if ($("state").textContent !== label) $("state").textContent = label;
  $("mic").setAttribute("aria-pressed", String(voice.listening));
  $("send").textContent = busy || voice.speaking ? "Detener" : "Enviar";
}

/* ---------- Conversación ---------- */

const log = $("log");
function addMessage(kind, text = "") {
  const p = el("p", { className: `msg ${kind}`, textContent: text });
  log.append(p);
  log.scrollTop = log.scrollHeight;
  return p;
}
function addLinks(links) {
  const box = el("p", { className: "act" });
  for (const [url, title] of links) box.append(el("a", { href: url, target: "_blank", rel: "noopener noreferrer", textContent: title }));
  log.append(box);
  log.scrollTop = log.scrollHeight;
}

function stop() {
  busy?.abort();
  busy = null;
  activity = "";
  voice.stopSpeaking();
}

async function submit(raw, spoken = false) {
  const text = raw.trim();
  if (!text) return;
  answering = false;
  stop();
  $("input").value = "";
  document.body.classList.remove("panels-open");
  $("panels-btn").setAttribute("aria-expanded", "false");
  voice.pause();
  byVoice = spoken;
  answering = true;
  writing = false;
  activity = "";
  addMessage("user", text);
  const mine = (busy = new AbortController());
  refresh();

  let bubble = null;
  const sources = new Map();
  const onText = (t) => {
    if (busy !== mine) return;
    if (!bubble) {
      t = t.trimStart();
      if (!t) return;
      bubble = addMessage("jarvis");
    }
    if (!writing) {
      writing = true;
      refresh();
    }
    const pinned = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
    bubble.textContent += t;
    if (pinned) log.scrollTop = log.scrollHeight;
    voice.feed(t);
  };

  try {
    if (online) {
      await ask(text, {
        text: onText,
        tool: (name) => { if (busy === mine) { activity = ACTIONS[name] ?? ""; writing = false; refresh(); } },
        sources: (list) => {
          for (const { url, title } of list)
            if (/^https?:/.test(url)) sources.set(url, title || new URL(url).hostname);
        },
      }, mine.signal);
    } else onText(await localReply(text));
    if (busy === mine) voice.flush();
    if (sources.size && busy === mine) addLinks([...sources].slice(0, 4));
  } catch (err) {
    if (!mine.signal.aborted) {
      voice.stopSpeaking();
      addMessage("error", err instanceof TypeError ? "No hay conexión con el servidor." : err.message);
    }
  } finally {
    if (busy === mine) {
      busy = null;
      activity = "";
    }
    refresh();
  }
}

/* ---------- Paneles ---------- */

const metrics = new Map();
function metric(label, value, ratio) {
  if (value == null) return;
  let m = metrics.get(label);
  if (!m) {
    m = { dd: el("dd") };
    const row = el("div", { className: "metric" }, el("dt", { textContent: label }), m.dd);
    if (ratio != null) row.append((m.bar = el("progress", { max: 1, ariaLabel: label })));
    $("system").append(row);
    metrics.set(label, m);
  }
  m.dd.textContent = value;
  if (m.bar) m.bar.value = ratio;
}
const pct = (v) => `${Math.round(v * 100)} %`;

let battery = null;
navigator.getBattery?.().then((b) => (battery = b)).catch(() => {});

async function pollStatus() {
  const link = $("link");
  let label, bad = true;
  try {
    const t0 = performance.now();
    const res = await fetch("api/status", { headers: headers(), cache: "no-store", signal: AbortSignal.timeout(12_000) });
    if (res.status === 401) {
      $("token-row").hidden = false;
      online = false;
      label = "Falta el código de acceso";
    } else {
      if (!res.ok) throw new Error();
      const s = await res.json();
      metric("CPU", pct(s.cpu), s.cpu);
      metric("RAM", pct(s.ram), s.ram);
      metric("Latencia", `${Math.round(performance.now() - t0)} ms`);
      online = s.brain;
      bad = !s.brain;
      label = s.brain ? `IA en línea: ${s.provider}` : `Modo local: ${s.reason}`;
    }
  } catch {
    online = false;
    label = "Modo local: sin servidor";
  }
  link.textContent = label;
  link.classList.toggle("bad", bad);
  if (battery) metric("Batería", pct(battery.level) + (battery.charging ? ", cargando" : ""), battery.level);
  metric("Imagen", `${Math.round(core.fps)} fps`);
}

function renderList(id, items, empty, tool, verb) {
  $(id).replaceChildren(...(items.length
    ? items.map((it) => el("li", { className: "item" }, el("span", { textContent: it.text }),
        el("button", { textContent: "×", ariaLabel: `${verb}: ${it.text}`, onclick: () => runTool(tool, { id: it.id }) })))
    : [el("li", { className: "empty", textContent: empty })]));
}

function renderWeather() {
  if (!weather) return void $("weather").replaceChildren(el("p", { className: "empty", textContent: "Pregunta por el clima de tu ciudad." }));
  const days = el("div", { className: "days" });
  weather.days.forEach((d, i) => days.append(
    el("span", { textContent: i ? cap(new Date(`${d.date}T12:00`).toLocaleDateString("es", { weekday: "short" })) : "Hoy" }),
    el("span", { textContent: d.sky }), el("span", { textContent: `${d.min}° / ${d.max}°` })));
  $("weather").replaceChildren(
    el("div", { className: "now" }, el("b", { textContent: `${weather.temp}°` }), el("span", { textContent: `${weather.city}, ${weather.sky}` })), days);
}

function render() {
  if (document.documentElement.dataset.accent !== store.accent) {
    document.documentElement.dataset.accent = store.accent;
    core.recolor();
  }
  $("name").textContent = document.title = store.name;
  renderList("tasks", store.tasks, "Nada pendiente.", "complete_task", "Completar");
  renderList("memory", store.memory, "Aún no sé nada de ti.", "forget", "Olvidar");
  renderWeather();
  renderTimers();
}

let timerKey = null;
function renderTimers() {
  const key = store.timers.map((t) => t.id).join();
  if (key !== timerKey) {
    timerKey = key;
    $("timers").replaceChildren(...(store.timers.length
      ? store.timers.map((t) => el("li", { className: "item" }, el("span", { textContent: t.label }), el("b"),
          el("button", { textContent: "×", ariaLabel: `Quitar: ${t.label}`, onclick: () => runTool("cancel_timer", { id: t.id }) })))
      : [el("li", { className: "empty", textContent: "Ninguno activo." })]));
  }
  let next = null;
  store.timers.forEach((t, i) => {
    const left = Math.max(0, Math.ceil((t.end - Date.now()) / 1000));
    const h = Math.floor(left / 3600), mm = String(Math.floor(left / 60) % 60).padStart(2, "0"), ss = String(left % 60).padStart(2, "0");
    const row = $("timers").children[i];
    row.querySelector("b").textContent = left ? (h ? `${h}:` : "") + `${mm}:${ss}` : "Listo";
    row.classList.toggle("done", !left);
    if (left && (!next || t.end < next.end)) next = t;
  });
  core.timer = next ? Math.max(0, (next.end - Date.now()) / 1000 / next.total) : null;
}

let audio = null;
addEventListener("pointerdown", () => (audio ??= new AudioContext()), { once: true });
addEventListener("keydown", () => (audio ??= new AudioContext()), { once: true });
function chime() {
  if (!audio) return;
  [880, 1175, 1568].forEach((f, i) => {
    const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + i * 0.16;
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.2, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
    o.connect(g).connect(audio.destination);
    o.start(t);
    o.stop(t + 0.75);
  });
}

function tick() {
  const now = new Date();
  $("time").textContent = now.toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });
  $("date").textContent = cap(now.toLocaleDateString("es", { weekday: "long", day: "numeric", month: "long" }));
  const due = store.timers.filter((t) => !t.rang && t.end <= Date.now());
  if (due.length) {
    save({ timers: store.timers.map((t) => (due.includes(t) ? { ...t, rang: true } : t)) });
    chime();
    for (const t of due) {
      const text = `Tiempo cumplido: ${t.label}.`;
      addMessage("jarvis", text);
      if (window.desktop && !document.hasFocus()) new Notification(store.name, { body: text });
      if (!busy && !voice.speaking && !voice.listening) {
        voice.pause();
        answering = true;
        byVoice = false;
        voice.feed(text + "\n");
        refresh();
      }
    }
  }
  renderTimers();
}

/* ---------- Ajustes y eventos ---------- */

const dialog = $("settings");
const form = dialog.querySelector("form");
$("settings-btn").onclick = async () => {
  const list = voices();
  form.voice.replaceChildren(el("option", { value: "", textContent: "Automática" }),
    ...list.map((v) => el("option", { value: v.voiceURI, textContent: `${v.name} (${v.lang})` })));
  for (const f of ["name", "address", "voice", "rate", "token"]) form.elements[f].value = store[f];
  for (const f of ["speak", "wake"]) form.elements[f].checked = store[f];
  form.elements.wake.disabled = !canListen;
  $("voice-note").textContent = canListen
    ? "El navegador puede enviar el audio del micrófono a su propio servicio para convertirlo en texto."
    : "Este navegador no reconoce la voz. Usa Chrome, Edge o Safari para hablarle.";
  if (window.desktop) {
    const s = await window.desktop.getSettings();
    $("desktop-rows").hidden = false;
    form.elements.key.value = "";
    form.elements.key.placeholder = s.hasKey ? "Guardada. Pega otra para cambiarla" : "Pega aquí tu clave";
    form.elements.login.checked = s.login;
    form.elements.background.checked = s.background;
    $("hotkey-note").textContent = s.hotkey ? `Atajo para hablarle desde cualquier programa: ${s.hotkey}` : "";
    $("voice-note").textContent = "Tu voz se transcribe en este ordenador, sin enviarla a internet.";
  }
  dialog.returnValue = "";
  dialog.showModal();
};
dialog.onclose = async () => {
  if (dialog.returnValue !== "save") return;
  const f = form.elements;
  save({
    name: f.name.value.trim() || "Jarvis", address: f.address.value.trim(), voice: f.voice.value,
    rate: Number(f.rate.value), token: f.token.value, speak: f.speak.checked, wake: f.wake.checked,
  });
  if (!store.speak) voice.stopSpeaking();
  if (!busy) voice.sync();
  refresh();
  if (window.desktop) {
    // Cada IA guarda la conversación a su manera: con otra clave se empieza de cero.
    if (f.key.value.trim()) resetHistory();
    const { error } = await window.desktop.saveSettings({ key: f.key.value.trim(), login: f.login.checked, background: f.background.checked });
    f.key.value = "";
    if (error) addMessage("error", error);
  }
  pollStatus();
};

$("command").onsubmit = (e) => {
  e.preventDefault();
  const text = $("input").value;
  if (text.trim()) submit(text);
  else { stop(); refresh(); }
};
// answering se apaga antes de stop(): si no, refresh() reanudaría la escucha por su cuenta.
$("mic").onclick = () => { answering = false; stop(); voice.toggle(); };
$("reset").onclick = () => { stop(); resetHistory(); log.replaceChildren(); refresh(); greet(); };
$("panels-btn").onclick = () => $("panels-btn").setAttribute("aria-expanded", String(document.body.classList.toggle("panels-open")));
addEventListener("keydown", (e) => {
  if (dialog.open) return;
  if (e.key === "Escape") { stop(); voice.stopListening(); refresh(); }
  else if (e.key === " " && e.ctrlKey && canListen) { e.preventDefault(); $("mic").click(); }
});
addEventListener("jarvis:link", (e) => addLinks([[e.detail, `Abrir ${new URL(e.detail).hostname}`]]));
events.addEventListener("change", render);
window.desktop?.onHotkey(() => { if (!voice.listening) $("mic").click(); });

function greet() {
  const h = new Date().getHours();
  const hello = h < 6 || h >= 20 ? "Buenas noches" : h < 13 ? "Buenos días" : "Buenas tardes";
  addMessage("jarvis", `${hello}${store.address ? `, ${store.address}` : ""}. ¿En qué puedo ayudarte?`);
}

if (!canListen) {
  $("mic").disabled = true;
  $("mic").title = "Este navegador no reconoce la voz. Prueba con Chrome, Edge o Safari.";
}
render();
tick();
greet();
refresh();
pollStatus();
setInterval(tick, 500);
setInterval(() => !document.hidden && pollStatus(), 5000);
(function meter() { core.level = voice.measure(); requestAnimationFrame(meter); })();
if (store.city) runTool("get_weather", { city: store.city }).catch(() => {});
voice.sync();
$("input").focus({ preventScroll: true });
