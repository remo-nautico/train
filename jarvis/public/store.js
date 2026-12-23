const KEY = "jarvis";
const DEFAULTS = {
  name: "Jarvis", address: "", voice: "", rate: 1.05, speak: true, wake: false, token: "",
  accent: "cian", city: "", tasks: [], memory: [], timers: [], nextId: 1,
};

function load() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY)) };
  } catch {
    return { ...DEFAULTS };
  }
}

export const store = load();
export const events = new EventTarget();

export function save(patch = {}) {
  Object.assign(store, patch);
  try {
    localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    /* almacenamiento bloqueado: se mantiene en memoria */
  }
  events.dispatchEvent(new Event("change"));
}

export const newId = () => store.nextId++;
