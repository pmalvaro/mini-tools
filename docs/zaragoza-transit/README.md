# Zaragoza Transit

Zaragoza Transit permite buscar paradas por nombre tras elegir una línea o por número de poste directamente. Al abrir una parada, consulta las estimaciones de autobuses y tranvías con la API pública del Ayuntamiento de Zaragoza. Utiliza HTML, módulos ES, `fetch`, `localStorage` y un service worker. Se sirve como sitio estático en GitHub Pages, sin build, dependencias de producción ni backend.

## Estructura

```text
apps/zaragoza-transit/
  index.html, styles.css, app.mjs, ui.mjs, manifest.webmanifest, sw.js, icons/
  data/
    http.mjs, catalog.mjs, bus.mjs, tram.mjs
    model.mjs, freshness.mjs, storage.mjs, repository.mjs, refresh.mjs, search.mjs
docs/zaragoza-transit/README.md
tests/zaragoza-transit/*.test.mjs
```

| Módulo | Responsabilidad |
| --- | --- |
| `app.mjs` | Instancia y exporta el repositorio. Registra el service worker. |
| `ui.mjs` | Gestiona la selección de línea, la búsqueda y el detalle de paradas. |
| `http.mjs` | Construye peticiones JSON, comparte solicitudes concurrentes, cancela y clasifica fallos. |
| `bus.mjs`, `tram.mjs` | Conocen los endpoints y adaptan cada respuesta municipal al modelo común. |
| `catalog.mjs` | Pagina los catálogos según el tamaño recibido y `totalCount`. Detecta páginas sin progreso, cambios de total e identificadores ausentes o duplicados. |
| `model.mjs` | Normaliza identificadores y coordenadas. Interpreta fechas y minutos para construir estimaciones. |
| `freshness.mjs` | Evalúa la vigencia de datos estáticos y dinámicos y calcula minutos restantes. |
| `storage.mjs` | Lee, valida, escribe y elimina entradas versionadas en `localStorage`. |
| `repository.mjs` | Coordina adaptadores, persistencia y política de vigencia. Expone operaciones locales y de red. |
| `refresh.mjs` | Programa la actualización explícita de un conjunto de paradas. |
| `search.mjs` | Extrae las líneas y números de los postes de bus del catálogo municipal. Busca por nombre y línea o por número exacto. |
| `sw.js` | Precarga los recursos estáticos declarados y gestiona la caché del ámbito de la app. |

`app.mjs` depende del repositorio. El repositorio usa los adaptadores, la persistencia y la política de vigencia. Los adaptadores comparten el cliente HTTP, la paginación y el modelo. El controlador periódico recibe un repositorio y el service worker gestiona únicamente recursos estáticos.

## API municipal

Base `https://www.zaragoza.es/sede/servicio/urbanismo-infraestructuras/transporte-urbano/`. Todas las consultas piden JSON y coordenadas `srsname=wgs84`.

| Datos | Ruta relativa |
| --- | --- |
| Catálogo de bus | `poste-autobus.json?rows=500&start=0` y páginas siguientes |
| Detalle y llegadas de bus | `poste-autobus/{id}` |
| Detalle de línea de bus | `linea-autobus/{id}.json` |
| Catálogo de tranvía | `parada-tranvia.json?rows=500&start=0` y páginas siguientes cuando proceda |
| Detalle, llegadas y avisos de tranvía | `parada-tranvia/{id}.json` |

El listado de tranvía puede incluir estimaciones. El adaptador conserva solo los datos estáticos en el catálogo y consulta el detalle para actualizar una parada concreta. La capa de línea de bus conserva las paradas y la geometría reconocida que devuelva el detalle. [Documentación municipal](https://www.zaragoza.es/docs-api_sede/) · [Ficha de transporte urbano](https://zaragoza.es/web/espacio-de-datos/servicio/catalogo/335)

## Modelo común

| Tipo | Campos |
| --- | --- |
| Transporte | `bus` o `tram` |
| Parada | `transport`, `id`, `title`, `coordinates`, `gtfsId`. Título, coordenadas e ID GTFS pueden ser nulos. |
| Coordenadas | `{ longitude, latitude }` en grados WGS84 |
| Línea de bus | `transport`, `id`, `title`, `stops` y `paths` opcional. Los puntos de parada de una línea tienen título y coordenadas. |
| Estimación | `transport`, `stopId`, identificador de línea en `line`, texto de destino en `destination`, `estimatedAt`, `sourceUpdatedAt` y `obtainedAt`. |
| Aviso | `transport`, `stopId`, `text`, `sourceUpdatedAt` nullable y `obtainedAt`. |
| Estado de una parada | `stop`, `arrivals`, `notices`, `sourceUpdatedAt`, `obtainedAt` y `arrivalsAvailable`. |

Los campos temporales válidos se guardan en ISO 8601 en UTC. Cuando la fuente omite el offset, se interpreta la hora en `Europe/Madrid`. Una fecha ausente, inválida o ambigua en el cambio de hora deja las estimaciones afectadas sin calcular. Las cadenas de bus como `26 minutos.` y los enteros de tranvía se convierten en minutos para calcular el instante absoluto. Se omiten valores que no se puedan interpretar de forma inequívoca.

## Vigencia y actualización

Los minutos del proveedor se suman al instante de actualización de la fuente. Los minutos restantes se calculan al leer la estimación y se redondean hacia arriba. Por ejemplo, una estimación calculada a las 18:00 para las 18:06 conserva esa hora de llegada. A las 18:03 devuelve 3 minutos restantes y la marca `stale` porque la actualización de origen tiene 3 minutos.

| Datos | Política predeterminada |
| --- | --- |
| Estimaciones y avisos | Antes de que se cumpla 1 min desde la actualización de la fuente, `fresh`. Desde 1 min y hasta cumplir 10 min, `stale`. A partir de 10 min, `expired`. Sin fecha fiable, `unknown`. |
| Instante estimado superado | `passed`, con la vigencia de la fuente disponible en `freshness` y los minutos restantes en `null`. Este estado solo indica que pasó la hora estimada. |
| Catálogos y líneas | Reutilización local hasta 24 h desde la obtención. A partir de 24 h, la siguiente llamada de actualización intenta renovar la copia. Se elimina cuando alcanza 30 días. |

`createFreshnessPolicy()` permite configurar los umbrales. La interfaz hace una sola petición de llegadas al abrir una parada o pulsar **Actualizar**. La cuenta se recalcula localmente mientras la parada está visible y se muestra un aviso al cumplirse un minuto desde la actualización de la fuente. El controlador periódico `createRefreshController()` queda disponible para otros usos y la interfaz prescinde de él.

## Uso del repositorio y persistencia

- `getCatalog(transport)`, `getLine(id)` y `getStopSnapshot(transport, id)` leen datos locales.
- `refreshCatalog(transport, options)` y `refreshLine(id, options)` intentan actualizar datos estáticos si corresponde. `force: true` fuerza una consulta.
- `refreshStopSnapshot(transport, id, options)` consulta una parada concreta. Las operaciones de red aceptan una opción `signal`.
- `assessArrival(arrival)` devuelve `status`, `freshness` y `remainingMinutes`. El tiempo restante es nulo cuando la estimación ha caducado, ha pasado o carece de fecha válida.
- `getPreferences()` y `savePreferences({ refreshIntervalMs })` preparan la preferencia de frecuencia. `getFavorites()` y `saveFavorites([{ transport, id }])` almacenan referencias únicas a paradas. Las operaciones `remove*` borran entradas específicas de esta app.

Las lecturas y actualizaciones principales devuelven `{ value, origin, freshness, error, storageError }`. El campo `origin` indica `local`, `network` o `none`. Una actualización fallida conserva la última respuesta válida. El resultado puede incluir `latestPartial` con avisos o estimaciones válidas de una respuesta incompleta cuando se devuelve una copia local más completa. La última respuesta dinámica completa puede seguir consultándose después de caducar, marcada como `expired` y sin minutos restantes calculables. Las escrituras guardan entradas `{ version, value }` bajo el prefijo `zaragoza-transit:`. Ante errores de escritura, los cambios se conservan en memoria durante la sesión. Una entrada corrupta puede sustituirse con una escritura válida o eliminarse con su operación específica.

## HTTP, instalación y funcionamiento sin conexión

El cliente utiliza peticiones GET con `Accept: application/json` y `cache: 'no-store'`. Tiene un timeout configurable por intento de 8 s. Los catálogos y las líneas pueden hacer un reintento con espera progresiva ante problemas de red, timeout y estados transitorios como 408, 429 y 5xx. Cada consulta de llegadas realiza un solo intento, incluso cuando el servidor devuelve el HTTP 400 con timeout interno conocido. Una espera larga indicada por `Retry-After` se deja para una consulta posterior. Los errores se clasifican como `network`, `timeout`, `http`, `invalid-response`, `unavailable` o `cancelled`.

El service worker precarga el HTML, manifiesto, iconos y módulos de la app. Tras la primera visita en una conexión válida y la activación del worker, la página y sus módulos pueden cargar sin red. Los datos ya obtenidos se leen de `localStorage` con la vigencia descrita arriba. Las peticiones municipales quedan fuera de Cache Storage. Sube la versión de la caché de la app al cambiar un recurso precargado. Al activarse la nueva versión, el worker elimina las cachés antiguas de su mismo ámbito.

## Pruebas y ejecución local

Desde la raíz del repositorio:

```sh
python3 -m http.server 8000
```

Abre [la PWA local](http://localhost:8000/apps/zaragoza-transit/). Para comprobar la capa de datos manualmente desde la consola del navegador:

```js
const { repository } = await import('./app.mjs')
await repository.refreshStopSnapshot('tram', '101')
repository.getStopSnapshot('tram', '101')
```

Las pruebas automatizadas usan respuestas HTTP y almacenamiento simulados, con el runner incorporado en Node.js:

```sh
node --test tests/zaragoza-transit/*.test.mjs
```

Para verificar el prefijo de Pages, sirve una copia del catálogo y la app bajo el directorio `mini-tools/`. Abre la app con red, espera a que se active el service worker, pon el navegador en modo sin conexión y recarga. Las comprobaciones municipales son manuales y deben limitarse a las operaciones necesarias.

## Decisiones y limitaciones

| Problema | Decisión y alternativa considerada |
| --- | --- |
| Dos API con formas distintas | Adaptadores por transporte y un modelo común. Un parser genérico obligaría al repositorio a conocer las particularidades de cada respuesta. |
| Estimaciones almacenadas que envejecen | Instantes absolutos, con la hora de origen y de obtención separadas. Guardar solo minutos dejaría congelada la cuenta. Usar la hora de descarga como referencia desplazaría la estimación si la fuente llega con retraso. |
| Persistencia y arranque sin conexión | `localStorage` para datos normalizados y Cache Storage para los recursos estáticos. Una caché de respuestas HTTP aplicaría la vigencia a las peticiones y perdería precisión al evaluar cada estimación. |
| Carga contra la API | Refresco por parada, activación explícita y reintentos limitados. Consultar todos los tiempos periódicamente aumentaría la carga, con límites municipales de peticiones desconocidos. |

La respuesta satisfactoria de detalle de bus sigue pendiente de verificar con la API real. Las consultas realizadas devolvieron HTTP 400 con un timeout interno. Las pruebas de llegadas de bus utilizan el esquema y los ejemplos aportados en el proyecto. La confirmación de instalación y lanzamiento en Android y iPhone requiere dispositivos físicos.
