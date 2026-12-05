"""Pruebas de la v0.4.1: registro de cambios (ajuste, omisión, sustitución, corrección),
ejercicios añadidos durante y después de la sesión, y arreglos del ritmo.

Uso: python3 tests/test_changes.py   (usa docs/ejemplo-plantillas.json)
"""
import json, shutil, socket, subprocess, sys, tempfile, time
from pathlib import Path
from playwright.sync_api import sync_playwright

APP_DIR = Path(__file__).resolve().parents[1]
EXAMPLE = APP_DIR / 'docs' / 'ejemplo-plantillas.json'
PORT = 8776
BASE = f'http://localhost:{PORT}/preparacion-atletica/'
results = []

def check(name, cond, detail=''):
    results.append((name, bool(cond)))
    print(('OK   ' if cond else 'FALLO') + ' ' + name + (f' — {detail}' if detail and not cond else ''))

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
            ctx = b.new_context(bypass_csp=True, service_workers='block', viewport={'width': 375, 'height': 812})
            pg = ctx.new_page(); errors = []
            pg.on('pageerror', lambda e: errors.append(str(e)))
            q = lambda js, arg=None: pg.evaluate("async (arg) => { const db = await import('./js/db.js'); const se = await import('./js/session.js'); " + js + " }", arg)
            last = lambda dlg_sel: pg.locator('dialog.sheet').last.locator(dlg_sel)

            pg.goto(BASE + '#/entrenar'); pg.wait_for_selector('#btn-import-tpl')
            q("await db.setMeta('autoRest', false);")
            pg.set_input_files('#tpl-input', str(EXAMPLE)); pg.click('#btn-tpl-confirm'); pg.wait_for_selector('.tpl-card')
            pg.locator('.tpl-card').get_by_text('Empezar').click(); pg.wait_for_selector('.current')
            sid = pg.evaluate("location.hash.split('/')[2]")
            S = lambda: q("return await db.get('sessions', arg);", sid)
            plan0 = json.dumps(S()['plan'], sort_keys=True)
            def focus(name):
                pg.locator('.item-head', has_text=name).first.click(); pg.wait_for_selector('.card.item.focused'); pg.wait_for_timeout(120)

            # ---------- Durante la sesión: editar o desconfirmar no es una corrección ----------
            focus('Sentadilla trasera')
            pg.click('#btn-confirm'); pg.wait_for_timeout(250)
            pg.locator('.set-row.done[data-seg="fuerza/1"]').first.click(); pg.wait_for_selector('#btn-save-set')
            pg.locator('dialog.sheet .step-btn').nth(3).click(); pg.click('#btn-save-set'); pg.wait_for_timeout(250)
            pg.locator('.set-row.done[data-seg="fuerza/1"]').first.click(); pg.click('#btn-unconfirm'); pg.wait_for_timeout(250)
            pg.click('#btn-confirm'); pg.wait_for_timeout(250)
            s = S()
            check('Modificar o desconfirmar una serie en la sesión no genera registro', len(s.get('log', [])) == 0 and not s.get('correctedAt'), s.get('log'))

            # ---------- Ajuste con motivo y nota opcionales, con antes y ahora ----------
            pg.click('#btn-adjust'); pg.wait_for_selector('#adj-reason-chips')
            check('Motivos de ajuste: los de omitir más carga ligera y elevada', pg.locator('#adj-reason-chips .chip').count() == 8
                  and 'Carga demasiado ligera' in pg.inner_text('#adj-reason-chips') and 'Carga demasiado elevada' in pg.inner_text('#adj-reason-chips'))
            pg.click('#adj-reps-plus')
            pg.click('#adj-reason-chips [data-reason="loadLight"]'); pg.fill('#adj-reason-note', 'Muy fácil hoy')
            pg.click('#btn-adj-save'); pg.wait_for_timeout(300)
            e = S()['log'][-1]
            check('Ajuste registrado con tipo, motivo, nota, antes y ahora',
                  e['kind'] == 'adjust' and e['reason'] == 'loadLight' and e['note'] == 'Muy fácil hoy' and 'reps' in e['after']['values'] and e['before']['values']['reps'] != e['after']['values']['reps'], e)
            pg.click('#btn-adjust'); pg.click('#adj-sets-plus'); pg.click('#btn-adj-save'); pg.wait_for_timeout(300)
            e = S()['log'][-1]
            check('Ajuste sin motivo: se guarda igual, sin pulsaciones obligatorias', e['kind'] == 'adjust' and 'reason' not in e and e['before']['sets'] == 3 and e['after']['sets'] == 4, e)

            # ---------- Omitir sin motivo ----------
            focus('Salto horizontal')
            pg.click('#btn-adjust'); pg.click('#btn-adj-omit'); pg.click('#btn-omit-confirm'); pg.wait_for_timeout(300)
            om = S()['omits']
            check('Omitir sin elegir motivo', len(om) == 1 and list(om.values())[0]['reason'] is None)

            # ---------- Añadir ejercicio en modo libre ----------
            pg.click('#btn-add-exercise'); pg.wait_for_selector('#sub-search'); pg.fill('#sub-search', 'plancha')
            pg.click('.ex-row[data-ex="side-plank"]'); pg.wait_for_selector('#btn-addex-confirm')
            check('Añadir: todo opcional (bloque, series, objetivo, descanso, motivo)', pg.inner_text('#addex-sets-val').startswith('libre'))
            pg.click('#btn-addex-confirm'); pg.wait_for_timeout(400)
            card = pg.locator('.card.item.focused')
            check('Sin bloque: aparece en «Añadidos durante la sesión»', pg.locator('.block-head', has_text='Añadidos durante la sesión').count() == 1)
            check('Modo libre: muestra las series hechas, sin objetivo', 'No estaba en la rutina' in card.inner_text() and '0 series' in card.inner_text(), card.inner_text()[:120])
            pg.click('#btn-confirm'); pg.wait_for_timeout(300)
            pg.click('#btn-confirm'); pg.wait_for_timeout(300)
            card = pg.locator('.card.item.focused')
            check('Modo libre: sigue en el ejercicio y cuenta las series', '2 series' in card.inner_text() and '/+' in (card.get_attribute('data-item') or ''), card.inner_text()[:80])
            check('Modo libre sin descanso: no arranca el cronómetro', pg.locator('#rest-panel').count() == 0)

            # Descanso sin número de series: el cronómetro funciona
            q("await db.setMeta('autoRest', true);")
            pg.click('#btn-adjust'); pg.wait_for_selector('#adj-sets-val')
            check('Ajustar un añadido libre: series «libre»', pg.inner_text('#adj-sets-val').startswith('libre'))
            check('Un añadido no se sustituye', pg.locator('#btn-adj-sub').count() == 0)
            pg.click('#adj-rest-min-plus'); pg.click('#btn-adj-save'); pg.wait_for_timeout(300)
            pg.click('#btn-confirm'); pg.wait_for_timeout(400)
            check('Con descanso y sin series fijadas, el cronómetro arranca', pg.locator('#rest-panel').count() == 1)
            pg.click('#rest-end'); pg.wait_for_timeout(300)

            # ---------- Añadir ejercicio planificado en un bloque ----------
            pg.click('#btn-add-exercise'); pg.fill('#sub-search', 'goblet'); pg.click('.ex-row[data-ex="goblet-squat"]'); pg.wait_for_selector('#btn-addex-confirm')
            pg.click('#addex-blocks [data-block="fuerza"]')
            pg.click('#addex-sets-plus'); pg.click('#addex-sets-plus')
            pg.click('#addex-reps-val'); last('input').fill('10'); last('.btn.primary').click(); pg.wait_for_timeout(150)
            pg.click('#addex-rest-min-plus')
            pg.click('#btn-addex-confirm'); pg.wait_for_timeout(400)
            card = pg.locator('.card.item.focused')
            item_id = card.get_attribute('data-item') or ''
            check('Con bloque: aparece al final de ese bloque, marcado como añadido', item_id.startswith('fuerza/+') and 'Añadido' in card.inner_text())
            check('Modo planificado: contador con objetivo y lo fijado como ajuste', '0/2 series' in card.inner_text() and '2 × 10 reps' in card.inner_text(), card.inner_text()[:200])
            pg.click('#btn-confirm'); pg.wait_for_timeout(400)
            check('Modo planificado con descanso: cronómetro automático', pg.locator('#rest-panel').count() == 1)
            pg.click('#rest-end'); pg.wait_for_timeout(300)
            s = S()
            add = [x for x in s['log'] if x['type'] == 'add-exercise' and x['after']['exerciseId'] == 'goblet-squat'][0]
            check('Lo fijado al añadir queda como ajuste, no en la planificación',
                  add['kind'] == 'adjust' and add['after']['sets'] == 2 and add['after']['values'] == {'reps': 10} and add['after']['restSec'] == 60
                  and json.dumps(s['plan'], sort_keys=True) == plan0, add)

            # ---------- Quitar un añadido por error (sin series) ----------
            pg.click('#btn-add-exercise'); pg.fill('#sub-search', 'farmer'); pg.click('.ex-row[data-ex="farmer-carry"]'); pg.click('#btn-addex-confirm'); pg.wait_for_timeout(400)
            pg.click('#btn-adjust'); pg.click('#btn-adj-remove'); pg.wait_for_timeout(400)
            s = S()
            check('Quitar un añadido sin series, con constancia', not any(a['exerciseId'] == 'farmer-carry' for a in s['added'].values()) and s['log'][-1]['type'] == 'remove-exercise')

            q("await db.setMeta('autoRest', false);")
            pg.click('#btn-finish'); pg.click('#btn-finish-confirm'); pg.wait_for_timeout(500)
            s = S()
            check('Sesión terminada sin marca de corregida', s['status'] == 'complete' and not s.get('correctedAt'))

            # ---------- Historial: cambios junto al ejercicio ----------
            pg.goto(BASE + f'#/historial/sesion/{sid}'); pg.wait_for_selector('#btn-delete-session')
            check('Sin «Corregida» si solo hubo cambios durante la sesión', pg.locator('#corrected-at').count() == 0)
            squat = pg.locator('.hist-item[data-item="fuerza/1"]').inner_text()
            check('Ajuste junto a su ejercicio, con antes → ahora, motivo y nota', 'Ajuste' in squat and '→' in squat and 'Carga demasiado ligera' in squat and 'Muy fácil hoy' in squat, squat[:300])
            jump = pg.locator('.hist-item', has_text='Salto horizontal').inner_text()
            check('Omisión junto a su ejercicio', 'Omisión' in jump)
            check('Añadidos en su bloque y en la sección de añadidos durante la sesión',
                  pg.locator(f'.hist-item[data-item="{item_id}"]').count() == 1 and 'Añadido' in pg.locator(f'.hist-item[data-item="{item_id}"]').inner_text()
                  and pg.locator('section.card', has_text='Añadidos durante la sesión').count() == 1)

            # ---------- Corrección de una serie con motivo ----------
            pg.locator('.set-row.done[data-seg="fuerza/1"]').first.click(); pg.wait_for_selector('#hset-save')
            pg.locator('dialog.sheet .step-btn').nth(3).click()
            pg.click('#hset-reason-chips [data-reason="entryError"]')
            check('Cuatro motivos de corrección', pg.locator('#hset-reason-chips .chip').count() == 4)
            pg.click('#hset-save'); pg.wait_for_selector('#corrected-at')
            chg = pg.locator('.set-chg').first.inner_text()
            check('Corrección junto a la serie: antes → ahora y motivo', 'Corrección' in chg and '→' in chg and 'Error al registrar' in chg, chg)
            check('«Corregida» solo tras modificar la sesión terminada', pg.locator('#corrected-at').count() == 1)

            # ---------- Serie olvidada ----------
            pg.click('[data-add-seg="fuerza/1"]'); pg.wait_for_selector('#addset-save')
            check('Serie olvidada: valores identificados como sugerencias', pg.locator('dialog.sheet .stepper.suggested').count() == 1 and 'sugerido' in pg.inner_text('dialog.sheet').lower())
            pg.locator('dialog.sheet .stepper.suggested .step-btn').last.click()
            check('Al cambiar un valor sugerido deja de estar marcado', pg.locator('dialog.sheet .stepper.suggested').count() == 0)
            pg.click('#addset-clear')
            check('«Dejar todo como desconocido» vacía los valores', pg.locator('dialog.sheet .step-val.empty').count() == 2)
            pg.click('#addset-save'); pg.wait_for_timeout(400)
            unk = [x for x in q("return await db.getByIndex('sets', 'sessionId', arg);", sid) if x.get('addedLater')]
            check('Serie olvidada con datos desconocidos guardados como desconocidos', len(unk) == 1 and unk[0]['values'] == {'load': None, 'reps': None}, unk)
            added_set = [x for x in q("return await db.getByIndex('sets', 'sessionId', arg);", sid) if x.get('addedLater')]
            check('Serie añadida después: marcada, sin hora real ni descanso inventados',
                  len(added_set) == 1 and added_set[0]['completedAt'] is None and added_set[0].get('restAfterSec') is None, added_set)
            e = S()['log'][-1]
            check('Serie añadida: corrección sin motivo deducido', e['type'] == 'add-set' and e['kind'] == 'correction' and 'reason' not in e, e)
            check('Serie añadida visible como «Añadida después»', 'Añadida después' in pg.locator('.hist-item[data-item="fuerza/1"]').inner_text())

            # ---------- Ejercicio olvidado, con y sin bloque ----------
            pg.click('#btn-add-ex-after'); pg.fill('#sub-search', 'zancada'); pg.click('.ex-row[data-ex="walking-lunge"]'); pg.wait_for_selector('#addexa-confirm')
            pg.click('#addexa-blocks [data-block="potencia"]'); pg.click('#addexa-confirm'); pg.wait_for_selector('#addset-save')
            check('Al añadir un ejercicio olvidado se abre su primera serie', 'añadir serie 1' in pg.inner_text('dialog.sheet .sheet-title'))
            pg.click('#addset-save'); pg.wait_for_timeout(400)
            pot = pg.locator('section.card', has_text='Potencia').inner_text()
            check('Ejercicio olvidado en el bloque elegido, «Añadido después»', 'Zancada caminando' in pot and 'Añadido después' in pot)
            pg.click('#btn-add-ex-after'); pg.fill('#sub-search', 'farmer'); pg.click('.ex-row[data-ex="farmer-carry"]'); pg.click('#addexa-confirm'); pg.wait_for_selector('#addset-save')
            pg.locator('dialog.sheet .btn.ghost').click(); pg.wait_for_timeout(300)
            check('Sin bloque: sección «Añadidos después»', pg.locator('section.card', has_text='Añadidos después').count() >= 1 and pg.locator('[data-remove-item]').count() == 1)
            pg.click('[data-remove-item]'); pg.click('dialog.sheet .btn.danger'); pg.wait_for_timeout(400)
            check('Quitar un ejercicio añadido después sin series', pg.locator('[data-remove-item]').count() == 0)
            check('La planificación original sigue intacta', json.dumps(S()['plan'], sort_keys=True) == plan0)

            # ---------- Corrección de la duración con motivo ----------
            pg.click('#edit-duration'); pg.fill('#sdur-h', '1'); pg.fill('#sdur-m', '10'); pg.click('#sdur-reason-chips [data-reason="otherSource"]'); pg.click('#sdur-save'); pg.wait_for_timeout(400)
            sc = pg.inner_text('#session-changes')
            check('Corrección de la duración junto al dato, con motivo', 'Duración' in sc and '→' in sc and 'Dato de otra fuente' in sc, sc)

            # ---------- Registro cronológico: mismas entradas ----------
            log = S()['log']
            pg.click('#change-log summary'); pg.wait_for_timeout(150)
            rows = pg.locator('#change-log .chg')
            check('Registro cronológico con todas las entradas, una sola copia', rows.count() == len(log), f'{rows.count()} vs {len(log)}')
            times = [x['at'] for x in log]
            check('Registro en orden cronológico', times == sorted(times))
            ct = pg.inner_text('#change-log')
            check('Cada entrada indica tipo y elemento afectado', 'Sentadilla trasera · serie 1' in ct and 'Corrección' in ct and 'Ajuste' in ct and 'Omisión' in ct)

            # ---------- Exportación ----------
            exp = q("const bk = await import('./js/backup.js'); return await bk.buildExport();")
            el_ = [x for x in exp['data']['sessions'] if x['id'] == sid][0]['log']
            check('La copia incluye los cambios con motivo, antes y ahora', any(x.get('reason') == 'entryError' and x.get('before') and x.get('after') for x in el_))

            # ---------- Compatibilidad con registros antiguos ----------
            q("await se.mutateSession(arg, s => { s.log.unshift({ at: '2026-12-01T09:00:00.000Z', itemId: 'fuerza/2', type: 'edit-set', detail: { itemId: 'fuerza/2', setNumber: 1 } }, { at: '2026-12-01T08:00:00.000Z', itemId: 'fuerza/2', type: 'adjust', detail: { sets: 4 } }); });", sid)
            pg.reload(); pg.wait_for_selector('#btn-delete-session')
            t = pg.inner_text('#view')
            check('Registros antiguos (sin motivo) se muestran sin inventar datos', 'Series: 4' in t and 'Serie 1 corregida' in t)

            # ---------- Ritmo ----------
            pg.goto(BASE + '#/historial/nueva'); pg.wait_for_selector('#sport-grid'); pg.click('.sport-btn[data-sport="running"]'); pg.wait_for_selector('#m-paceSecPerKm')
            check('Texto de ayuda del ritmo con coma', '5,30' in pg.inner_text('#m-paceSecPerKm-hint'))
            pg.fill('#m-paceSecPerKm', '5,5')
            check('«5,5» es ambiguo: no válido', 'no válido' in pg.inner_text('#m-paceSecPerKm-hint').lower())
            pg.fill('#m-paceSecPerKm', '5,30'); pg.press('#m-paceSecPerKm', 'Tab')
            check('Al salir del campo, el ritmo se muestra como 5:30', pg.input_value('#m-paceSecPerKm') == '5:30')
            check('Los cálculos aparecen junto al campo del ritmo', pg.evaluate("!!document.querySelector('#derived').previousElementSibling.querySelector('#m-paceSecPerKm')"))
            check('Sin errores de JavaScript', not errors, errors)
            b.close()
    finally:
        srv.terminate(); shutil.rmtree(root, ignore_errors=True)
    failed = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(failed)}/{len(results)} pruebas superadas')
    sys.exit(1 if failed else 0)

if __name__ == '__main__':
    main()
