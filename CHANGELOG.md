# Historial de versiones

Cada versión publicada corresponde a un commit de `main`. Para volver a una versión, consulta antes «Volver a una versión anterior del código» en el README.

## 0.5.0 · 5/12/2026
- **Exportar para análisis** (Ajustes): un archivo .zip pensado para analizar el entrenamiento con ChatGPT u otra herramienta. Es independiente de la copia de seguridad, que sigue siendo la única forma de restaurar datos.
  - Historial completo o un intervalo de fechas. La biblioteca de ejercicios y todas las versiones de las rutinas van siempre completas.
  - 13 tablas CSV relacionadas por identificadores estables: sesiones, bloques, previsto, objetivos por serie, series, cambios, ejercicios añadidos, actividades, molestias, ejercicios, plantillas, bloques e ítems de plantillas.
  - `LEEME.md` explica cada tabla y columna, las unidades, los valores posibles, las relaciones y cómo interpretar las cargas (total, por mano, añadida o asistida) y los unilaterales. `manifiesto.json` recoge la versión del formato y de la app, la fecha, el intervalo, la privacidad y las filas de cada tabla.
  - UTF-8 sin BOM, coma como separador, punto decimal y fechas ISO 8601, sin depender del idioma del teléfono. Celda vacía = desconocido; 0 = cero real. Los datos aproximados y los calculados van marcados o en columnas propias.
  - Casilla «Incluir molestias y notas» (marcada por defecto). Si se desmarca, el archivo no lleva molestias, motivos de dolor ni ningún texto libre: tampoco las descripciones y notas de las rutinas (en todas sus versiones), sus bloques y ejercicios, ni las notas de la biblioteca. Se conservan los nombres, la estructura y los datos numéricos. El manifiesto y `LEEME.md` indican el alcance y las limitaciones de la exclusión. Los datos de la app no cambian.
  - Las sesiones descartadas se incluyen identificadas; las sesiones en curso y los registros eliminados no se exportan.
  - No calcula indicadores ni interpreta los datos.
- Cada serie tiene ahora un identificador estable (común a sus dos lados), que no cambia aunque se corrija, y las correcciones quedan enlazadas a él.

## 0.4.1 · 5/12/2026 · commit `b7e246d`
- **Registro de cambios con cuatro tipos claramente diferenciados**:
  - **Ajuste**: cambio deliberado de lo previsto durante el entrenamiento («Ajustar», «+ Añadir serie», añadir ejercicios).
  - **Omisión** y **Sustitución**, como hasta ahora.
  - **Corrección**: cualquier cambio después de pulsar «Terminar». Modificar o desconfirmar una serie durante la sesión es registro normal y no deja marca.
- Cada cambio guarda tipo, elemento afectado, valor anterior y nuevo, fecha y hora, y un motivo y una nota opcionales. Nunca se pide un motivo obligatorio: omitir y sustituir también dejan de exigirlo.
- Motivos de ajuste: los de omitir más «Carga demasiado ligera» y «Carga demasiado elevada». Motivos de corrección: error al registrar, dato olvidado, dato de otra fuente y otro.
- En el historial, cada cambio aparece junto a su ejercicio o serie («antes → ahora») y, además, en un registro cronológico plegado al final. Las dos vistas leen los mismos datos.
- La marca «Corregida» solo aparece al modificar una sesión ya terminada.
- **Datos olvidados**: después de terminar se pueden añadir series («Añadida después») y ejercicios que no se registraron, en el bloque que indiques o en «Añadidos después». No se inventa la hora, el descanso ni el motivo. Los valores propuestos para una serie olvidada se marcan como «sugerido» hasta que los cambias, y puedes dejar cualquier dato como desconocido o vaciarlos todos.
- **Añadir ejercicios durante la sesión**, de la biblioteca o nuevos, sin tocar la rutina. Bloque, series, objetivo, descanso, motivo y nota son opcionales:
  - sin número de series (modo libre) se muestran las hechas, sin objetivo;
  - con descanso, el cronómetro automático funciona aunque no se fijen series;
  - lo fijado queda como ajuste de la sesión y se puede cambiar con «Ajustar»;
  - un ejercicio añadido por error y sin series se puede quitar.
- Ritmo de running: se escribe con coma (5,30), se muestra como 5:30 al salir del campo y se exigen dos cifras de segundos («5,5» ya no se acepta por ambiguo).
- Los valores calculados (ritmo, distancia, velocidad) aparecen junto al campo del que salen.
- Los registros de cambios anteriores se conservan tal cual, sin motivo.

## 0.4.0 · 2/12/2026 · commit `cb1ddc1`
- Nueva pestaña **Historial**:
  - vista en lista agrupada por semanas (de lunes a domingo, con número de actividades y tiempo total) y vista de calendario mensual con marcas por día (gimnasio en verde azulado, otras actividades en azul); recuerda la última vista usada;
  - filtros por fechas, deporte, rutina y ejercicio (incluye los ejercicios usados como sustitutos);
  - marcas de sesión ajustada, con omisiones, con sustitución y corregida.
- Detalle de cada sesión de gimnasio con lo planificado, lo ajustado y lo realizado diferenciados, las sustituciones y omisiones con su motivo, las molestias anotadas y la lista de cambios.
- Correcciones posteriores: duración (exacta o aproximada), RPE de la sesión, notas y series (corregir o eliminar). Cada corrección queda registrada y la sesión aparece como «Corregida».
- Eliminar una sesión o una actividad registrada por error, con confirmación y copia interna previa.
- Registro de **otras actividades deportivas**:
  - 13 deportes incluidos y deportes personalizados que se guardan para reutilizarlos;
  - seis botones de deportes habituales, con orden inicial surf, running, ciclismo, surfskate, pádel y tenis, que se adaptan al uso sin reordenarse cada vez;
  - obligatorio solo el deporte, la fecha (hoy por defecto) y la duración (exacta o aproximada);
  - opcionales: hora, RPE, tipo (entrenamiento, competición, recreativa, desplazamiento), frecuencia cardíaca media, notas y datos propios de cada deporte (por ejemplo, olas y condiciones en surf, tipo de práctica en surfskate);
  - cálculos automáticos que no se guardan como dato: ritmo o distancia en running, velocidad media en ciclismo, ritmo por 100 m en natación; se marcan con ≈ si la duración es aproximada;
  - running: distancia, ritmo medio (formato min:ss, con aviso si está mal escrito) y desnivel positivo;
  - si en running se introducen duración, distancia y ritmo y no cuadran, aparece un aviso discreto; los datos se guardan tal cual, sin corregirlos;
  - un dato no indicado se guarda como desconocido, nunca como cero.
- El RPE al terminar la sesión usa la escala 0–10 con la descripción de cada nivel.
- Se elimina la opción experimental de sonar en silencio: en el iPhone no funcionaba.
- Las copias de seguridad incluyen las actividades y los deportes personalizados.

## 0.3.2 · 2/12/2026 · commit `c37059e`
- Navegar por toda la app con una sesión en curso, sin terminarla:
  - la barra de pestañas sigue visible;
  - en las demás pantallas aparece un aviso de «sesión en curso», con el descanso y un botón «Volver».
- El cronómetro de descanso sigue funcionando en cualquier pantalla, con un único reloj para toda la app.
- Los valores tocados y aún no confirmados se conservan al navegar y al cerrar la app.
- La pantalla se mantiene encendida (si la opción está activada) mientras haya una sesión en curso, en cualquier pantalla.
- Aviso visual del descanso: verde al cumplir el mínimo, ámbar al superar el máximo, con un destello breve al cruzar cada umbral. Funciona aunque el iPhone esté en silencio. Si la señal llega con la app en segundo plano, solo se muestra el aviso visual al volver.
- Opción experimental, desactivada por defecto: sonar aunque el iPhone esté en silencio (Audio Session API de Safari). Puede pausar la música de otras apps.

## 0.3.1 · 1/12/2026 · commit `c4636f2`
- Corrige los botones + y − del descanso en «Ajustar», que no respondían.

## 0.3.0 · 1/12/2026 · commit `6e3ec97`
- Cronómetro de descanso automático al confirmar cada serie con descanso previsto:
  - botones −30 s, +30 s, pausa, reiniciar y terminar;
  - en rangos (p. ej. 2:00–3:00), señal al mínimo y al máximo, y después sigue contando el tiempo extra;
  - el descanso real (tiempo de reloj) se guarda en la serie: exacto si se pulsa «Terminar descanso», aproximado si termina al confirmar la siguiente serie;
  - no arranca en EMOM, circuitos, intervalos ni en ejercicios sin descanso previsto;
  - se puede desactivar desde la sesión o desde Ajustes.
- Opción «Mantener la pantalla encendida durante la sesión», desactivada por defecto.
- Ajustar durante la sesión (solo afecta a esa sesión, nunca a la rutina):
  - número de series, valores previstos y descanso;
  - aplicar a todas las series pendientes o a una concreta;
  - recuperar lo previsto.
- Omitir un ejercicio o sus series restantes con un motivo rápido (molestia o dolor, falta de tiempo, material ocupado o no disponible, fatiga excesiva, dificultad técnica u otro) y nota opcional. Se puede recuperar. Con «molestia», se ofrece apuntarla en el registro de molestias.
- Sustituir un ejercicio por otro de la biblioteca o por uno nuevo creado a mano (que queda en la biblioteca):
  - conserva las series hechas y la referencia al original y al motivo;
  - el rendimiento se registra con el id del sustituto;
  - no hereda la carga;
  - se puede deshacer;
  - la próxima vez se ofrece «Usar de nuevo», con revisión antes de confirmar.
- Tres capas separadas en cada sesión: lo planificado, lo ajustado (con registro de cambios) y lo realizado.
- Al reabrir la app a mitad de sesión, se continúa desde el último ejercicio registrado.

## 0.2.1 · 1/12/2026 · commit `15d0e51`
- Relleno de series: lo previsto manda en repeticiones, tiempo y distancia; se conserva lo de la última vez solo si está dentro de lo previsto. La carga sale siempre de la última vez (la app no prescribe cargas).

## 0.2.0 · 1/12/2026 · commit `d57f157`
- Rutinas importables desde un archivo JSON (formato `preparacion-atletica.templates` v1), con validación, vista previa y versiones. Importar nunca borra rutinas anteriores ni historial.
- Pestaña Entrenar: empezar cualquier rutina, con el plan activo o en pausa.
- Registro de series:
  - botones + y − con incrementos según el material, o escribir el valor tocando el número;
  - confirmación de una pulsación, con la siguiente serie preparada automáticamente;
  - corregir o desconfirmar series ya registradas;
  - lados iguales o distintos en ejercicios unilaterales;
  - RIR y nota plegados y opcionales;
  - referencia de la última vez, distinta de lo previsto;
  - series extra.
- Tipos de medida: carga, repeticiones, tiempo, distancia, cardio (W, rpm, ppm, kcal, RPE) y «marcar como hecho». Bloques: series, EMOM, intervalos y circuito (sin temporizadores todavía).
- Referencias de la última vez siempre en el mismo contexto: primero el mismo hueco de la misma rutina, después un hueco equivalente (mismo tipo de bloque y mismos datos). Si no hay ninguno, no se muestra referencia.
- EMOM, circuitos e intervalos se recorren por rondas: estaciones 1, 2, 3… de cada ronda, en orden.
- La sesión avanza desde donde estás, sin volver a lo que te hayas saltado.
- Sesión en curso: se reanuda tras cerrar la app. Al terminar: RPE, notas y molestias, todos opcionales. Descartar una sesión no la borra.

## 0.1.0 · 1/12/2026 · commit `5ee4517`
- Esqueleto PWA instalable y offline, almacenamiento local, copias de seguridad (exportar, importar, copias internas), borrado con confirmación, plan en pausa, protección de migraciones.
