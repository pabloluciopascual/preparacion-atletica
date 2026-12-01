# Historial de versiones

Cada versión publicada corresponde a un commit de `main`. Para volver a una versión, consulta antes «Volver a una versión anterior del código» en el README.

## 0.2.1 · 1/12/2026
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
