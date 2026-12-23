// Proceso aparte: detecta cuándo hablas y lo transcribe sin salir del equipo.
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const models = process.argv[2];
const send = (m) => process.parentPort.postMessage(m);
const RATE = 16000;
let vad, recognizer, sherpa, speaking = false;

function load() {
  if (recognizer) return;
  send({ type: "loading" });
  sherpa = require("sherpa-onnx-node");
  const asr = (f) => path.join(models, "asr", f);
  vad = new sherpa.Vad({
    sileroVad: { model: path.join(models, "silero_vad.onnx"), threshold: 0.5, minSilenceDuration: 0.6, minSpeechDuration: 0.25, maxSpeechDuration: 20, windowSize: 512 },
    sampleRate: RATE, numThreads: 1,
  }, 60);
  recognizer = new sherpa.OfflineRecognizer({
    modelConfig: {
      transducer: { encoder: asr("encoder.int8.onnx"), decoder: asr("decoder.int8.onnx"), joiner: asr("joiner.int8.onnx") },
      tokens: asr("tokens.txt"), modelType: "nemo_transducer", numThreads: 4,
    },
  });
}

function transcribe(samples, sampleRate = RATE) {
  const stream = recognizer.createStream();
  stream.acceptWaveform({ samples, sampleRate });
  recognizer.decode(stream);
  return recognizer.getResult(stream).text.trim();
}

function audio(samples) {
  for (let i = 0; i + 512 <= samples.length; i += 512) vad.acceptWaveform(samples.subarray(i, i + 512));
  if (vad.isDetected() !== speaking) {
    speaking = !speaking;
    if (speaking) send({ type: "speech" });
  }
  while (!vad.isEmpty()) {
    // Electron no admite memoria externa: hay que pedir una copia.
    const { samples: segment } = vad.front(false);
    vad.pop();
    send({ type: "text", text: transcribe(segment) });
  }
}

process.parentPort.on("message", ({ data }) => {
  try {
    if (data.type === "start") {
      load();
      vad.reset();
      speaking = false;
    } else if (data.type === "audio" && vad) audio(data.samples);
    else if (data.type === "file") {
      load();
      const w = sherpa.readWave(data.path, false);
      send({ type: "text", text: transcribe(w.samples, w.sampleRate) });
    }
  } catch (err) {
    send({ type: "error", message: err.message });
  }
});
