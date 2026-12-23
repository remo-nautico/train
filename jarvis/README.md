# Jarvis

Asistente personal con interfaz futurista: habla, escucha y actúa. Entiende el lenguaje natural con Claude y tiene un modo local con órdenes básicas para cuando no hay clave.

## Arrancar

Necesitas Node 22.9 o posterior.

```bash
cd jarvis
npm install
cp .env.example .env   # y pon tu clave en ANTHROPIC_API_KEY
npm start
```

Credenciales: `ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart`

Abre http://localhost:3000. Para hablarle usa Chrome, Edge o Safari. El uso de la API se factura en tu cuenta de Claude Platform.

## Qué hace

- **Voz**: pulsa el micrófono (o Ctrl+Espacio), o activa en Ajustes la escucha continua y di «Jarvis, …». Esc lo calla.
- **Acciones**: temporizadores, tareas, memoria, clima, abrir páginas, cambiar de color y buscar en la web.
- **Núcleo**: reacciona a si escucha, piensa o habla. Las marcas son los segundos del reloj; el arco exterior, el temporizador más próximo.
- **Sistema**: datos reales del ordenador donde corre el servidor.

## Privacidad

- La clave se queda en el servidor; nunca llega al navegador.
- Tareas, memoria y ajustes se guardan en el navegador (`localStorage`). Con la IA activa, viajan a la API con cada mensaje.
- El navegador puede enviar el audio del micrófono a su propio servicio para transcribirlo.
- El modelo por defecto exige retención de datos de 30 días en la API.
- La conversación se pierde al recargar; la memoria no.

## Abrirlo desde otros dispositivos

Define `HOST=0.0.0.0` y un `JARVIS_TOKEN` en `.env`, y escribe ese código en Ajustes. El micrófono requiere HTTPS fuera de `localhost`, así que pon delante un proxy con certificado.

## Añadir una acción

Descríbela en `prompt.js` (lo que ve la IA) e impleméntala con el mismo nombre en `public/tools.js`.

El clima viene de [Open-Meteo](https://open-meteo.com). La tipografía Chakra Petch se distribuye con licencia OFL.
