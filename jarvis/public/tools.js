// Acciones que ejecutan tanto la IA como el modo local. Devuelven el texto que
// lee el modelo; si lanzan un Error, el modelo recibe su mensaje.
import { store, save, newId } from "./store.js";

const SKY = [
  [[0], "despejado"], [[1, 2], "poco nuboso"], [[3], "nublado"], [[45, 48], "niebla"],
  [[51, 53, 55, 56, 57], "llovizna"], [[61, 63, 65, 66, 67, 80, 81, 82], "lluvia"],
  [[71, 73, 75, 77, 85, 86], "nieve"], [[95, 96, 99], "tormenta"],
];
const sky = (code) => SKY.find(([codes]) => codes.includes(code))?.[1] ?? "variable";

export const ACCENTS = ["cian", "ambar", "rojo", "verde", "violeta"];
export let weather = null;

const text = (v, what) => {
  if (typeof v !== "string" || !v.trim()) throw new Error(`Falta ${what}.`);
  return v.trim().slice(0, 500);
};
function removeFrom(list, id) {
  const item = store[list].find((x) => x.id === id);
  if (!item) throw new Error(`No hay ningún elemento con id ${id}.`);
  save({ [list]: store[list].filter((x) => x !== item) });
  return item;
}
async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error("El servicio meteorológico no responde.");
  return res.json();
}

export const tools = {
  set_timer({ seconds, label }) {
    if (!Number.isFinite(seconds) || seconds < 1 || seconds > 86400) throw new Error("La duración debe estar entre 1 segundo y 24 horas.");
    const timer = { id: newId(), label: text(label || "Temporizador", "el nombre"), total: seconds, end: Date.now() + seconds * 1000 };
    save({ timers: [...store.timers, timer] });
    return `Temporizador iniciado con id ${timer.id}.`;
  },
  cancel_timer: ({ id }) => `Cancelado: ${removeFrom("timers", id).label}.`,
  add_task({ text: t }) {
    const task = { id: newId(), text: text(t, "el texto de la tarea") };
    save({ tasks: [...store.tasks, task] });
    return `Tarea añadida con id ${task.id}.`;
  },
  complete_task: ({ id }) => `Hecha: ${removeFrom("tasks", id).text}.`,
  remember({ fact }) {
    const item = { id: newId(), text: text(fact, "el dato") };
    save({ memory: [...store.memory, item] });
    return `Guardado con id ${item.id}.`;
  },
  forget: ({ id }) => `Olvidado: ${removeFrom("memory", id).text}.`,

  async get_weather({ city }) {
    const q = text(city, "la ciudad");
    const find = async (name) =>
      (await getJson(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=es&name=${encodeURIComponent(name)}`)).results?.[0];
    // El buscador no entiende "Ciudad, País": se reintenta solo con la ciudad.
    const place = (await find(q)) ?? (q.includes(",") ? await find(q.split(",")[0].trim()) : null);
    if (!place) throw new Error(`No encuentro la ciudad «${q}».`);
    const f = await getJson(
      `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}` +
        "&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,relative_humidity_2m" +
        "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=3&timezone=auto");
    weather = {
      city: place.name,
      country: place.country ?? "",
      temp: Math.round(f.current.temperature_2m),
      feels: Math.round(f.current.apparent_temperature),
      sky: sky(f.current.weather_code),
      wind: Math.round(f.current.wind_speed_10m),
      humidity: f.current.relative_humidity_2m,
      days: f.daily.time.map((date, i) => ({
        date,
        sky: sky(f.daily.weather_code[i]),
        max: Math.round(f.daily.temperature_2m_max[i]),
        min: Math.round(f.daily.temperature_2m_min[i]),
        rain: f.daily.precipitation_probability_max[i],
      })),
    };
    save({ city: q });
    return JSON.stringify(weather);
  },

  open_website({ url }) {
    let u;
    try { u = new URL(url); } catch { throw new Error("La dirección no es válida."); }
    if (!/^https?:$/.test(u.protocol)) throw new Error("Solo puedo abrir páginas web.");
    // Con "noopener" window.open siempre devuelve null, así que se corta después.
    const win = window.open(u.href, "_blank");
    if (win) {
      win.opener = null;
      return "Página abierta.";
    }
    dispatchEvent(new CustomEvent("jarvis:link", { detail: u.href }));
    return "El navegador bloqueó la ventana. Hay un enlace en pantalla para que el usuario lo pulse.";
  },

  set_accent({ color }) {
    if (!ACCENTS.includes(color)) throw new Error(`Colores disponibles: ${ACCENTS.join(", ")}.`);
    save({ accent: color });
    return "Color cambiado.";
  },
};

export async function runTool(name, input) {
  // En la app de escritorio, estas acciones las ejecuta el proceso principal.
  if (globalThis.desktop?.actions.includes(name)) {
    const res = await globalThis.desktop.run(name, input ?? {});
    if (res.error) throw new Error(res.error);
    return res.value;
  }
  if (!Object.hasOwn(tools, name)) throw new Error(`No existe la herramienta ${name}.`);
  return tools[name](input ?? {});
}
