# Preparación atlética

App web instalable (PWA) para registrar entrenamientos. Funciona sin conexión. Los datos se guardan **solo en el dispositivo** (IndexedDB); el código público no contiene datos personales.

Versión actual: **0.5.0** (paso 5a: exportación para análisis).

Las rutinas no forman parte del código: se importan desde un archivo `.json` con el formato descrito en [`docs/FORMATO-PLANTILLAS.md`](docs/FORMATO-PLANTILLAS.md). Ejemplo genérico: [`docs/ejemplo-plantillas.json`](docs/ejemplo-plantillas.json).

## Estructura

```
index.html              Página única
manifest.webmanifest    Datos de instalación
sw.js                   Service worker (offline, actualizaciones)
css/app.css             Estilos
js/config.js            Nombres propios y versiones
js/schema.js            Almacenes y migraciones del formato de datos
js/db.js                Acceso a IndexedDB (transacciones atómicas)
js/backup.js            Exportar, validar importación, copias internas
js/ui.js                Utilidades de interfaz
js/templates.js         Formato de rutinas: validación, vista previa, versiones
js/session.js           Sesiones y series
js/train.js             Pantallas Entrenar y sesión
js/runtime.js           Reloj global: descanso, señales, aviso de sesión en curso, pantalla encendida
js/sports.js            Catálogo de deportes, métricas, cálculos derivados y actividades
js/widgets.js           Selector de RPE y campo de duración
js/history.js           Historial: lista, calendario, filtros, detalle, correcciones y actividades
js/analysis.js          Exportación para análisis: tablas CSV relacionadas y manifiesto
js/analysis-doc.js      Documentación (LEEME.md) incluida en cada exportación
js/analysis-ui.js       Sección «Exportar para análisis» de Ajustes
js/zip.js               Generador de ZIP sin compresión, sin dependencias
docs/                   Formato de rutinas y ejemplo
js/app.js               Pantallas y navegación
icons/                  Iconos
tests/test_app.py       Pruebas automáticas (no se publican en la app)
```

Sin dependencias externas, sin paso de compilación, sin analítica.

## Aislamiento respecto a otras apps del mismo dominio

En GitHub Pages todas las apps de `usuario.github.io` comparten origen. Por eso:
- Base de datos: `pfa-preparacion-atletica`.
- Cachés: prefijo `pfa-`; el service worker solo borra cachés `pfa-` antiguas.
- Ámbito del service worker: solo la carpeta de la app.
- «Borrar todos los datos» solo vacía la base de datos de esta app.
- Si otra app borra las cachés de esta, los datos no se ven afectados y la app se repara en la siguiente apertura con conexión.

## Probar en el ordenador

```bash
python3 -m http.server 8000
# abrir http://localhost:8000/
```

Pruebas automáticas (requiere `pip install playwright` y `playwright install chromium`):

```bash
python3 tests/test_app.py        # paso 1: persistencia, offline, copias, convivencia
python3 tests/test_sessions.py   # paso 2: rutinas y sesiones
python3 tests/test_adjust.py     # paso 3: descanso, ajustar, omitir, sustituir
python3 tests/test_history.py    # paso 4: historial y actividades
python3 tests/test_changes.py    # 0.4.1: registro de cambios y ejercicios añadidos
python3 tests/test_analysis.py   # 0.5.0: exportación para análisis
python3 tests/test_migration.py  # migraciones y vuelta atrás
```

## Publicar en GitHub Pages

1. Crear un repositorio público nuevo (p. ej. `preparacion-atletica`) y subir **el contenido de esta carpeta** a la raíz.
2. Settings → Pages → Source: *Deploy from a branch* → Branch `main`, carpeta `/ (root)` → Save.
3. La app queda en `https://USUARIO.github.io/preparacion-atletica/`.

No cambies después el nombre del repositorio: la dirección de la app cambiaría y la app instalada empezaría vacía (habría que restaurar una copia).

## Instalar en iPhone

1. Abrir la dirección en **Safari** (con conexión).
2. Compartir → **Añadir a pantalla de inicio** → Añadir.
3. Abrir siempre desde el icono. Los datos de la app instalada están separados de los de Safari.

## Publicar una actualización

1. Cambiar la versión en `sw.js` (`VERSION`) y en `js/config.js` (`APP_VERSION`); deben coincidir.
2. Si cambia la estructura de datos: subir `SCHEMA_VERSION` y añadir la migración en `js/schema.js`. Nunca borrar campos sin migrarlos.
3. Subir los archivos. En la app aparecerá «Hay una versión nueva» → Actualizar. Las actualizaciones nunca tocan los datos.

## Volver a una versión anterior del código

Cada versión publicada lleva una etiqueta git (`v0.1.0`, `v0.2.0`…). Antes de volver atrás hay que distinguir dos casos.

**La versión problemática no cambió el formato de datos** (mismo `SCHEMA_VERSION`): se puede volver directamente al código anterior (`git revert` y publicar).

**La versión problemática sí cambió el formato de datos**: nunca se publica código con un `SCHEMA_VERSION` menor. Se publica una versión correctiva nueva que conserva el formato y las migraciones, y deshace solo la parte que falla. Motivo: el iPhone ya tiene la base de datos en el formato nuevo, y un código antiguo no puede abrirla.

Protecciones incluidas en la app:
- Antes de migrar a un formato nuevo, se guarda automáticamente una copia interna con los datos tal como estaban.
- Si por error se publica un código más antiguo que los datos, la app muestra un aviso y no modifica nada. Al publicar la versión correcta, todo vuelve a funcionar.
- Una copia de un formato más nuevo se rechaza en una app más antigua, sin modificar nada.
- Las copias de formatos antiguos se convierten al importarlas en versiones nuevas.

Regla para diseñar migraciones: solo añadir (almacenes, campos opcionales, índices) y trasladar los datos cuando algo cambie de sitio. Nunca borrar información sin trasladarla.

Pruebas: `python3 tests/test_migration.py` simula un formato 2, la migración y la vuelta atrás.

## Copias de seguridad y recuperación

- **Ajustes → Crear copia**: genera un `.json` completo (con versión de formato y fecha). En iPhone, «Guardar en Archivos» → iCloud Drive u otra carpeta.
- **Importar copia**: muestra una vista previa antes de cambiar nada.
  - *Fusionar*: añade lo que falte; no duplica ni sobrescribe.
  - *Restaurar*: deja la app exactamente como la copia (para un móvil nuevo o tras borrar datos).
- Antes de importar, restaurar o borrar se guarda una **copia interna** automática (se conservan las 5 últimas). Están en el mismo teléfono: sirven para deshacer errores, no sustituyen a la copia en Archivos.
- Un archivo inválido o de una versión futura se rechaza sin modificar nada.

## Limitaciones conocidas

- iOS puede borrar datos de webs en situaciones de poco espacio; el almacenamiento persistente reduce el riesgo pero no lo elimina. Haz copias periódicas.
- Las pruebas automáticas usan Chromium. El comportamiento en Safari/iOS (instalación, offline, menú de compartir) se verifica en el teléfono real.
- El aviso sonoro del descanso no suena con el interruptor de silencio activado ni con la app en segundo plano; el aviso visual funciona siempre.
- Borrar los datos de sitios web de Safari en Ajustes de iOS o eliminar el icono de la app puede borrar los registros.
