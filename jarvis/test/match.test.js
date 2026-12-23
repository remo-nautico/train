import test from "node:test";
import assert from "node:assert/strict";
import { bestMatch, isSafeToOpen } from "../desktop/match.js";

const apps = ["Google Chrome", "Word", "WordPad", "Uninstall Spotify", "Spotify", "Visual Studio Code", "Configuración"].map((name) => ({ name }));
const pick = (q) => bestMatch(apps, q).match?.name;

test("elige el programa por su nombre hablado", () => {
  assert.equal(pick("spotify"), "Spotify");
  assert.equal(pick("chrome"), "Google Chrome");
  assert.equal(pick("word"), "Word");
  assert.equal(pick("la configuracion"), "Configuración");
  assert.equal(pick("visual studio"), "Visual Studio Code");
  assert.equal(pick("photoshop"), undefined);
  assert.equal(pick(""), undefined);
});

test("no abre nada ejecutable", () => {
  for (const f of ["a.exe", "a.bat", "a.PS1", "a.sh", "a.docm", "a.lnk", "a.html", "sinextension"]) assert.equal(isSafeToOpen(f, false), false, f);
  assert.equal(isSafeToOpen("Informe.PDF", false), true);
  assert.equal(isSafeToOpen("Malo.app", true), false);
  assert.equal(isSafeToOpen("Fotos", true), true);
});
