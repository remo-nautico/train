import { store } from "./store.js";
import { plain } from "./local.js";
import { DesktopRecognition } from "./desktop-recognition.js";

// Electron trae la API de Chrome pero no el servicio de Google que hay detrás.
const Recognition = window.desktop ? DesktopRecognition : window.SpeechRecognition || window.webkitSpeechRecognition;
const LANG = navigator.language?.startsWith("es") ? navigator.language : "es-ES";
const MOBILE = /Android|iPhone|iPad/i.test(navigator.userAgent);
const synth = window.speechSynthesis;

export const canListen = Boolean(Recognition);
export const voices = () => synth?.getVoices().filter((v) => v.lang.startsWith("es")) ?? [];

// El reconocedor en español transcribe "Jarvis" de muchas maneras.
export function afterWakeWord(text, name) {
  const flat = plain(text);
  const pattern = plain(name) === "jarvis" ? "(?:(?:jar|yar|har|char|gar|llar)[vb][iy][sz]?|[jh]arris)" : plain(name).replace(/[^a-z0-9 ]/g, "");
  const m = pattern && flat.match(new RegExp(`(?:^|\\s)${pattern}(?=$|[\\s,.!?])`));
  return m ? text.normalize("NFC").slice(m.index + m[0].length).replace(/^[\s,.!?]+/, "") : null;
}

export class Voice {
  level = 0;
  #rec = null;
  #manual = false; // el usuario pulsó el micrófono
  #armedUntil = 0; // ventana para hablar sin repetir el nombre
  #paused = false; // no escuchar mientras responde
  #queue = 0;
  #buffer = "";
  #audio = null;

  constructor({ onCommand, onInterim, onChange, onError }) {
    Object.assign(this, { onCommand, onInterim, onChange, onError });
  }

  get listening() { return Boolean(this.#rec) && (this.#manual || this.armed); }
  get armed() { return Date.now() < this.#armedUntil; }
  get speaking() { return this.#queue > 0; }

  /* ---- Escuchar ---- */

  toggle() {
    if (this.listening) return this.stopListening();
    this.stopSpeaking();
    this.#paused = false;
    this.#manual = true;
    if (this.#rec) this.onChange();
    else this.#start();
  }

  stopListening() {
    this.#manual = false;
    this.#armedUntil = 0;
    this.#rec?.abort();
  }

  // Aplica el modo "escuchar siempre" según ajustes y estado.
  sync() {
    if (store.wake && !this.#paused && !this.#rec) this.#start();
    else if (!store.wake && !this.#manual) this.#rec?.abort();
  }

  pause() {
    this.#paused = true;
    this.#manual = false;
    this.#rec?.abort();
  }

  resume(followUp) {
    this.#paused = false;
    if (followUp && store.wake) this.#armedUntil = Date.now() + 8000;
    this.sync();
    setTimeout(() => this.onChange(), 8100);
  }

  #start() {
    if (!Recognition) return;
    const rec = (this.#rec = new Recognition());
    rec.lang = LANG;
    rec.interimResults = true;
    rec.continuous = !this.#manual;
    let fatal = false;
    rec.onresult = (e) => {
      if (this.#rec !== rec || this.#paused) return;
      let interim = "", final = "";
      for (let i = e.resultIndex; i < e.results.length; i++)
        e.results[i].isFinal ? (final += e.results[i][0].transcript) : (interim += e.results[i][0].transcript);
      if (interim && this.listening) this.onInterim(interim);
      if (final) this.#heard(final.trim());
    };
    rec.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        fatal = true;
        this.onError(window.desktop
          ? "No tengo permiso para usar el micrófono. Actívalo en los ajustes de privacidad de tu sistema."
          : "No tengo permiso para usar el micrófono. Actívalo en el candado de la barra de direcciones.");
      } else if (e.error === "network" || e.error === "audio-capture") {
        fatal = true;
        this.onError(e.error === "network" ? "Este navegador no llega a su servicio de voz. Prueba con Chrome o Safari, o usa la app de escritorio." : "No encuentro ningún micrófono.");
      }
    };
    rec.onnotice = (e) => this.onError(e.message);
    rec.onend = () => {
      if (this.#rec !== rec) return;
      this.#rec = null;
      this.#manual = false;
      this.#stopMeter();
      this.onChange();
      if (!fatal && store.wake) setTimeout(() => this.sync(), 400);
    };
    try {
      rec.start();
      this.#startMeter();
    } catch {
      this.#rec = null;
    }
    this.onChange();
  }

  #heard(text) {
    const command = afterWakeWord(text, store.name);
    if (this.#manual || this.armed) {
      this.#armedUntil = 0;
      this.onCommand(command || text);
    } else if (command) {
      this.onCommand(command);
    } else if (command === "") {
      this.#armedUntil = Date.now() + 8000;
      setTimeout(() => this.onChange(), 8100);
      this.onChange();
    }
  }

  // En móviles abrir el micrófono dos veces rompe el reconocimiento.
  async #startMeter() {
    if (MOBILE || !navigator.mediaDevices) return;
    const rec = this.#rec;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (this.#rec !== rec) return stream.getTracks().forEach((t) => t.stop());
      const ctx = new AudioContext();
      const node = ctx.createAnalyser();
      node.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(node);
      this.#audio = { stream, ctx, node, data: new Uint8Array(node.fftSize) };
    } catch {
      /* sin medidor: la voz funciona igual */
    }
  }
  #stopMeter() {
    this.#audio?.stream.getTracks().forEach((t) => t.stop());
    this.#audio?.ctx.close();
    this.#audio = null;
  }

  // Volumen para animar el núcleo. La síntesis no expone su audio: se simula
  // con el inicio de cada palabra.
  measure() {
    if (this.speaking) {
      this.level = Math.max(0.25, this.level * 0.93);
    } else if (this.#audio && this.listening) {
      const { node, data } = this.#audio;
      node.getByteTimeDomainData(data);
      let sum = 0;
      for (const v of data) sum += ((v - 128) / 128) ** 2;
      this.level = Math.min(1, Math.sqrt(sum / data.length) * 5);
    } else this.level = 0;
    return this.level;
  }

  /* ---- Hablar ---- */

  // Recibe texto a trozos y lo dice frase a frase, sin esperar al final.
  feed(chunk) {
    this.#buffer += chunk;
    let m;
    while ((m = this.#buffer.match(/^[\s\S]*?(?:[.!?…]+["»)]*\s+|\n+)/))) {
      this.#buffer = this.#buffer.slice(m[0].length);
      this.#say(m[0]);
    }
  }
  flush() {
    this.#say(this.#buffer);
    this.#buffer = "";
  }

  #say(text) {
    text = text.trim();
    if (!text || !store.speak || !synth) return;
    const u = new SpeechSynthesisUtterance(text);
    const voice = voices().find((v) => v.voiceURI === store.voice) ?? voices().find((v) => v.lang === LANG) ?? voices()[0];
    if (voice) u.voice = voice;
    u.lang = voice?.lang ?? LANG;
    u.rate = store.rate;
    u.pitch = 0.9;
    u.onboundary = () => (this.level = 0.6 + Math.random() * 0.4);
    let done = false;
    u.onend = u.onerror = () => {
      if (done || u.cancelled) return;
      done = true;
      this.#queue--;
      this.#pending.delete(u);
      this.onChange();
    };
    this.#queue++;
    this.#pending.add(u);
    synth.speak(u);
    this.onChange();
  }
  #pending = new Set(); // evita además que Chrome recolecte la locución a medias

  stopSpeaking() {
    this.#buffer = "";
    for (const u of this.#pending) u.cancelled = true;
    this.#pending.clear();
    this.#queue = 0;
    synth?.cancel();
    this.onChange();
  }
}
