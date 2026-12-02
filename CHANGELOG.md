# Historial de versiones

Cada versión publicada corresponde a un commit de `main`. Para volver a una versión, consulta antes «Volver a una versión anterior del código» en el README.

## 0.4.0 · 2/12/2026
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
