import test from "node:test";
import assert from "node:assert/strict";

globalThis.localStorage = { getItem: () => null, setItem() {} };
const { calc, parseDuration, localReply } = await import("../public/local.js");
const { store } = await import("../public/store.js");

test("calculadora", () => {
  assert.equal(calc("2+3*4"), 14);
  assert.equal(calc("(2+3)*-4"), -20);
  assert.equal(calc("2^3^2"), 512);
  assert.equal(calc("-2^2"), -4);
  assert.throws(() => calc("2+"));
});

test("duraciones", () => {
  assert.equal(parseDuration("temporizador de 1 hora y 30 minutos"), 5400);
  assert.equal(parseDuration("un minuto"), 60);
  assert.equal(parseDuration("media hora"), 1800);
});

test("órdenes locales", async () => {
  assert.match(await localReply("¿Cuánto es 12 por 12?"), /144/);
  await localReply("Añade comprar piñas");
  assert.equal(store.tasks[0].text, "Comprar piñas");
  await localReply("completa la tarea comprar");
  assert.equal(store.tasks.length, 0);
  await localReply("pon un temporizador de 10 minutos para la pasta");
  assert.equal(store.timers[0].total, 600);
  assert.equal(store.timers[0].label, "Pasta");
  await localReply("pon la interfaz en rojo");
  assert.equal(store.accent, "rojo");
  assert.match(await localReply("escribe un poema"), /modo local/);
});
