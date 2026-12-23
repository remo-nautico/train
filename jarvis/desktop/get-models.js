// Descarga los modelos de voz a models/ y comprueba que son los esperados.
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "models");
const BASE = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/";
const PACK = "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8";
const SHA = {
  "silero_vad.onnx": "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6",
  "asr/decoder.int8.onnx": "0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5",
  "asr/encoder.int8.onnx": "269c3819b33395c9a85b68afa6378d76cb52ccb2f38cb9e657285c23e0a1ebe8",
  "asr/joiner.int8.onnx": "cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98",
  "asr/tokens.txt": "d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d",
};

async function valid(name) {
  const hash = createHash("sha256");
  try {
    await pipeline(createReadStream(path.join(dir, name)), hash);
  } catch {
    return false;
  }
  return hash.digest("hex") === SHA[name];
}
async function download(name, to) {
  console.log(`Descargando ${name}…`);
  const res = await fetch(BASE + name);
  if (!res.ok) throw new Error(`${name}: ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(to));
}

await mkdir(path.join(dir, "asr"), { recursive: true });
if (!(await valid("silero_vad.onnx"))) await download("silero_vad.onnx", path.join(dir, "silero_vad.onnx"));
const files = Object.keys(SHA).filter((f) => f.startsWith("asr/"));
if (!(await Promise.all(files.map(valid))).every(Boolean)) {
  const tar = path.join(dir, "asr.tar.bz2");
  await download(`${PACK}.tar.bz2`, tar);
  execFileSync("tar", ["xjf", "asr.tar.bz2"], { cwd: dir, stdio: "inherit" });
  for (const f of files) await rename(path.join(dir, PACK, path.basename(f)), path.join(dir, f));
  await rm(path.join(dir, PACK), { recursive: true });
  await rm(tar);
}
for (const f of Object.keys(SHA)) if (!(await valid(f))) throw new Error(`${f} no coincide con el original.`);
console.log("Modelos de voz listos.");
