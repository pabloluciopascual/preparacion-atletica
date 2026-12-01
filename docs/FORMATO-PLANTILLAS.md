# Formato de rutinas (plantillas) · versión 1

Archivo `.json` que la app importa desde **Entrenar → Importar rutinas** o desde **Ajustes → Rutinas**. Antes de guardar nada, la app valida el archivo y muestra una vista previa.

Ejemplo completo: [`ejemplo-plantillas.json`](ejemplo-plantillas.json).

## Instrucciones para un asistente (copiar y pegar)

> Genera un archivo JSON con el formato `preparacion-atletica.templates`, versión 1, siguiendo exactamente esta especificación. Reglas:
> - Usa solo los campos y valores que se indican.
> - Los `id` van en minúsculas, con números y guiones.
> - Si te doy una lista de ejercicios existentes, **reutiliza sus `id`**, aunque cambies el nombre visible. No inventes un `id` nuevo para un ejercicio que ya existe.
> - Para crear una versión nueva de una plantilla, conserva su `id`.
> - Devuelve solo el JSON, sin comentarios.

## Estructura general

```json
{
  "format": "preparacion-atletica.templates",
  "formatVersion": 1,
  "description": "texto libre (opcional)",
  "exercises": [ ... ],
  "templates": [ ... ]
}
```

| Campo | Obligatorio | Descripción |
|---|---|---|
| `format` | sí | Siempre `"preparacion-atletica.templates"` |
| `formatVersion` | sí | `1` |
| `exercises` | no* | Ejercicios que se crean o actualizan |
| `templates` | no* | Plantillas (sesiones) |

\* Al menos uno de los dos. Una plantilla puede usar ejercicios que ya estén en la app, sin repetirlos en el archivo.

## Ejercicio

| Campo | Obligatorio | Valores | Descripción |
|---|---|---|---|
| `id` | sí | `trap-bar-deadlift` | Identificador fijo. Une todo el historial del ejercicio |
| `name` | sí | texto | Nombre visible (se puede cambiar sin perder historial) |
| `nameEn` | no | texto | Nombre en inglés |
| `fields` | sí | lista de campos (ver abajo) | Qué se registra en cada serie. `[]` = solo «marcar como hecho» |
| `optionalFields` | no | lista de campos | Datos extra, plegados y opcionales |
| `unilateral` | no | `true` / `false` | Si se registra por lado (iguales o distintos) |
| `loadType` | no | `total`, `perHand`, `added`, `bodyweight` | Qué significa el peso. Por defecto `total` |
| `equipment` | no | ver tabla | Material. Define los incrementos de + y − |
| `load` | no | `{ "step": 2.5 }` o `{ "options": [8, 12, 16] }` | Sustituye el incremento del material |
| `category` | no | `strength`, `power`, `mobility`, `isometric`, `carry`, `cardio`, `coordination`, `warmup`, `other` | Tipo de ejercicio |
| `notes` | no | texto | Nota técnica breve |

### Campos que se pueden registrar

| Campo | Unidad | Paso de + y − |
|---|---|---|
| `load` | kg | según el material |
| `reps` | repeticiones | 1 |
| `time` | segundos (se muestra en m:ss) | 5 s |
| `distance` | metros | 5 m |
| `height` | cm | 1 |
| `watts` | W | 5 |
| `rpm` | rpm | 1 |
| `hr` | pulsaciones por minuto | 1 |
| `calories` | kcal | 1 |
| `rpe` | 0–10 | 0,5 |

El RIR y la nota están siempre disponibles como datos opcionales en los ejercicios con `load` o `reps`. No hace falta declararlos.

### Tipos de carga (`loadType`)

| Valor | Significado |
|---|---|
| `total` | kg totales del implemento o la barra |
| `perHand` | kg en cada mano (p. ej. dos mancuernas de 20 → 20) |
| `added` | lastre (+) o asistencia (−) sobre el peso corporal; 0 = peso corporal |
| `bodyweight` | sin carga externa |

### Material (`equipment`) e incrementos por defecto

| Valor | Incremento |
|---|---|
| `barbell`, `trapbar`, `landmine`, `cable`, `machine`, `bodyweight` | 2,5 kg |
| `dumbbell` | 2 kg |
| `kettlebell` | pesas: 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 28, 32 |
| `medball` | balones: 1, 2, 3, 4, 5, 6, 8, 10 |
| `plate` | discos: 1,25, 2,5, 5, 10, 15, 20, 25 |
| `band`, `trx`, `box`, `airbike`, `bike`, `rower`, `none` | sin carga |
| `other` | 1 kg |

En la app siempre se puede escribir cualquier valor directamente pulsando sobre el número.

## Plantilla

| Campo | Obligatorio | Descripción |
|---|---|---|
| `id` | sí | Identificador fijo (`sesion-a`). Mismo `id` = versión nueva de la misma plantilla |
| `name` | sí | Nombre visible |
| `description` | no | Texto breve |
| `notes` | no | Notas generales |
| `blocks` | sí | Lista de bloques, en orden |

### Bloque

| Campo | Obligatorio | Descripción |
|---|---|---|
| `id` | no | Identificador dentro de la plantilla (`fuerza`). Conviene mantenerlo entre versiones |
| `name` | no | Nombre visible |
| `type` | no | `sets` (series, por defecto), `emom`, `intervals`, `circuit` |
| `rounds` | no | Rondas (EMOM, intervalos, circuito) |
| `intervalSec` | no | EMOM: duración de cada intervalo (60 = cada minuto) |
| `workSec`, `restSec` | no | Intervalos: trabajo y recuperación |
| `durationMin` | no | Duración aproximada |
| `optional` | no | `true` si el bloque es opcional |
| `notes` | no | Indicaciones |
| `items` | sí | Ejercicios del bloque |

En EMOM, intervalos y circuitos, cada ejercicio lleva `sets` igual al número de rondas: cada ronda se registra como una serie. Los temporizadores llegarán en una versión posterior; el formato ya los contempla.

### Ejercicio dentro de un bloque

| Campo | Obligatorio | Descripción |
|---|---|---|
| `exercise` | sí | `id` del ejercicio |
| `sets` | no | Número de series (por defecto 1) |
| `target` | no | Valores previstos por campo: número o rango `[mín, máx]`. Admite también `rir` |
| `restSec` | no | Descanso previsto: número o rango |
| `fields` | no | Sustituye los campos del ejercicio en este hueco (p. ej. Air Bike de calentamiento solo con `time`) |
| `optional` | no | `true` si es opcional |
| `notes` | no | Indicaciones para este hueco |

Ejemplo: `{ "exercise": "trap-bar-deadlift", "sets": 3, "target": { "reps": 5, "rir": [2, 3] }, "restSec": [120, 180] }`

## Qué pasa al importar

- **Ejercicio nuevo:** se crea.
- **Ejercicio existente con cambios:** se actualiza (nombre, campos, incrementos…). Su historial se conserva.
- **Plantilla nueva:** se crea como versión 1.
- **Plantilla existente con cambios:** se guarda como versión siguiente. Las versiones anteriores se conservan, y las sesiones ya registradas no cambian, porque cada sesión guarda una copia de lo planificado.
- **Sin cambios:** no se toca.
- Nunca se borra nada. Antes de importar se guarda una copia interna.
- Un archivo con errores se rechaza entero, con la lista de errores, sin modificar nada.

## Compatibilidad

- `formatVersion` identifica la versión del formato. Las versiones futuras de la app seguirán aceptando archivos de versión 1 y los convertirán automáticamente.
- Un archivo con una versión más nueva de la que conoce la app se rechaza con un aviso para actualizar la app.
