# REMO · App para clubes de remo

Web app (celular y compu) con dos caras:

- **Entrenador** (escritorio): panel general de la semana, calendario de todos los equipos, plantillas de entrenos, programar (con repetición semanal y "copiar semana"), pasar lista, anotaciones de cada entreno, hangar (barcos, remos, incidencias), eventos y convocatorias con justificantes en PDF, tripulaciones con alineación por asiento, gráficas comparando deportistas, tests (2000 m, 6000 m…), asistencia por día/semana/mes con exportación a Excel, ficha de cada deportista, solicitudes de alta y ajustes del club.
- **Deportista** (móvil): su semana con "¿Venís hoy?", anotar el entreno serie por serie **o sacándole una foto a la pantalla del ergómetro / cuenta remadas (Gemini lee los datos)**, energía y esfuerzo percibido, mis datos con evolución, calendario de competiciones, barcos del club e incidencias, calculadora de parcial y vatios.

Además:

- **Seguimiento** (entrenador): quién no anotó en los últimos días (con *Recordar*, al deportista le aparece un aviso), tendencias del parcial por zona con aviso si alguien se estanca o empeora, y carga semanal de metros por zona.
- **Botes en el agua** (entrenador): completar qué bote del hangar y qué asiento tuvo cada uno, y comparar tripulaciones (filtrando por zona y viento).
- **Objetivos** (deportista): metas con barra de progreso (2000 m, parcial en Z2, metros del mes, entrenos por semana) y aviso del entreno del día con el bote y el asiento.

No necesita compilar nada: son archivos estáticos (HTML + CSS + JS).

## Probarla

Abrí `index.html` desde un servidor (GitHub Pages, o en la compu `python3 -m http.server` y entrá a `http://localhost:8000`).
Antes hay que preparar Supabase (ver abajo).

## Publicar en GitHub Pages

Settings → Pages → *Deploy from a branch* → rama y carpeta `/ (root)`.

Cada cambio que entra en `main` se publica solo, normalmente en un minuto. Se ve en la pestaña Actions (*pages build and deployment*), y la versión publicada está en `version.json`. Si queda en cola, conviene esperar y no cancelarla.

## Cuentas reales (Supabase)

1. En Supabase → **SQL Editor**, pegá y ejecutá `supabase/schema.sql`. Crea las tablas `clubes`, `miembros` y `registros` con permisos por rol. No toca las tablas de la versión anterior.
2. `js/config.js` ya apunta a tu proyecto. Si querés que la gente entre con un nombre de usuario (sin email), en Supabase → Authentication → Providers → Email desactivá **Confirm email**.
3. Por ahora hay **un solo club** (código `REMO01`, en `js/config.js`). El club y su primer entrenador se crean desde el SQL Editor; desde la app no se pueden crear clubes.
4. Toda cuenta nueva se suma sola a ese club. Los **deportistas entran directo**, sin aprobación (quedan sin equipo hasta que el entrenador se lo asigne). Los **entrenadores** quedan pendientes en *Solicitudes* hasta que otro entrenador los apruebe. Para activar esto en una base que ya existía, corré `supabase/sin_aprobacion.sql` en el SQL Editor.

Permisos: el entrenador puede editar todo su club; el deportista solo puede escribir sus resultados, su asistencia, su ficha y reportar incidencias.

## Administrador

El usuario `admin` (`ADMIN` en `js/config.js`) maneja los roles, los permisos de cada entrenador y las suspensiones, y ve el historial de cambios, la papelera, los avisos, las cuotas, el resumen del mes, todo lo que hace la IA y la copia de seguridad en **Administración**.

- El historial, la última conexión, los permisos y las cuotas necesitan el SQL de administración en Supabase. Sin él, el resto de la app funciona igual.
- Para **crear cuentas y cambiar contraseñas** hace falta la función `cuentas`: Supabase → **Edge Functions** → **Deploy a new function** → **Via Editor**, nombre `cuentas`, pegá `supabase/functions/cuentas/index.ts` y tocá **Deploy**. En los ajustes de la función, desactivá **Verify JWT** (la función ya comprueba que sea el administrador). No necesita ningún secreto.
- Las reglas de permisos están en `Logic.puede` y en la base (`puede_escribir` y `puede_borrar`): si cambian en un lado, cambian en el otro.

## Foto + IA (Gemini)

La clave de Gemini **no** está en la app ni en la base: la guarda Supabase como secreto y la usa la función `gemini` (`supabase/functions/gemini/index.ts`). Ningún usuario la puede ver.

1. Creá una clave gratis en <https://aistudio.google.com/apikey>. Si le pusiste restricción de "sitios web", sacásela: ahora la llama el servidor de Supabase, no el navegador.
2. En Supabase → **Edge Functions** → **Secrets**, agregá `GEMINI_API_KEY` con la clave.
3. En Supabase → **Edge Functions** → **Deploy a new function** → **Via Editor**: nombre `gemini`, pegá el contenido de `supabase/functions/gemini/index.ts` y tocá **Deploy**. En los ajustes de la función, desactivá **Verify JWT** (la función ya comprueba la sesión y que el usuario sea miembro aprobado del club).
4. En la app, como entrenador: **Club → Inteligencia artificial → Comprobar**. Tiene que decir *Lista*.
5. El deportista toca **Ergo → Cámara/Galería**, saca foto a la pantalla del PM5 (resumen o intervalos, puede subir varias) o del SpeedCoach/CoxBox. La app muestra las series leídas para revisar, pregunta energía/esfuerzo y lo envía.

**Lectura automática (sin ningún celular abierto):** la misma función `gemini` lee la fila sola si Supabase la llama cada minuto.

1. Si ya tenías la función, reemplazá su código por el de `supabase/functions/gemini/index.ts` y tocá **Deploy** (con **Verify JWT** desactivado).
2. En Supabase → **Integrations** → **Cron** → **Create job**: nombre `leer-fotos`, horario `* * * * *`, tipo **Supabase Edge Function**, función `gemini`, método `POST`, cuerpo `{"fila": true}`. Si te pide activar `pg_cron` o `pg_net`, aceptá.
3. A los pocos minutos, en **Club → Inteligencia artificial** tiene que decir *Lectura automática: activada*.

**Si la lectura falla:** la foto espera 1 hora y se prueba de nuevo sola. Por falta de cuota, demanda o conexión se reintenta cada hora sin límite. Si la IA no entiende la foto 2 veces, deja de intentar y queda en **Fotos para revisar** hasta que la vea el entrenador, sin vencimiento.

**Sin límite de tiempo:** la app espera a la IA lo que tarde. Supabase corta cada llamada a los 150 segundos: si un modelo no llegó a contestar, la lectura automática sigue sola en la vuelta siguiente (1 minuto) con el próximo modelo.

**Ver lo que hace la IA:** en **Administración → IA** el usuario `admin` ve en vivo la fila, el uso del día y cada lectura paso a paso (fotos, modelo, cuánto tardó, errores y lo que contestó). Se guarda 7 días, como filas `fot_log_…` de `registros`; no hace falta correr SQL, pero sí volver a instalar la función `gemini` para que aparezcan las lecturas automáticas.

**Solución temporal sin Supabase:** si la función `gemini` todavía no está instalada, la app ofrece pegar una clave de Gemini que queda guardada **solo en ese dispositivo** (no se sube a la base). El deportista la carga la primera vez que saca una foto (y la puede cambiar o borrar en Perfil); el entrenador, en Club → Inteligencia artificial → *Usar clave temporal*. Cuando la función esté instalada, la app vuelve a usarla sola.

**Fila de la IA (de a 3):** la foto del deportista no se manda sola: espera en la fila hasta juntar 3 imágenes y van juntas a Gemini en un solo pedido (rinde más el límite gratis). Si en 15 minutos no se juntaron 3, se manda igual con las que haya. Antes de mandarla se marca en Supabase que ya se está leyendo, así dos celulares nunca mandan la misma foto (si el que la leía se cierra, se libera a los 5 minutos). Si la lectura automática no está activada, la fila la procesa cualquier celular con la app abierta (el del entrenador, todas; el de un deportista, solo las suyas). En **Fotos para revisar** el entrenador ve en vivo en qué paso está cada foto, cuánto lleva la lectura y cuánto falta para que salga el próximo pedido. Cuando la IA la lee, el deportista la revisa y la envía desde Anotar (o el entrenador desde Fotos para revisar).

**Si la IA no puede:** la foto queda guardada para el entrenador. En **Fotos para revisar**, el botón **Pasar todas a una IA** arma un solo PDF con todas las fotos pendientes (cada página con un código F1, F2…) y unas instrucciones para pegar en Gemini, ChatGPT o Claude. Se pega la respuesta (un JSON con los datos de cada código) y el entrenador revisa y guarda cada trabajo, uno tras otro.

**Si la foto no se puede leer:** cuando la IA falla, la foto se guarda en Supabase (si no hay señal, se sube sola cuando vuelve). El deportista la puede reintentar desde *Anotar*, y el entrenador la ve en **Fotos para revisar**: la lee con IA o carga los datos a mano, y la foto sale de la lista. Se guarda como un resultado del propio deportista con id `fot_…`, así que funciona con los permisos actuales sin cambiar la base.

**Cuánto queda de la IA:** en **Club → Inteligencia artificial** y en **Fotos para revisar** hay un contador con los pedidos que quedan hoy (cada uno lleva hasta 3 fotos), cuántos se usaron por modelo y cuánto falta para que se renueve (medianoche de California). Suma lo que usan todos los celulares del club; no ve lo que se use con la misma clave fuera de la app. Google no informa el límite: hasta conocerlo se muestra como *estimado* (`GEMINI_TOPE_ESTIMADO` en `js/config.js`), y cuando un modelo llega al tope la app guarda el número real. Solo cuenta desde esta versión de la app. El dato oficial está en <https://aistudio.google.com/usage>.

Los modelos que se prueban (y en qué orden) están en `js/config.js`.

## Gráficos y datos de cada entrenamiento

Al abrir un trabajo anotado, **Ver gráficos y más datos** muestra un gráfico por cada dato (ritmo, vatios, paladas, pulso, metros por palada), la comparación con otra vez que se hizo el mismo trabajo y datos calculados (vatios por kilo, intensidad, qué tan parejas fueron las series, carga…). Si se remó conectado al ergómetro, también está palada por palada. En un entreno del equipo, el entrenador tiene **Gráficos y datos** con todos juntos y una tabla para descargar. Está en `js/graficos.js` y no necesita cambios en Supabase.

## Fotos para entrenar una IA propia

Cuando se anota un trabajo que tenía foto, la foto y el resultado ya revisado se guardan en un depósito privado de Supabase Storage (sin el nombre del deportista). **Hay que activarlo una vez:** hay que crear el depósito `entrenamiento-ia` y sus permisos desde el SQL Editor (el SQL no está en este repositorio). Hasta entonces, cada celular guarda los suyos (hasta 200) y los sube cuando el depósito exista.

En **Club → Fotos para entrenar tu propia IA** el entrenador baja un ZIP con las imágenes y `datos.jsonl` (un ejemplo por línea: fotos, resultado correcto y lo que había leído la IA). Si después se corrige un resultado en la app, el ZIP trae el corregido. Las fotos borradas sin anotar no se guardan.

## Sin señal y caché en el celular

La app guarda los datos del club en el celular (IndexedDB). Al abrir muestra lo guardado al instante y baja de Supabase solo lo que cambió. Sin señal se puede seguir usando: lo que se anota queda en una cola ("Sin conexión · N cambios por subir") y se sube solo cuando vuelve la conexión. Al cerrar sesión se borra la copia del celular.

El entrenador puede bajar una **copia de seguridad** completa en *Club → Copia de seguridad*.

## Seguridad

- Corré `supabase/actualizar.sql` en el SQL Editor: borra la clave vieja de Gemini de la base, bloquea crear clubes desde la app, cierra las tablas viejas que quedaron sin seguridad por filas y hace que la hora de cada cambio la ponga el servidor. Al final muestra cómo quedó cada cosa.
- La librería de Supabase está copiada en `js/vendor/` (versión fija, licencia MIT), así no depende de un CDN.
- `index.html` tiene una política de seguridad (CSP): solo corre el código de la app, aunque alguien escriba código en un comentario o un nombre.

## Estructura

```
index.html            entrada
css/app.css           estilos de base y colores de los dos temas
css/mar.css           diseño de la app (vidrio, tarjetas, mar de fondo); se carga después de app.css
img/                  fondos claro y oscuro, para celular y compu
fuentes/              tipografía Archivo (guardada acá, no se pide a Google)
js/config.js          Supabase + modelos de Gemini
js/vendor/            librería de Supabase (copia fija)
js/util.js            fechas, tiempos de remo, modales, íconos
js/logic.js           cálculos (parcial, vatios, asistencia, mejores marcas)
js/store.js           datos y sesión (Supabase)
js/gemini.js          lectura de fotos con IA
js/uso-ia.js          contador de pedidos a Gemini
js/ejemplos.js        fotos + resultados para entrenar una IA propia
js/charts.js          gráficos SVG
js/prono.js           pronóstico (récord del mundo ÷ tiempo propio)
js/registro.js        editor de resultados
js/coach.js, coach2.js, coach3.js  panel del entrenador
js/metas.js           avisos, notificaciones y objetivos del deportista
js/athlete.js         app del deportista
supabase/schema.sql   base de datos
supabase/actualizar.sql  ajustes de seguridad y sincronización (correr al actualizar)
sw.js                 la app abre sin señal
supabase/functions/gemini/  función que llama a Gemini con la clave secreta
```
