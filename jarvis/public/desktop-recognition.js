// Misma interfaz que SpeechRecognition del navegador, pero con el reconocedor
// que lleva la app de escritorio (desktop/speech.js).
let active = null;
let noticed = false;
globalThis.desktop?.onSpeech((e) => active?.handle(e));

export class DesktopRecognition {
  continuous = false;
  #audio = null;
  #ended = false;
  #timer = 0;

  start() {
    active = this;
    this.#open();
  }

  async #open() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (this.#ended) return stream.getTracks().forEach((t) => t.stop());
      const ctx = new AudioContext({ sampleRate: 16000 });
      this.#audio = { stream, ctx };
      await ctx.audioWorklet.addModule("capture-worklet.js");
      if (this.#ended) return;
      const node = new AudioWorkletNode(ctx, "capture", { numberOfOutputs: 0 });
      node.port.onmessage = (e) => !this.#ended && window.desktop.sendAudio(e.data);
      ctx.createMediaStreamSource(stream).connect(node);
      window.desktop.startSpeech();
      if (!this.continuous) this.#timer = setTimeout(() => this.abort(), 10_000);
    } catch (err) {
      this.#fail(err.name === "NotAllowedError" ? "not-allowed" : "audio-capture");
    }
  }

  handle(e) {
    if (e.type === "loading" && !noticed) {
      noticed = true;
      this.onnotice?.({ message: "Preparando el reconocimiento de voz. Solo tarda unos segundos la primera vez." });
    } else if (e.type === "speech") clearTimeout(this.#timer);
    else if (e.type === "error") {
      this.onnotice?.({ message: `El reconocimiento de voz falló: ${e.message}` });
      this.#fail("engine");
    } else if (e.type === "text") {
      if (e.text) {
        const result = [{ transcript: e.text }];
        result.isFinal = true;
        this.onresult?.({ resultIndex: 0, results: [result] });
      }
      if (!this.continuous) this.abort();
    }
  }

  #fail(error) {
    if (this.#ended) return;
    this.onerror?.({ error });
    this.abort();
  }

  abort() {
    if (this.#ended) return;
    this.#ended = true;
    clearTimeout(this.#timer);
    if (active === this) active = null;
    window.desktop.stopSpeech();
    this.#audio?.stream.getTracks().forEach((t) => t.stop());
    this.#audio?.ctx.close();
    setTimeout(() => this.onend?.());
  }
}
