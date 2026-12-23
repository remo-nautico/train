# Jarvis

Asistente personal con interfaz futurista: habla, escucha y actúa. Entiende el lenguaje natural con Claude y tiene un modo local con órdenes básicas para cuando no hay clave.

Hay dos versiones con la misma interfaz:

| | App de escritorio | Web |
|---|---|---|
| Conversar con la IA, temporizadores, tareas, clima | Sí | Sí |
| Reconocimiento de voz | Propio, sin internet | El del navegador |
| Abrir programas y archivos, volumen, música, energía | Sí | No |
| Ver la pantalla y el portapapeles, si lo permites | Sí | No |
| Atajo global y segundo plano | Sí | No |

## App de escritorio

GitHub Actions («App de escritorio») genera los instaladores de Windows, macOS (Apple Silicon) y Linux. Los de `main` se publican en Releases; los de otras ramas quedan como artefactos de la ejecución.

No están firmados con un certificado de pago, así que el sistema avisa la primera vez:

- **Windows**: «Más información» y «Ejecutar de todas formas».
- **macOS**: intenta abrirla y luego pulsa «Abrir igualmente» en Ajustes del Sistema, Privacidad y seguridad.
- **Linux**: da permiso de ejecución al AppImage.

La clave de API se escribe en Ajustes y se guarda cifrada por el sistema.

Para desarrollarla:

```bash
npm install
npm run models   # descarga los modelos de voz (unos 490 MB)
npm run app
npm run dist     # instalador para tu sistema, en dist/
```

## Versión web

Necesitas Node 22.9 o posterior.

```bash
cd jarvis
npm install --omit=dev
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

- En la web, la clave se queda en el servidor; nunca llega al navegador.
- Tareas, memoria y ajustes se guardan en el navegador (`localStorage`). Con la IA activa, viajan a la API con cada mensaje.
- En la app, la voz se transcribe en tu ordenador. En la web, el navegador puede enviar el audio del micrófono a su propio servicio para transcribirlo.
- El modelo por defecto exige retención de datos de 30 días en la API.
- La conversación se pierde al recargar; la memoria no.

## Abrirlo desde otros dispositivos

Define `HOST=0.0.0.0` y un `JARVIS_TOKEN` en `.env`, y escribe ese código en Ajustes. El micrófono requiere HTTPS fuera de `localhost`, así que pon delante un proxy con certificado.

## Añadir una acción

Descríbela en `prompt.js` (lo que ve la IA) e impleméntala con el mismo nombre en `public/tools.js`. Si controla el ordenador, en `desktop/actions.js` y en la lista de `desktop/preload.cjs`.

El clima viene de [Open-Meteo](https://open-meteo.com). La tipografía Chakra Petch se distribuye con licencia OFL.

Voz: [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) de NVIDIA (CC BY 4.0), con [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) y Silero VAD.
