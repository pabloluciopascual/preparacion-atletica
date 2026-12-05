"""Pruebas del paso 5a: exportación para análisis (ZIP con CSV relacionados y documentación).

Uso: python3 tests/test_analysis.py   (usa docs/ejemplo-plantillas.json)
"""
import csv, io, json, re, shutil, socket, subprocess, sys, tempfile, time, zipfile, datetime
from pathlib import Path
from playwright.sync_api import sync_playwright

APP_DIR = Path(__file__).resolve().parents[1]
EXAMPLE = APP_DIR / 'docs' / 'ejemplo-plantillas.json'
PORT = 8777
BASE = f'http://localhost:{PORT}/preparacion-atletica/'
results = []

def check(name, cond, detail=''):
    results.append((name, bool(cond)))
    print(('OK   ' if cond else 'FALLO') + ' ' + name + (f' — {detail}' if detail and not cond else ''))

def tables(res):
    return {f['name']: f['content'] for f in res['files']}

def rows(content):
    return list(csv.DictReader(io.StringIO(content)))

SETUP = """
const sp = await import('./js/sports.js');
const tpl = (await db.getAll('templates'))[0];
const ex = id => db.get('exercises', id);
let s = await se.startFromTemplate(tpl.id);
const plan = s.plan.blocks.flatMap(b => b.items);
const it = id => plan.find(i => i.exerciseId === id);
const squat = it('back-squat'), lunge = it('walking-lunge'), chin = it('chin-up'), jump = it('broad-jump');
await se.saveSet({ session: s, segId: squat.id, exercise: await ex('back-squat'), setNumber: 1, entries: [{ side: null, values: { load: 62.5, reps: 5 } }], rir: 2, note: 'Buena técnica', restPlannedSec: se.effectiveRest(s, squat) });
await se.startRest(s.id, { segId: squat.id, setNumber: 1, restSec: [120, 180] });
await se.endRest(s.id, { exact: true });
await se.saveSet({ session: s, segId: squat.id, exercise: await ex('back-squat'), setNumber: 2, entries: [{ side: null, values: { load: 0, reps: null } }], restPlannedSec: se.effectiveRest(s, squat) });
await se.applyAdjust(s.id, squat, squat.id, { values: { reps: 6 }, scope: 3, reason: 'loadLight', note: 'Fácil hoy' });
await se.saveSet({ session: s, segId: lunge.id, exercise: await ex('walking-lunge'), setNumber: 1, entries: [{ side: 'L', values: { load: 12, reps: 8 } }, { side: 'R', values: { load: 12, reps: 7 } }], restPlannedSec: se.effectiveRest(s, lunge) });
await se.omitItem(s.id, chin, { reason: 'pain', note: 'Codo' });
s = await db.get('sessions', s.id);
await se.addWellnessNote(s, 'Codo derecho al tirar', { itemId: chin.id, exerciseId: 'chin-up', context: 'omit' });
await se.substituteItem(s.id, jump, { exerciseId: 'goblet-squat', reason: 'equipment', note: null });
s = await db.get('sessions', s.id);
await se.saveSet({ session: s, segId: jump.id + '>goblet-squat', exercise: await ex('goblet-squat'), setNumber: 1, entries: [{ side: null, values: { load: 16, reps: 10 } }], restPlannedSec: se.effectiveRest(s, jump) });
const free = await se.addExerciseToSession(s.id, { exerciseId: 'side-plank', phase: 'session', restSec: 60 });
s = await db.get('sessions', s.id);
await se.saveSet({ session: s, segId: free, exercise: await ex('side-plank'), setNumber: 1, entries: [{ side: 'both', values: { time: 45 } }], restPlannedSec: 60 });
const planned = await se.addExerciseToSession(s.id, { exerciseId: 'farmer-carry', blockId: 'fuerza', phase: 'session', sets: 2, values: { distance: 40 }, restSec: [60, 90], reason: 'loadLight' });
s = await db.get('sessions', s.id);
await se.finishSession(s, { rpe: 7, notes: 'Sesión con «comillas», acentos y coma, sí' });
// Sesión descartada y sesión en curso (esta no se exporta)
let d = await se.startFromTemplate(tpl.id);
await se.saveSet({ session: d, segId: squat.id, exercise: await ex('back-squat'), setNumber: 1, entries: [{ side: null, values: { load: 50, reps: 5 } }], restPlannedSec: se.effectiveRest(d, squat) });
d = await db.get('sessions', d.id); await se.discardSession(d);
const live = await se.startFromTemplate(tpl.id);
// Actividades
const today = se.localDate();
const y = new Date(); y.setDate(y.getDate() - 1); const yesterday = se.localDate(y);
await sp.saveActivity({ date: today, time: '18:00', sport: 'running', sportName: 'Running', durationMin: 50, durationApprox: false, type: 'training', rpe: 6, hrAvg: null, notes: 'Piernas pesadas', metrics: { distanceKm: 10 } });
await sp.saveActivity({ date: yesterday, time: null, sport: 'surf', sportName: 'Surf', durationMin: 120, durationApprox: true, type: 'recreational', rpe: null, hrAvg: null, notes: 'Buen día', metrics: { location: 'El Puig', seaConditions: 'Levante', waves: 12, waveHeight: 1.2 } });
return { sid: s.id, did: d.id, live: live.id, squat: squat.id, lunge: lunge.id, chin: chin.id, jump: jump.id, free, planned, today, yesterday };
"""

EXPORT = "const an = await import('./js/analysis.js'); const r = await an.buildAnalysisExport(arg); return { manifest: r.manifest, files: r.files.map(f => ({ name: f.name, content: f.content })), zip: Array.from(r.zip), cols: an.COLS };"

def main():
    root = Path(tempfile.mkdtemp())
    shutil.copytree(APP_DIR, root / 'preparacion-atletica', ignore=shutil.ignore_patterns('tests', '.git'))
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '-d', str(root)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try: socket.create_connection(('localhost', PORT), 0.2).close(); break
        except OSError: time.sleep(0.1)
    try:
        with sync_playwright() as p:
            b = p.chromium.launch()
            ctx = b.new_context(bypass_csp=True, service_workers='block', viewport={'width': 375, 'height': 812}, accept_downloads=True)
            pg = ctx.new_page(); errors = []
            pg.on('pageerror', lambda e: errors.append(str(e)))
            q = lambda js, arg=None: pg.evaluate("async (arg) => { const db = await import('./js/db.js'); const se = await import('./js/session.js'); " + js + " }", arg)

            pg.goto(BASE + '#/entrenar'); pg.wait_for_selector('#btn-import-tpl')
            pg.set_input_files('#tpl-input', str(EXAMPLE)); pg.click('#btn-tpl-confirm'); pg.wait_for_selector('.tpl-card')
            ids = q(SETUP)
            sid = ids['sid']

            # Correcciones después de terminar (por la interfaz): cambio de lados y serie olvidada
            lunge_uid_before = [x for x in q("return await db.getByIndex('sets', 'sessionId', arg);", sid) if x['itemId'] == ids['lunge']][0]['setUid']
            pg.goto(BASE + f'#/historial/sesion/{sid}'); pg.wait_for_selector('#btn-delete-session')
            pg.locator(f'.set-row.done[data-seg="{ids["lunge"]}"]').first.click(); pg.wait_for_selector('#hset-save')
            pg.locator('dialog.sheet .seg-btn', has_text='Lados iguales').click()
            pg.click('#hset-reason-chips [data-reason="entryError"]'); pg.click('#hset-save'); pg.wait_for_timeout(400)
            pg.click(f'[data-add-seg="{ids["squat"]}"]'); pg.wait_for_selector('#addset-save'); pg.click('#addset-clear'); pg.click('#addset-save'); pg.wait_for_timeout(400)
            pg.click('#edit-notes'); pg.fill('#snotes', 'Nota corregida privada: rodilla cargada, «leve», sí'); pg.click('#snotes-reason-chips [data-reason="forgotten"]'); pg.click('#snotes-save'); pg.wait_for_timeout(400)
            lunge_recs = [x for x in q("return await db.getByIndex('sets', 'sessionId', arg);", sid) if x['itemId'] == ids['lunge']]
            check('Identificador de serie estable al pasar de lados distintos a iguales', len(lunge_recs) == 1 and lunge_recs[0]['setUid'] == lunge_uid_before, lunge_recs)

            # ---------- Exportación completa ----------
            res = q(EXPORT, {'from': None, 'to': None, 'includePrivate': True})
            t = tables(res); m = res['manifest']
            expected = {'LEEME.md', 'manifiesto.json', 'sesiones.csv', 'bloques.csv', 'previsto.csv', 'objetivos_series.csv', 'series.csv', 'cambios.csv',
                        'ejercicios_anadidos.csv', 'actividades.csv', 'molestias.csv', 'ejercicios.csv', 'plantillas.csv', 'plantilla_bloques.csv', 'plantilla_items.csv'}
            check('El ZIP contiene las 13 tablas, el manifiesto y la documentación', set(t) == expected, set(t) ^ expected)
            z = zipfile.ZipFile(io.BytesIO(bytes(res['zip'])))
            check('ZIP válido y legible', z.testzip() is None and set(z.namelist()) == expected)
            raw = z.read('series.csv')
            check('UTF-8 sin BOM', not raw.startswith(b'\xef\xbb\xbf') and 'rodilla cargada, «leve», sí' in z.read('sesiones.csv').decode('utf-8'))
            check('Manifiesto: formato, versiones, fecha e intervalo',
                  m['formato'] == 'preparacion-atletica.analisis' and m['version_formato'] == 1 and m['version_app'] == '0.5.0'
                  and re.match(r'^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$', m['exportado_en']) and m['intervalo']['tipo'] == 'historial_completo', m)
            check('Manifiesto: número de filas de cada tabla', all(m['filas'][n] == len(rows(t[n])) for n in m['filas']))
            for cols in res['cols']:
                name = f'{cols}.csv'
                hdr = t[name].split('\r\n')[0].split(',')
                desc = t['LEEME.md'].split('## 8.')[0]
                check(f'Cabecera de {name} descrita en la documentación', hdr == res['cols'][cols] and all(c in desc for c in hdr), [c for c in hdr if c not in desc])

            ses = {r['sesion_id']: r for r in rows(t['sesiones.csv'])}
            check('Completadas y descartadas, identificadas; sin sesiones en curso',
                  ses[sid]['estado'] == 'completada' and ses[ids['did']]['estado'] == 'descartada' and ids['live'] not in ses)
            check('Sesión: RPE, duración calculada, corregida y notas con comas y comillas',
                  ses[sid]['rpe_sesion'] == '7' and ses[sid]['duracion_origen'] == 'calculada' and ses[sid]['corregida'] == 'true'
                  and ses[sid]['notas'] == 'Nota corregida privada: rodilla cargada, «leve», sí')
            check('Fechas ISO 8601 con zona', re.match(r'^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$', ses[sid]['inicio'] or ''))

            series = rows(t['series.csv'])
            mine = [r for r in series if r['sesion_id'] == sid]
            sq = sorted([r for r in mine if r['hueco_id'] == ids['squat']], key=lambda r: int(r['serie_n']))
            check('Punto decimal y valores conocidos', sq[0]['carga_kg'] == '62.5' and sq[0]['repeticiones'] == '5' and sq[0]['rir'] == '2' and sq[0]['nota'] == 'Buena técnica')
            check('Cero real distinto de desconocido', sq[1]['carga_kg'] == '0' and sq[1]['repeticiones'] == '')
            check('Descanso real exacto registrado', sq[0]['descanso_real_exacto'] == 'true' and sq[0]['descanso_real_s'] != '' and sq[1]['descanso_real_s'] == '')
            check('Descanso previsto guardado con la serie, como en la app', sq[0]['descanso_previsto_min_s'] == '120' and sq[0]['descanso_previsto_max_s'] == '180', sq[0])
            check('Serie añadida después: marcada, sin hora y con datos desconocidos', sq[2]['anadida_despues'] == 'true' and sq[2]['completada_en'] == '' and sq[2]['carga_kg'] == '' and sq[2]['repeticiones'] == '')
            lg = [r for r in mine if r['hueco_id'] == ids['lunge']]
            check('Unilateral: lado y tipo de carga por mano', len(lg) == 1 and lg[0]['lado'] == 'iguales' and lg[0]['tipo_carga'] == 'perHand' and lg[0]['serie_id'] == lunge_uid_before)
            sub = [r for r in mine if r['hueco_id'] == ids['jump']]
            check('Sustituto: mismo hueco, tramo propio y ejercicio realmente hecho',
                  len(sub) == 1 and sub[0]['es_sustituto'] == 'true' and sub[0]['tramo_id'] == ids['jump'] + '>goblet-squat' and sub[0]['ejercicio_id'] == 'goblet-squat')
            fr = [r for r in mine if r['hueco_id'] == ids['free']]
            check('Añadido: series vinculadas a su hueco', len(fr) == 1 and fr[0]['es_anadido'] == 'true' and fr[0]['lado'] == 'iguales' and fr[0]['tiempo_s'] == '45')
            check('Descartada: sus series se exportan con su sesión', any(r['sesion_id'] == ids['did'] for r in series))

            exs = {r['ejercicio_id'] for r in rows(t['ejercicios.csv'])}
            prev = rows(t['previsto.csv'])
            huecos = {(r['sesion_id'], r['hueco_id']) for r in prev}
            check('Relaciones: cada serie apunta a un ejercicio y a un hueco exportados',
                  all(r['ejercicio_id'] in exs and (r['sesion_id'], r['hueco_id']) in huecos and r['sesion_id'] in ses for r in series))
            pv = {r['hueco_id']: r for r in prev if r['sesion_id'] == sid}
            check('Previsto: omisión con motivo y nota', pv[ids['chin']]['omitido'] == 'true' and pv[ids['chin']]['omision_motivo_codigo'] == 'pain' and pv[ids['chin']]['omision_nota'] == 'Codo')
            check('Previsto: sustitución con motivo', pv[ids['jump']]['sustituto_final_id'] == 'goblet-squat' and pv[ids['jump']]['sustitucion_motivo_codigo'] == 'equipment')
            check('Previsto: añadido en modo libre', pv[ids['free']]['origen'] == 'anadido_durante' and pv[ids['free']]['modo_libre'] == 'true' and pv[ids['free']]['series_final'] == '' and pv[ids['free']]['series_original'] == '')
            check('Previsto: añadido planificado en su bloque, como ajuste',
                  pv[ids['planned']]['bloque_id'] == 'fuerza' and pv[ids['planned']]['series_final'] == '2' and pv[ids['planned']]['descanso_final_min_s'] == '60'
                  and pv[ids['planned']]['descanso_final_max_s'] == '90' and pv[ids['planned']]['series_original'] == '')
            check('Previsto: descanso original como rango', pv[ids['squat']]['descanso_original_min_s'] == '120' and pv[ids['squat']]['descanso_original_max_s'] == '180')

            obj = [r for r in rows(t['objetivos_series.csv']) if r['sesion_id'] == sid and r['hueco_id'] == ids['squat'] and r['campo'] == 'repeticiones']
            o = {r['serie_n']: r for r in obj}
            check('Objetivos por serie: solo la serie ajustada aparece modificada',
                  o['3']['modificado'] == 'true' and o['3']['ajustado_min'] == '6' and o['3']['original_min'] != '6'
                  and o['1']['modificado'] == 'false' and o['1']['ajustado_min'] == o['1']['original_min'], obj)
            js = [r for r in rows(t['objetivos_series.csv']) if r['sesion_id'] == sid and r['hueco_id'] == ids['jump']]
            jo = [r for r in js if r['tramo_id'] == ids['jump']]
            jg = [r for r in js if r['tramo_id'] == ids['jump'] + '>goblet-squat']
            check('Sustituido: objetivos originales conservados en el tramo original, fuera del plan final',
                  jo and all(r['ejercicio_id'] == 'broad-jump' and r['original_min'] != '' and r['en_plan_original'] == 'true' and r['en_plan_final'] == 'false' and r['ajustado_min'] == '' for r in jo)
                  and len({r['serie_n'] for r in jo}) == 3, jo)
            check('Sustituto: sus series en su tramo, sin objetivo original', jg and all(r['original_min'] == '' and r['en_plan_original'] == 'false' for r in jg), jg)
            co = [r for r in rows(t['objetivos_series.csv']) if r['sesion_id'] == sid and r['hueco_id'] == ids['chin']]
            check('Omitido: sus series quedan fuera del plan final', co and all(r['en_plan_final'] == 'false' and r['en_plan_original'] == 'true' for r in co), co)
            check('Nombres de campos unificados en previsto.csv', pv[ids['squat']]['campos'] == 'carga_kg|repeticiones' and pv[ids['free']]['campos'] == 'tiempo_s')
            check('Documentación del EMOM: duración de cada intervalo y estaciones', 'duración de cada intervalo' in t['LEEME.md'] and 'cada estación empieza' in t['LEEME.md'])
            fo = [r for r in rows(t['objetivos_series.csv']) if r['hueco_id'] == ids['planned']]
            check('Objetivos del añadido: sin original, con ajustado', fo and all(r['original_min'] == '' for r in fo) and any(r['campo'] == 'distancia_m' and r['ajustado_min'] == '40' for r in fo))

            blq = {(r['sesion_id'], r['bloque_id']): r for r in rows(t['bloques.csv'])}
            emom = blq.get((sid, 'emom'))
            check('Bloques: estructura con tipo, rondas e intervalo del EMOM', emom and emom['tipo'] == 'emom' and emom['intervalo_s'] != '' and emom['rondas'] != '' and blq[(sid, 'added')]['tipo'] == 'anadidos')

            ch = [r for r in rows(t['cambios.csv']) if r['sesion_id'] == sid]
            adj = [r for r in ch if r['accion'] == 'ajustar' and r['campo'] == 'repeticiones']
            check('Cambios: ajuste por serie con antes, ahora, ámbito y motivo',
                  adj and adj[0]['tipo'] == 'ajuste' and adj[0]['ambito'] == 'serie_3' and adj[0]['ahora'] == '6' and adj[0]['antes'] != '' and adj[0]['motivo_codigo'] == 'loadLight' and adj[0]['nota'] == 'Fácil hoy', adj)
            check('Cambios: omisión y sustitución con su tipo',
                  any(r['tipo'] == 'omision' and r['motivo_codigo'] == 'pain' for r in ch) and any(r['tipo'] == 'sustitucion' and r['ahora'] == 'goblet-squat' for r in ch))
            add = [r for r in ch if r['accion'] == 'anadir_ejercicio' and r['hueco_id'] == ids['planned']]
            check('Cambios: ejercicio añadido con lo fijado (rango de descanso)', {r['campo'] for r in add} >= {'ejercicio_id', 'bloque_id', 'series', 'descanso_s', 'distancia_m'}
                  and [r for r in add if r['campo'] == 'descanso_s'][0]['ahora'] == '60..90')
            free_add = [r for r in ch if r['accion'] == 'anadir_ejercicio' and r['hueco_id'] == ids['free'] and r['campo'] == 'series']
            check('Cambios: añadido libre con series «libre»', free_add and free_add[0]['ahora'] == 'libre')
            corr = [r for r in ch if r['accion'] == 'corregir_serie']
            check('Corrección vinculada a la serie por su identificador estable',
                  corr and all(r['serie_id'] == lunge_uid_before and r['tipo'] == 'correccion' and r['momento'] == 'despues' and r['motivo_codigo'] == 'entryError' for r in corr)
                  and {r['lado'] for r in corr} >= {'izquierdo', 'derecho', 'iguales'}, corr)
            addset = [r for r in ch if r['accion'] == 'anadir_serie']
            check('Serie olvidada en cambios, enlazada con su serie', addset and addset[0]['serie_id'] == sq[2]['serie_id'])
            check('Serie olvidada en cambios: valores registrados (desconocidos) y sin «antes»',
                  {r['campo'] for r in addset} >= {'carga_kg', 'repeticiones'} and all(r['ahora'] == '' and r['antes'] == '' and r['antes_registrado'] == '' for r in addset), addset)
            om = [r for r in ch if r['accion'] == 'omitir'][0]
            check('Omisión: «antes» no aplica (vacío), no «cambio antiguo»', om['antes_registrado'] == '')
            leg = q("await se.mutateSession(arg, s => { s.log.unshift({ at: '2026-12-01T08:00:00.000Z', itemId: 'fuerza/2', type: 'adjust', detail: { sets: 4 } }); }); const an = await import('./js/analysis.js'); const r = await an.buildAnalysisExport({}); return r.files.find(f => f.name === 'cambios.csv').content;", sid)
            lr = [r for r in rows(leg) if r['fecha_hora'].startswith('2026-12-01')]
            check('Cambio antiguo: antes_registrado = false y valor nuevo conservado', lr and lr[0]['antes_registrado'] == 'false' and lr[0]['campo'] == 'series' and lr[0]['ahora'] == '4', lr)
            check('Cambios durante la sesión marcados como tales', all(r['momento'] == 'durante_sesion' for r in ch if r['tipo'] != 'correccion'))

            ea = rows(t['ejercicios_anadidos.csv'])
            check('Ejercicios añadidos: momento y bloque (vacío si no se eligió)',
                  any(r['hueco_id'] == ids['planned'] and r['bloque_id'] == 'fuerza' and r['momento'] == 'durante_sesion' for r in ea)
                  and any(r['hueco_id'] == ids['free'] and r['bloque_id'] == '' for r in ea))

            act = {r['deporte_id']: r for r in rows(t['actividades.csv'])}
            run = act['running']
            check('Actividad: dato introducido y calculado en columnas separadas',
                  run['distancia_km'] == '10' and run['ritmo_s_km'] == '' and run['ritmo_calculado_s_km'] == '300' and run['calculados_aproximados'] == 'false')
            check('Actividad: duración aproximada y desconocidos vacíos',
                  act['surf']['duracion_aproximada'] == 'true' and act['surf']['rpe'] == '' and act['surf']['ola_cara_m'] == '1.2' and act['surf']['lugar'] == 'El Puig')
            mol = rows(t['molestias.csv'])
            check('Molestias incluidas con su contexto', len(mol) == 1 and mol[0]['contexto'] == 'al_omitir' and mol[0]['ejercicio_id'] == 'chin-up')
            check('Biblioteca y todas las versiones de plantillas', len(rows(t['ejercicios.csv'])) == 9 and len(rows(t['plantillas.csv'])) >= 1
                  and all(r['plantilla_version_id'] in {x['plantilla_version_id'] for x in rows(t['plantillas.csv'])} for r in rows(t['plantilla_items.csv'])))
            check('Documentación: índice con todas las columnas de todas las tablas', all(f'`{c}`' in t['LEEME.md'].split('## 8.')[1] for cols in res['cols'].values() for c in cols))
            check('Documentación: cargas, unilaterales, desconocidos y privacidad', all(k in t['LEEME.md'] for k in ['perHand', 'iguales', 'Celda vacía', 'Privacidad', 'descanso_real_exacto']))

            # ---------- Privacidad ----------
            res2 = q(EXPORT, {'from': None, 'to': None, 'includePrivate': False})
            t2 = tables(res2); m2 = res2['manifest']
            ch2 = rows(t2['cambios.csv'])
            check('Sin privados: molestias vacías y exclusión indicada en el manifiesto',
                  len(rows(t2['molestias.csv'])) == 0 and m2['privacidad']['molestias_y_notas_incluidas'] is False and m2['privacidad']['exclusion_voluntaria'] is True)
            check('Sin privados: sin textos libres', all(r['notas'] == '' for r in rows(t2['sesiones.csv'])) and all(r['nota'] == '' for r in rows(t2['series.csv']))
                  and all(r['notas'] == '' and r['lugar'] == '' and r['condiciones_mar'] == '' for r in rows(t2['actividades.csv'])) and all(r['nota'] == '' for r in ch2))
            check('Sin privados: se quitan los motivos de dolor y se conservan los demás',
                  not any(r['motivo_codigo'] == 'pain' for r in ch2) and any(r['motivo_codigo'] == 'loadLight' for r in ch2)
                  and all(r['omision_motivo_codigo'] != 'pain' for r in rows(t2['previsto.csv'])))
            notas_inc = [r for r in rows(t['cambios.csv']) if r['campo'] == 'notas']
            notas_exc = [r for r in ch2 if r['campo'] == 'notas']
            check('Con privados: la corrección de notas muestra antes y ahora', notas_inc and 'rodilla cargada' in notas_inc[0]['ahora'])
            check('Sin privados: la corrección de notas no filtra texto en antes/ahora',
                  notas_exc and all(r['antes'] == '' and r['ahora'] == '' and r['nota'] == '' for r in notas_exc) and notas_exc[0]['motivo_codigo'] == 'forgotten', notas_exc)
            secretos = ['Buena técnica', 'Codo', 'Sesión con', 'Piernas pesadas', 'Buen día', 'El Puig', 'Levante', 'Fácil hoy', 'rodilla cargada']
            ej = json.loads(EXAMPLE.read_text())
            textos_rutina = set()
            def walk(o):
                if isinstance(o, dict):
                    for k, v in o.items():
                        if k in ('notes', 'description') and isinstance(v, str) and len(v) >= 5: textos_rutina.add(v)
                        walk(v)
                elif isinstance(o, list):
                    for v in o: walk(v)
            walk(ej['templates']); walk(ej['exercises'])
            check('El ejemplo tiene textos de rutina que comprobar', len(textos_rutina) >= 2, textos_rutina)
            todos = ''.join(c for n, c in t.items() if n != 'LEEME.md')
            check('Con privados: los textos de las rutinas sí se exportan', all(x in todos for x in textos_rutina), [x for x in textos_rutina if x not in todos])
            secretos += sorted(textos_rutina)
            fugas = [(n, x) for n, c in t2.items() if n != 'LEEME.md' for x in secretos if x in c]
            fugas += [('LEEME.md', x) for x in secretos if x in t2['LEEME.md']]
            check('Sin privados: ningún texto personal en ningún archivo del ZIP', not fugas, fugas)
            csvs2 = ''.join(c for n, c in t2.items() if n.endswith('.csv'))
            ch_vals = ' '.join(r['antes'] + ' ' + r['ahora'] for r in ch2)
            check('Sin privados: ningún texto de rutina ni personal en antes/ahora de cambios', not any(x in ch_vals for x in secretos))
            pz = m2['privacidad']
            check('Manifiesto: alcance y limitaciones de la exclusión', any('plantillas' in x and 'versiones' in x for x in pz['excluido']) and 'limitaciones' in pz and 'conservado' in pz)
            check('LEEME: alcance de la exclusión, incluidas las rutinas', 'notas_rutina' in t2['LEEME.md'].split('## 7.')[1] and 'todas sus versiones' in t2['LEEME.md'])
            check('Sin privados: se conservan nombres y estructura de las rutinas', [r['nombre'] for r in rows(t2['plantillas.csv'])] == [r['nombre'] for r in rows(t['plantillas.csv'])]
                  and len(rows(t2['plantilla_items.csv'])) == len(rows(t['plantilla_items.csv'])) and all(r['nombre'] for r in rows(t2['ejercicios.csv'])))
            check('Sin privados: ningún motivo de dolor en las tablas', 'Molestia o dolor' not in csvs2 and ',pain,' not in csvs2)
            check('Sin privados: los datos numéricos se conservan', len(rows(t2['series.csv'])) == len(series) and rows(t2['actividades.csv'])[0]['duracion_min'] != '')
            s_db = q("return await db.get('sessions', arg);", sid)
            check('La exclusión no toca los datos de la app', s_db['notes'] and len(q("return await db.getAll('wellness');")) == 1)

            # ---------- Intervalo ----------
            res3 = q(EXPORT, {'from': ids['today'], 'to': ids['today'], 'includePrivate': True})
            t3 = tables(res3)
            check('Intervalo: filtra sesiones y actividades por fecha', {r['deporte_id'] for r in rows(t3['actividades.csv'])} == {'running'}
                  and res3['manifest']['intervalo'] == {'tipo': 'fechas', 'desde': ids['today'], 'hasta': ids['today']})
            check('Intervalo: biblioteca y plantillas completas', len(rows(t3['ejercicios.csv'])) == 9 and len(rows(t3['plantilla_items.csv'])) == len(rows(t['plantilla_items.csv'])))
            tomorrow = (datetime.date.fromisoformat(ids['today']) + datetime.timedelta(days=1)).isoformat()
            res4 = q(EXPORT, {'from': tomorrow, 'to': None, 'includePrivate': True})
            check('Intervalo sin datos: tablas vacías con cabecera', res4['manifest']['filas']['sesiones.csv'] == 0 and tables(res4)['sesiones.csv'].startswith('sesion_id,'))

            # ---------- Interfaz en Ajustes ----------
            pg.goto(BASE + '#/ajustes'); pg.wait_for_selector('#btn-analysis')
            check('Sección separada de la copia de seguridad', 'No sirve para restaurar' in pg.inner_text('#analisis') and pg.is_checked('#an-private'))
            pg.click('#an-range'); pg.click('#btn-analysis'); pg.wait_for_timeout(200)
            check('Intervalo vacío: avisa y no exporta', pg.locator('#an-summary').count() == 0)
            pg.fill('#an-from', ids['today']); pg.dispatch_event('#an-from', 'change')
            pg.click('#btn-analysis'); pg.wait_for_selector('#an-summary')
            check('Resumen antes de guardar', 'Sesiones' in pg.inner_text('#an-summary'))
            with pg.expect_download() as dl:
                pg.click('#btn-an-download')
            path = dl.value.path()
            zf = zipfile.ZipFile(path)
            check('Descarga: nombre con intervalo y ZIP válido', dl.value.suggested_filename.startswith(f'preparacion-analisis_{ids["today"]}_a_hoy_') and zf.testzip() is None
                  and json.loads(zf.read('manifiesto.json'))['intervalo']['desde'] == ids['today'])
            check('Sin errores de JavaScript', not errors, errors)

            # ---------- Con la CSP activa ----------
            ctx2 = b.new_context(service_workers='block', accept_downloads=True); pg2 = ctx2.new_page(); errs2 = []
            pg2.on('pageerror', lambda e: errs2.append(str(e)))
            pg2.on('console', lambda m: errs2.append(m.text) if m.type == 'error' else None)
            pg2.goto(BASE + '#/ajustes'); pg2.wait_for_selector('#btn-analysis'); pg2.click('#btn-analysis'); pg2.wait_for_selector('#an-summary')
            with pg2.expect_download() as dl2:
                pg2.click('#btn-an-download')
            check('Exportación con la CSP activa y sin datos', zipfile.ZipFile(dl2.value.path()).testzip() is None and not errs2, errs2)
            b.close()
    finally:
        srv.terminate(); shutil.rmtree(root, ignore_errors=True)
    failed = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(failed)}/{len(results)} pruebas superadas')
    sys.exit(1 if failed else 0)

if __name__ == '__main__':
    main()
