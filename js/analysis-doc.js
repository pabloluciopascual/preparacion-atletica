// Documento LEEME.md que acompaña a la exportación para análisis (formato v1).
// Si cambia el formato, actualizar este texto y ANALYSIS_FORMAT_VERSION.

export const README = `# Exportación para análisis · Preparación atlética

Formato \`preparacion-atletica.analisis\`, versión 1. Este archivo explica todas las tablas para poder
analizarlas sin el código de la app. Los datos de versión, fecha de exportación, intervalo y privacidad
están en \`manifiesto.json\`. **Esta exportación no sirve para restaurar datos** (para eso existe la copia
de seguridad JSON de la app).

La app registra; no prescribe cargas ni calcula indicadores. Ninguna tabla contiene valoraciones o
puntuaciones calculadas por la app, salvo las columnas \`*_calculado*\` de actividades, explicadas abajo.

## 1. Convenciones

- Texto UTF-8 sin BOM. CSV con separador coma, comillas dobles cuando hace falta y fin de línea CRLF.
- Números con punto decimal (\`62.5\`), sin separador de miles.
- Fechas \`AAAA-MM-DD\` (fecha local). Fechas y horas ISO 8601 con diferencia horaria local
  (\`2026-12-05T11:24:00+01:00\`). La zona horaria del teléfono está en \`manifiesto.json\`.
- Booleanos: \`true\` / \`false\`.
- **Celda vacía = desconocido o no aplica. \`0\` = cero real.** Para saber si un dato aplica a un ejercicio,
  consulta \`ejercicios.campos\` (p. ej. una plancha solo mide \`tiempo_s\`: su \`carga_kg\` vacía significa
  «no aplica»; en una sentadilla, \`carga_kg\` vacía significa «no registrado»).
- Unidades en el nombre de la columna: \`_kg\`, \`_s\` (segundos), \`_m\` (metros), \`_km\`, \`_cm\`, \`_min\`,
  \`_ppm\` (pulsaciones por minuto), \`_w\` (vatios), \`_rpm\`, \`_kcal\`, \`_kmh\`, \`_s_km\` (segundos por km).
- Rangos: columnas \`_min\` y \`_max\`. Un valor fijo tiene \`min = max\`.
- RPE: escala 0–10 (CR-10). RIR: repeticiones en reserva (\`5\` significa «5 o más»).

## 2. Identificadores y relaciones

| Identificador | Qué identifica | Estable |
|---|---|---|
| \`sesion_id\` | una sesión de gimnasio | sí |
| \`bloque_id\` | un bloque dentro de una sesión o de una versión de plantilla | dentro de su sesión / versión |
| \`hueco_id\` | el puesto de un ejercicio en la sesión: de la rutina (\`fuerza/2\`) o añadido (\`fuerza/+3fa2c1d0\`, \`added/+…\`, \`added-after/+…\`) | sí |
| \`tramo_id\` | el ejercicio realmente hecho en un hueco: igual a \`hueco_id\` para el ejercicio original; \`hueco_id>ejercicio_id\` para un sustituto | sí |
| \`serie_id\` | una serie (común a sus dos lados si es unilateral). No cambia aunque la serie se corrija | sí |
| \`registro_id\` | una fila de \`series.csv\` (un lado de una serie) | sí, salvo que una corrección cambie «lados iguales» ↔ «distintos» |
| \`ejercicio_id\` | un ejercicio de la biblioteca (\`ejercicios.csv\`) | sí |
| \`plantilla_id\` / \`plantilla_version_id\` | una rutina / una versión concreta de esa rutina (\`id@versión\`) | sí |
| \`actividad_id\`, \`molestia_id\`, \`cambio_id\` | una actividad, una molestia, un cambio | sí |

Relaciones:

\`\`\`
plantillas ─< plantilla_bloques ─< plantilla_items >─ ejercicios
sesiones (plantilla_version_id) ─< bloques
sesiones ─< previsto (hueco_id) ─< objetivos_series (hueco_id, tramo_id, serie_n)
sesiones ─< series (hueco_id, tramo_id, serie_id) >─ ejercicios
sesiones ─< cambios (hueco_id, tramo_id, serie_id)
sesiones ─< ejercicios_anadidos (hueco_id)
sesiones ─< molestias
actividades (independientes de las sesiones de gimnasio)
\`\`\`

## 3. Las tres capas de una sesión

1. **Planificado**: la copia de la rutina guardada al empezar la sesión (\`previsto.series_original\`,
   \`descanso_original_*\`, \`objetivos_series.original_*\`). No cambia nunca, aunque la rutina se edite después.
2. **Ajustado**: lo previsto tras los cambios hechos durante la sesión (\`previsto.series_final\`,
   \`descanso_final_*\`, \`objetivos_series.ajustado_*\`), más omisiones, sustituciones y ejercicios añadidos.
   Es el estado final; la secuencia de cambios está en \`cambios.csv\`.
3. **Realizado**: \`series.csv\`.

## 4. Tablas

### sesiones.csv — una fila por sesión de gimnasio terminada o descartada
- \`estado\`: \`completada\` o \`descartada\`. **Las descartadas se abandonaron: exclúyelas del análisis salvo
  que quieras estudiarlas.** Las sesiones en curso no se exportan.
- \`duracion_min\`, \`duracion_aproximada\`, \`duracion_origen\`: \`calculada\` (de inicio a fin) o \`corregida\`
  (escrita después por el usuario; puede ser aproximada).
- \`rpe_sesion\`: esfuerzo global 0–10; vacío = no indicado.
- \`plantilla_id\`, \`plantilla_version_id\`, \`plantilla_version\` (número), \`plantilla_nombre\` (nombre de la rutina
  al empezar la sesión).
- \`estado_plan_al_empezar\`: \`activo\` o \`pausado\`.
- \`corregida\`, \`corregida_en\`: si se modificó después de terminarla (ver \`cambios.csv\`, \`momento = despues\`).
- \`notas\`: texto libre.

### bloques.csv — bloques de cada sesión, en orden
- \`tipo\`: \`sets\` (series), \`emom\`, \`intervals\` (intervalos), \`circuit\` (circuito) o \`anadidos\`
  (sección sin bloque para ejercicios añadidos: \`added\` durante la sesión, \`added-after\` después).
- \`rondas\`; \`intervalo_s\` (EMOM: duración de cada intervalo; cada estación empieza al comienzo de un
  intervalo, p. ej. \`60\` = una estación cada minuto, y una ronda dura \`intervalo_s\` × número de estaciones);
  \`trabajo_s\` y \`recuperacion_s\` (intervalos); \`duracion_min\`; \`opcional\`; \`notas_rutina\` (texto de la rutina).

### previsto.csv — una fila por hueco (ejercicio) de cada sesión
- \`origen\`: \`rutina\`, \`anadido_durante\` (añadido en la sesión) o \`anadido_despues\` (registrado al
  terminar, porque se olvidó). Los añadidos no tienen columnas \`*_original\`.
- \`ejercicio_original_id\`, \`campos\` (lo que se mide, separado por \`|\`).
- \`series_original\`, \`descanso_original_min_s\` / \`_max_s\`.
- \`series_final\`: series previstas al final de la sesión. Vacío con \`modo_libre = true\`: ejercicio añadido sin
  número de series (se registraron las que se hicieron, sin objetivo).
- \`descanso_original_min_s\` / \`descanso_original_max_s\` y \`descanso_final_min_s\` / \`descanso_final_max_s\`.
- \`ajustado\`: si hubo ajustes en ese hueco.
- \`omitido\`, \`omision_motivo_codigo\`, \`omision_motivo\`, \`omision_nota\`. Omitir afecta al ejercicio o a sus series
  restantes: las hechas se conservan.
- \`sustituto_final_id\` (ejercicio que lo sustituyó al final de la sesión), \`sustitucion_motivo_codigo\`,
  \`sustitucion_motivo\`, \`sustitucion_nota\`. Si la sustitución se deshizo, está vacío (ver \`cambios.csv\`).
- \`notas_rutina\`: texto de la propia rutina.

### objetivos_series.csv — objetivo de cada serie, campo a campo (formato largo)
- Clave: \`sesion_id\`, \`hueco_id\`, \`tramo_id\`, \`serie_n\`, \`campo\`.
- \`original_min\` / \`original_max\`: objetivo de la rutina (vacío en sustitutos y añadidos).
  \`ajustado_min\` / \`ajustado_max\`: objetivo final tras los ajustes (incluye lo heredado de la rutina). \`modificado = true\` si ese objetivo se ajustó en la sesión.
- \`en_plan_original\` / \`en_plan_final\`: si esa serie estaba prevista en cada capa (vacío en modo libre).
  Una serie omitida tiene \`en_plan_final = false\`.
- Ejercicio sustituido: sus objetivos originales están en el tramo original (\`tramo_id = hueco_id\`), con
  \`en_plan_final = true\` solo en las series que llegaron a hacerse con él antes de sustituirlo. Las series del
  sustituto están en su propio tramo (\`hueco_id>ejercicio_id\`), sin objetivo original.
- La carga no se prescribe: un objetivo de carga solo existe si el usuario lo fijó.

### series.csv — una fila por serie realizada y lado
- \`serie_n\`: número de la serie dentro de su tramo. Puede haber huecos si se eliminó una serie.
- \`lado\`: \`unico\` (ejercicio bilateral), \`iguales\` (unilateral con los mismos valores en cada lado: **la fila
  vale para cada lado**), \`izquierdo\` / \`derecho\` (unilateral con valores distintos: una fila por lado, mismo
  \`serie_id\`).
- \`es_sustituto\`, \`es_anadido\`, \`anadida_despues\` (registrada después de terminar: sin hora real ni descanso).
- \`tipo_carga\` y \`carga_kg\`: ver la sección 5.
- Métricas: \`repeticiones\`, \`tiempo_s\`, \`distancia_m\`, \`altura_cm\`, \`potencia_w\`, \`cadencia_rpm\`, \`fc_ppm\`,
  \`calorias_kcal\`, \`rpe_serie\`, \`rir\`.
- \`descanso_real_s\`: tiempo de reloj desde que se confirmó esta serie. \`descanso_real_exacto = true\` si se pulsó
  «Terminar descanso»; \`false\` si se cerró al confirmar la serie siguiente (**incluye la ejecución de esa serie**).
  Vacío si el cronómetro no se usó.
- \`descanso_previsto_min_s\` / \`descanso_previsto_max_s\`: el descanso previsto en el momento de la serie. \`completada_en\`: hora de confirmación.
- \`nota\`: texto libre.

### cambios.csv — registro de cambios (una fila por campo modificado)
Un mismo cambio puede ocupar varias filas con el mismo \`cambio_id\` (p. ej. series y repeticiones a la vez).
- \`tipo\`:
  - \`ajuste\`: modificación deliberada de lo previsto durante el entrenamiento;
  - \`omision\`: ejercicio o series que se decidió no hacer;
  - \`sustitucion\`: cambio de un ejercicio por otro;
  - \`correccion\`: cambio de un dato después de terminar la sesión. Modificar o desconfirmar una serie
    **durante** la sesión forma parte del registro normal y no aparece aquí.
- \`accion\`: \`ajustar\`, \`recuperar_previsto\`, \`omitir\`, \`recuperar_omitido\`, \`sustituir\`,
  \`deshacer_sustitucion\`, \`anadir_ejercicio\`, \`quitar_ejercicio\`, \`corregir_serie\`, \`eliminar_serie\`,
  \`anadir_serie\`, \`corregir_duracion\`, \`corregir_rpe\`, \`corregir_notas\`.
- \`fecha_hora\`: cuándo se hizo el cambio.
- \`momento\`: \`durante_sesion\` o \`despues\`.
- \`ambito\` (ajustes de objetivos): \`series_pendientes\` o \`serie_N\`. \`lado\`: en correcciones de series.
- \`campo\`, \`unidad\`, \`antes\`, \`ahora\`. Valores posibles: número; rango \`mín..máx\`; \`libre\` (sin número de
  series); \`ninguno\` (sin descanso); un \`ejercicio_id\` o \`bloque_id\`; \`true\`/\`false\`; vacío = sin valor.
- \`antes_registrado = false\`: cambio de una versión antigua de la app que no guardaba el valor anterior.
- Las series eliminadas solo aparecen aquí (\`eliminar_serie\`, con sus valores en \`antes\`); no están en \`series.csv\`.
- \`motivo_codigo\` / \`motivo\` (opcionales; vacío = sin motivo):
  - \`pain\` Molestia o dolor · \`time\` Falta de tiempo · \`equipment\` Material ocupado o no disponible ·
    \`fatigue\` Fatiga excesiva · \`technique\` Dificultad técnica · \`other\` Otro motivo;
  - solo en ajustes: \`loadLight\` Carga demasiado ligera · \`loadHeavy\` Carga demasiado elevada;
  - en correcciones: \`entryError\` Error al registrar · \`forgotten\` Dato olvidado · \`otherSource\` Dato de otra
    fuente · \`other\` Otro.
- \`nota\`: texto libre.

### ejercicios_anadidos.csv — ejercicios que no estaban en la rutina
- \`momento\`: \`durante_sesion\` o \`despues\`. \`bloque_id\` vacío = sin bloque (la app nunca lo deduce).
  \`anadido_en\`: cuándo se añadió (no es la hora en que se hizo el ejercicio).
  Lo fijado al añadirlos (series, objetivo, descanso) es un ajuste: está en \`previsto\`, \`objetivos_series\` y \`cambios\`.

### actividades.csv — otros deportes (surf, running, ciclismo…)
- \`deporte_id\`, \`deporte_nombre\`, \`deporte_personalizado\` (creado por el usuario), \`hora\` (opcional),
  \`registrada_en\` (cuándo se registró).
- \`tipo\`: \`training\` entrenamiento · \`competition\` competición · \`recreational\` recreativa · \`commute\` desplazamiento.
- \`duracion_min\`, \`duracion_aproximada\`, \`rpe\` (0–10), \`fc_media_ppm\`.
- Métricas introducidas (vacías si no se indicaron o no aplican al deporte): \`lugar\` y \`condiciones_mar\` (texto
  libre), \`ola_cara_m\`, \`olas_n\`, \`valoracion_tecnica_1a5\`, \`practica\` (\`technique\`, \`pumping\` bombeo,
  \`turns\` giros, \`bowl\`, \`free\` libre), \`disciplina\`, \`distancia_km\`, \`ritmo_s_km\`, \`desnivel_positivo_m\`,
  \`distancia_m\` (natación), \`medio_agua\` (\`pool\` piscina, \`open\` aguas abiertas).
- **Columnas calculadas** (no introducidas por el usuario; la app no las guarda): \`ritmo_calculado_s_km\`,
  \`distancia_calculada_km\`, \`velocidad_calculada_kmh\`, \`ritmo_100m_calculado_s\`. Solo se calculan si falta el dato
  original. \`calculados_aproximados = true\` si la duración era aproximada.
- Si se introdujeron duración, distancia y ritmo y no cuadran, se conservan tal cual: el ritmo medio de un reloj
  puede excluir las pausas.
- \`corregida\`: si se editó después de registrarla.

### molestias.csv — molestias anotadas (texto libre, sin diagnóstico)
- \`contexto\`: \`al_omitir\` (al omitir un ejercicio por molestia) o \`al_terminar\` (al terminar la sesión).
- \`descripcion\`: texto escrito por el usuario. \`hueco_id\` y \`ejercicio_id\` solo si se anotó al omitir.

### ejercicios.csv — biblioteca completa
- \`nombre\`, \`nombre_en\` (nombre en inglés, si existe), \`material\` (barra, mancuernas, kettlebell…).
- \`campos\`: lo que se mide (separado por \`|\`); \`campos_opcionales\`: datos que se pueden añadir.
- \`unilateral\`, \`tipo_carga\`, \`origen\`: \`importado\` o \`creado_en_app\`.
- \`categoria\`: \`strength\` fuerza, \`power\` potencia, \`mobility\` movilidad, \`isometric\`, \`carry\` acarreo,
  \`cardio\`, \`coordination\`, \`warmup\` calentamiento, \`other\`.

### plantillas.csv, plantilla_bloques.csv, plantilla_items.csv — todas las versiones de las rutinas
- Cada versión es inmutable: \`plantilla_version_id = plantilla_id@versión\`. \`es_version_actual\`, \`descripcion\`,
  \`importada_en\` (cuándo se importó esa versión), \`notas_rutina\` (notas generales de la rutina).
- \`plantilla_items\`: \`series\`, \`descanso_min_s\` / \`descanso_max_s\` y objetivos de cada ejercicio en cada versión, en
  columnas \`obj_<columna>_min\` / \`obj_<columna>_max\` con los mismos nombres y unidades que \`series.csv\`:
  \`obj_carga_kg_min\`, \`obj_carga_kg_max\`, \`obj_repeticiones_min\`, \`obj_repeticiones_max\`, \`obj_tiempo_s_min\`,
  \`obj_tiempo_s_max\`, \`obj_distancia_m_min\`, \`obj_distancia_m_max\`, \`obj_altura_cm_min\`, \`obj_altura_cm_max\`,
  \`obj_potencia_w_min\`, \`obj_potencia_w_max\`, \`obj_cadencia_rpm_min\`, \`obj_cadencia_rpm_max\`, \`obj_fc_ppm_min\`,
  \`obj_fc_ppm_max\`, \`obj_calorias_kcal_min\`, \`obj_calorias_kcal_max\`, \`obj_rpe_serie_min\`, \`obj_rpe_serie_max\`,
  \`obj_rir_min\`, \`obj_rir_max\`. Vacío = sin objetivo para ese dato.

## 5. Cargas y unilaterales (importante para calcular volúmenes)

\`tipo_carga\` indica qué significa \`carga_kg\`:
- \`total\`: peso total movido tal como se indica (p. ej. barra con discos).
- \`perHand\`: peso **en cada mano** (dos mancuernas de 20 kg → \`20\`). El peso total movido es el doble.
- \`added\`: carga **añadida al peso corporal**: positiva = lastre, negativa = asistencia (\`-10\` = 10 kg de
  ayuda), \`0\` = solo el peso corporal. La app no registra el peso corporal.
- \`bodyweight\`: sin carga externa (\`carga_kg\` vacía).

Unilaterales: con \`lado = iguales\`, una fila representa **cada lado** (8 repeticiones = 8 por lado). Con
\`izquierdo\` y \`derecho\` hay una fila por lado. Las repeticiones de los ejercicios bilaterales (\`unico\`) son totales.

## 6. Datos desconocidos, aproximados y calculados

- Desconocido: celda vacía (nunca 0).
- Aproximado: \`duracion_aproximada\`, \`descanso_real_exacto = false\`, \`calculados_aproximados\`.
- Calculado: solo las columnas \`*_calculado*\` de \`actividades.csv\` y \`duracion_origen = calculada\` en sesiones.
- Añadido después: \`series.anadida_despues\` y \`previsto.origen = anadido_despues\` (datos registrados de memoria).

## 7. Privacidad

\`manifiesto.json → privacidad\` indica si se incluyeron las molestias y los textos libres. Si el usuario los
excluyó voluntariamente (\`molestias_y_notas_incluidas = false\`):
- \`molestias.csv\` está vacía y se han quitado los motivos «Molestia o dolor» (\`pain\`);
- están vacíos todos los textos libres: notas de sesiones, series, actividades y cambios (también \`antes\`/\`ahora\`
  de las correcciones de notas), notas de omisiones, sustituciones y añadidos, \`lugar\` y \`condiciones_mar\`;
- están vacíos los textos de las rutinas, en todas sus versiones: \`descripcion\` de las plantillas,
  \`notas_rutina\` de bloques y ejercicios, y las \`notas\` de la biblioteca de ejercicios;
- se conservan los nombres, la estructura, los datos numéricos, las fechas, los estados y los demás motivos.

**Su ausencia no significa que no hubiera molestias ni indicaciones.** Un motivo vacío puede significar «sin
motivo» o «excluido». El manifiesto detalla el alcance de la exclusión y sus limitaciones.

## 8. Índice de columnas

`;
