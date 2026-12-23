// Script clásico: con doble clic (file://) el navegador bloquea los módulos,
// así que app.js no llega a arrancar. Aquí se explica qué hacer.
if (location.protocol === "file:") {
  document.getElementById("link").textContent = "Sin arrancar";
  document.getElementById("state").textContent = "Falta un paso";
  const p = document.createElement("p");
  p.className = "msg";
  p.textContent =
    "Jarvis no funciona abriendo este archivo con doble clic.\n\n" +
    "1. Abre una terminal en la carpeta jarvis.\n" +
    "2. Ejecuta: npm install\n" +
    "3. Ejecuta: npm start\n" +
    "4. Entra en http://localhost:3000";
  document.getElementById("log").append(p);
}
