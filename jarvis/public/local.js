// Modo local: órdenes básicas sin IA, para cuando no hay servidor o clave.
import { runTool, weather, ACCENTS } from "./tools.js";
import { store } from "./store.js";

export const plain = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

const HELP = "En modo local puedo darte la hora, consultar el clima, poner temporizadores, apuntar tareas, recordar datos, hacer cálculos, abrir páginas y cambiar de color. Para conversar de verdad, conecta la IA con tu clave de API.";

export function parseDuration(s) {
  const t = plain(s).replace(/media hora/g, "30 minutos").replace(/\b(un|una)\b/g, "1");
  let total = 0;
  for (const [, n, unit] of t.matchAll(/(\d+(?:[.,]\d+)?)\s*(h|m|s)[a-z]*/g))
    total += parseFloat(n.replace(",", ".")) * { h: 3600, m: 60, s: 1 }[unit];
  return Math.round(total);
}

// Calculadora por descenso recursivo: + - * / ^ y paréntesis.
export function calc(src) {
  const tk = src.replace(/,/g, ".").match(/\d+(?:\.\d+)?|[-+*/^()]/g) ?? [];
  let i = 0;
  const atom = () => {
    if (tk[i] === "-") return i++, -power();
    if (tk[i] === "(") {
      i++;
      const v = sum();
      if (tk[i++] !== ")") throw new Error("paréntesis");
      return v;
    }
    const v = Number(tk[i++]);
    if (Number.isNaN(v)) throw new Error("número");
    return v;
  };
  const power = () => { const b = atom(); return tk[i] === "^" ? (i++, b ** power()) : b; };
  const product = () => { let v = power(); while (tk[i] === "*" || tk[i] === "/") v = tk[i++] === "*" ? v * power() : v / power(); return v; };
  const sum = () => { let v = product(); while (tk[i] === "+" || tk[i] === "-") v = tk[i++] === "+" ? v + product() : v - product(); return v; };
  const v = sum();
  if (i < tk.length) throw new Error("sobra texto");
  return v;
}

const find = (list, q) => store[list].find((x) => plain(x.text ?? x.label).includes(plain(q.trim())));

const RULES = [
  [/^(?:que hora es|(?:dime |dame )?la hora)/, () => `Son las ${new Date().toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" })}.`],
  [/^(?:que (?:dia|fecha)|a que (?:dia|fecha))/, () => `Hoy es ${new Date().toLocaleDateString("es", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}.`],
  [/\b(?:clima|tiempo|temperatura)\b(?:.*?\b(?:en|de)\s+(.+))?/, async (m) => {
    const city = m[1] || store.city;
    if (!city) return "¿De qué ciudad? Dime, por ejemplo: clima en Madrid.";
    await runTool("get_weather", { city });
    return `En ${weather.city}, ${weather.temp} grados y ${weather.sky}. Máxima de ${weather.days[0].max} y mínima de ${weather.days[0].min}.`;
  }],
  [/\b(?:temporizador|cuenta atras|avisame en|alarma en)\b/, async (_m, raw) => {
    const seconds = parseDuration(raw);
    if (!seconds) return "¿De cuánto tiempo? Por ejemplo: temporizador de 10 minutos.";
    const label = raw.match(/\bpara (?:el |la |los |las )?([^\d]+)$/i)?.[1] ?? "Temporizador";
    await runTool("set_timer", { seconds, label: label[0].toUpperCase() + label.slice(1) });
    return "Temporizador en marcha.";
  }],
  [/^(?:completa|termine|marca|borra|quita|tacha) (?:la |mi )?(?:tarea )?(.+)/, async (m) => {
    const task = find("tasks", m[1]);
    if (!task) return "No encuentro esa tarea.";
    await runTool("complete_task", { id: task.id });
    return `Tarea completada: ${task.text}.`;
  }],
  [/^(?:anade|agrega|apunta|anota|nueva tarea|tarea)\b(?: (?:la |una )?tarea)?[: ]*(.+)/, async (m) => {
    await runTool("add_task", { text: m[1][0].toUpperCase() + m[1].slice(1) });
    return "Apuntado.";
  }],
  [/^(?:recuerda|acuerdate de)(?: que)? (.+)/, async (m) => { await runTool("remember", { fact: m[1] }); return "Lo recordaré."; }],
  [/^(?:abre|abrir|ve a) (.+)/, async (m) => {
    const q = m[1].replace(/\s+/g, "").toLowerCase();
    return runTool("open_website", { url: /^https?:/.test(q) ? q : `https://${q.includes(".") ? q : `${plain(q)}.com`}` });
  }],
  [new RegExp(`\\b(${ACCENTS.join("|")})\\b`), async (m) => { await runTool("set_accent", { color: plain(m[1]) }); return "Interfaz actualizada."; }],
  [/^(?:hola|buenas|buenos dias|hey)\b/, () => "A tu servicio. ¿Qué necesitas?"],
  [/^(?:ayuda|que puedes hacer|que sabes hacer)/, () => HELP],
];

export async function localReply(input) {
  const raw = input.trim().normalize("NFC").replace(/^[¿¡]+|[?!.]+$/g, "");
  const flat = plain(raw);
  const math = flat.replace(/^(?:cuanto es|calcula)\s+/, "").replace(/\bpor\b|x/g, "*").replace(/\bentre\b/g, "/").replace(/\bmas\b/g, "+").replace(/\bmenos\b/g, "-");
  if (/^[\d\s.,+\-*/^()]+$/.test(math) && /\d\s*[-+*/^]/.test(math)) {
    const v = calc(math);
    return Number.isFinite(v) ? `El resultado es ${v.toLocaleString("es", { maximumFractionDigits: 6 })}.` : "Eso no tiene un resultado finito.";
  }
  for (const [re, fn] of RULES) {
    const m = flat.match(re);
    if (!m) continue;
    // plain() conserva la longitud en texto NFC: se recupera el original con acentos.
    if (m[1]) {
      const at = flat.lastIndexOf(m[1]);
      m[1] = raw.slice(at, at + m[1].length);
    }
    return fn(m, raw);
  }
  return `Eso necesita la IA, y ahora estoy en modo local. ${HELP}`;
}
