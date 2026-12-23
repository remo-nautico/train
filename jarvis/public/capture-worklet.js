// Agrupa el micrófono (16 kHz, mono) en bloques de 1536 muestras.
class Capture extends AudioWorkletProcessor {
  buf = new Float32Array(1536);
  n = 0;
  process([input]) {
    for (const v of input[0] ?? []) {
      this.buf[this.n++] = v;
      if (this.n === this.buf.length) {
        this.port.postMessage(this.buf.slice());
        this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor("capture", Capture);
