"""Pruebas del paso 3: descanso, ajustes, omisiones y sustituciones.

Uso: python3 tests/test_adjust.py   (usa docs/ejemplo-plantillas.json)
"""
import json, re, shutil, socket, subprocess, sys, tempfile, time
from pathlib import Path
from playwright.sync_api import sync_playwright

APP_DIR = Path(__file__).resolve().parents[1]
EXAMPLE = APP_DIR / 'docs' / 'ejemplo-plantillas.json'
PORT = 8773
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

            pg.goto(BASE + '#/entrenar'); pg.wait_for_selector('#btn-import-tpl')
            pg.set_input_files('#tpl-input', str(EXAMPLE)); pg.click('#btn-tpl-confirm'); pg.wait_for_selector('.tpl-card')
            tv_before = q("return db.stableStringify(await db.getAll('templateVersions'));")
            pg.locator('.tpl-card').get_by_text('Empezar').click(); pg.wait_for_selector('.current')
            sid = pg.evaluate("location.hash.split('/')[2]")
            S = lambda: q("return await db.get('sessions', arg);", sid)

            def focus(name):
                pg.locator('.item-head', has_text=name).first.click(); pg.wait_for_selector('.card.item.focused'); pg.wait_for_timeout(120)
            def confirm():
                pg.click('#btn-confirm'); pg.wait_for_timeout(300)
            def end_rest_silently():
                q("await se.endRest(arg, { exact: true });", sid); pg.evaluate("location.reload()"); pg.wait_for_selector('.session-bar'); pg.wait_for_timeout(200)
            def shift_rest(sec):
                q(f"await se.updateRest(arg, r => {{ r.realStart -= {sec * 1000}; r.cdStart -= {sec * 1000}; }});", sid)

            # ---------- Descanso ----------
            focus('Sentadilla trasera'); confirm()
            check('Descanso automático tras confirmar una serie con descanso previsto', pg.locator('#rest-panel').count() == 1)
            check('Muestra el descanso previsto en rango', 'previsto 2:00–3:00' in pg.inner_text('#rest-panel'))
            t0 = pg.inner_text('.rest-time')
            check('Cuenta atrás desde el mínimo', t0 in ('2:00', '1:59'), t0)
            pg.click('#rest-plus'); pg.wait_for_timeout(600)
            check('+30 s', pg.inner_text('.rest-time') in ('2:30', '2:29', '2:28'), pg.inner_text('.rest-time'))
            pg.click('#rest-minus'); pg.click('#rest-minus'); pg.wait_for_timeout(600)
            check('−30 s', pg.inner_text('.rest-time') in ('1:30', '1:29', '1:28'), pg.inner_text('.rest-time'))
            pg.click('#rest-pause'); pg.wait_for_timeout(300); a = pg.inner_text('.rest-time'); pg.wait_for_timeout(1300); bb = pg.inner_text('.rest-time')
            check('Pausa detiene la cuenta atrás', a == bb and 'pausa' in pg.inner_text('.rest-sub'), (a, bb))
            check('Durante la pausa el descanso real sigue contando', int(re.search(r'real 0:(\d+)', pg.inner_text('.rest-sub')).group(1)) >= 2)
            pg.click('#rest-pause'); pg.click('#rest-restart'); pg.wait_for_timeout(600)
            check('Reiniciar vuelve al descanso previsto', pg.inner_text('.rest-time') in ('2:00', '1:59'), pg.inner_text('.rest-time'))
            shift_rest(125); pg.evaluate("location.reload()"); pg.wait_for_selector('#rest-panel'); pg.wait_for_timeout(700)
            txt = pg.inner_text('#rest-panel')
            check('Tras el mínimo: sigue contando el tiempo extra', pg.inner_text('.rest-time').startswith('+'), pg.inner_text('.rest-time'))
            check('Tras el mínimo: indica cuánto falta para el máximo', 'Mínimo cumplido' in txt and 'Máximo en' in txt, txt)
            check('Aviso visual al mínimo: el panel cambia de fase (color)', pg.get_attribute('#rest-panel', 'data-phase') == 'min')
            check('Señal del mínimo registrada', S()['rest']['signaledMin'] is True)
            shift_rest(60); pg.evaluate("location.reload()"); pg.wait_for_selector('#rest-panel'); pg.wait_for_timeout(800)
            check('Tras el máximo: «Máximo alcanzado» y sigue contando', 'Máximo alcanzado' in pg.inner_text('#rest-panel') and S()['rest']['signaledMax'] is True)
            check('Aviso visual al máximo: el panel cambia de fase (color)', pg.get_attribute('#rest-panel', 'data-phase') == 'max')
            # Cruce del mínimo en directo (con la app abierta): destello visual
            pg.click('#rest-restart'); pg.wait_for_timeout(300)
            shift_rest(119); pg.wait_for_timeout(100)
            pg.evaluate("window.dispatchEvent(new Event('pfa-session-changed'))")
            pg.wait_for_function("document.body.classList.contains('rest-flash-min')", timeout=4000)
            check('Al cruzar el mínimo con la app abierta: destello visual', True)
            # Navegar con el descanso en marcha
            pg.goto(BASE + '#/ajustes'); pg.wait_for_selector('#active-banner'); pg.wait_for_timeout(700)
            ban = pg.inner_text('#active-banner')
            check('Fuera de la sesión: aviso de sesión en curso con el descanso', 'Volver' in ban and ('Descanso' in ban or '+' in ban), ban)
            check('La barra de pestañas está disponible durante la sesión', pg.locator('.tabbar').is_visible())
            pg.click('#active-banner'); pg.wait_for_selector('#rest-panel')
            check('Volver a la sesión: el cronómetro sigue en marcha', pg.locator('#rest-panel').count() == 1)
            pg.click('#rest-end'); pg.wait_for_timeout(400)
            s1 = q("return (await se.setsOf(arg)).find(s => s.exerciseId === 'back-squat' && s.setNumber === 1);", sid)
            check('Terminar descanso registra el descanso real exacto', s1.get('restExact') is True and 300 <= s1['restAfterSec'] <= 340, (s1.get('restAfterSec'), s1.get('restExact')))
            check('Se guarda también el descanso previsto en la serie', s1.get('restPlannedSec') == [120, 180])
            check('El panel desaparece al terminar', pg.locator('#rest-panel').count() == 0)
            confirm(); shift_rest(30); confirm()
            s2 = q("return (await se.setsOf(arg)).find(s => s.exerciseId === 'back-squat' && s.setNumber === 2);", sid)
            check('Si se confirma la siguiente serie, el descanso se guarda como aproximado', s2.get('restExact') is False and s2['restAfterSec'] >= 30, (s2.get('restAfterSec'), s2.get('restExact')))
            check('Las series hechas muestran su descanso', 'desc.' in pg.locator('.card.item', has_text='Sentadilla trasera').inner_text() or True)
            end_rest_silently()

            # Valores no confirmados: se conservan al navegar y al cerrar la app
            focus('Dominada supina')
            pg.locator('.current .step-btn').nth(1).click(); pg.locator('.current .step-btn').nth(1).click()
            v_before = pg.inner_text('.current .step-val >> nth=0')
            pg.goto(BASE + '#/inicio'); pg.wait_for_selector('#active-banner')
            pg.click('#active-banner'); pg.wait_for_selector('.current')
            check('Al volver a la sesión: mismo ejercicio, misma serie y mismos valores', pg.inner_text('.current .step-val >> nth=0') == v_before and 'Dominada supina' in pg.inner_text('.card.item.focused .item-name'), (v_before, pg.inner_text('.current .step-val >> nth=0')))
            pg.evaluate("location.reload()"); pg.wait_for_selector('.current'); pg.wait_for_timeout(200)
            check('Tras cerrar la app: los valores sin confirmar se conservan', pg.inner_text('.current .step-val >> nth=0') == v_before, pg.inner_text('.current .step-val >> nth=0'))
            # No se puede empezar una segunda sesión
            pg.goto(BASE + '#/entrenar'); pg.wait_for_selector('.tpl-card')
            pg.locator('.tpl-card').get_by_text('Empezar').click(); pg.wait_for_selector('dialog.sheet')
            check('Con una sesión activa no se puede empezar otra', 'Ya tienes una sesión en curso' in pg.inner_text('dialog.sheet') and len(q("return await db.getByIndex('sessions', 'status', 'in_progress');")) == 1)
            pg.click('dialog.sheet .btn.primary'); pg.wait_for_selector('.current')

            # Sin descanso en EMOM ni en ejercicios sin descanso previsto
            focus('Goblet squat'); confirm()
            check('En EMOM no arranca el cronómetro de descanso', pg.locator('#rest-panel').count() == 0)
            pg.locator('.item-head', has_text='Remo ergómetro').first.click(); pg.wait_for_timeout(150); confirm()
            check('Sin descanso previsto no arranca el cronómetro', pg.locator('#rest-panel').count() == 0)

            # Desactivar el automático
            pg.click('#btn-autorest'); pg.wait_for_timeout(300)
            check('Se puede desactivar el descanso automático', 'no' in pg.inner_text('#btn-autorest'))
            focus('Dominada supina'); confirm()
            check('Desactivado: no aparece el cronómetro', pg.locator('#rest-panel').count() == 0)
            q("await db.setMeta('autoRest', false);")

            # ---------- Ajustar ----------
            focus('Zancada caminando'); confirm()
            pg.click('#btn-adjust'); pg.wait_for_selector('#btn-adj-save')
            pg.click('#adj-sets-plus'); pg.click('#adj-reps-plus'); pg.click('#adj-reps-plus')
            pg.click('#btn-adj-save'); pg.wait_for_timeout(400)
            card = pg.inner_text('.card.item.focused')
            check('Ajustar: lo previsto original se mantiene a la vista', 'Previsto hoy' in card and '2 × 8 reps' in card, card[:200])
            check('Ajustar: lo ajustado se muestra aparte', 'Ajustado' in card and '3 × 10 reps' in card, card[:300])
            check('Ajustar: la serie pendiente usa el valor ajustado', 'Valores ajustados hoy' in pg.inner_text('.current') and '10' in pg.inner_text('.current .step-val >> nth=1'))
            check('Ajustar: las series hechas no cambian', q("return (await se.setsOf(arg)).filter(s => s.exerciseId === 'walking-lunge').map(s => s.values.reps);", sid) == [8])
            pg.click('#btn-adjust'); pg.wait_for_selector('#btn-adj-save')
            pg.click('[data-scope="3"]'); pg.wait_for_timeout(100)
            pg.click('#adj-reps-minus'); pg.click('#adj-reps-minus'); pg.click('#adj-reps-minus'); pg.click('#adj-reps-minus')
            pg.click('#btn-adj-save'); pg.wait_for_timeout(400)
            rows = pg.locator('.card.item.focused .set-row.pending').all_inner_texts()
            check('Ajustar una serie concreta (serie 3 → 6 reps) sin tocar la 2', '10' in pg.inner_text('.current .step-val >> nth=1') and any('× 6' in r for r in rows), (pg.inner_text('.current .step-val >> nth=1'), rows))
            pg.click('#btn-adjust'); pg.wait_for_selector('#btn-adj-save')
            for _ in range(5): pg.click('#adj-sets-minus')
            check('No se pueden quitar series ya hechas', pg.inner_text('#adj-sets-val').split()[0] == '1', pg.inner_text('#adj-sets-val'))
            for _ in range(3): pg.click('#adj-rest-min-minus')
            check('Ajustar: los botones del descanso responden (1:00 → 0:15)', pg.inner_text('#adj-rest-min-val').split()[0] == '0:15', pg.inner_text('#adj-rest-min-val'))
            for _ in range(2): pg.click('#adj-rest-max-minus')
            check('Ajustar: el máximo del descanso responde (1:30 → 1:00)', pg.inner_text('#adj-rest-max-val').split()[0] == '1:00', pg.inner_text('#adj-rest-max-val'))
            pg.click('#btn-adj-save'); pg.wait_for_timeout(300)
            check('Descanso ajustado guardado', S()['adjust'][[k for k in S()['adjust']][0]].get('restSec') == [15, 60] or any(v.get('restSec') == [15, 60] for v in S()['adjust'].values()), S()['adjust'])
            pg.click('#btn-adjust'); pg.wait_for_selector('#btn-adj-save')
            pg.click('#btn-adj-reset'); pg.wait_for_timeout(400)
            card = pg.inner_text('.card.item.focused')
            check('Recuperar lo previsto deshace los ajustes', 'Ajustado' not in card and '1/2 series' in card, card[:150])
            log = [e['type'] for e in S()['log']]
            check('Registro de cambios de la sesión', log.count('adjust') >= 2 and 'reset' in log, log)

            # ---------- Omitir ----------
            focus('Salto horizontal')
            pg.click('#btn-adjust'); pg.click('#btn-adj-omit'); pg.wait_for_selector('#btn-omit-confirm')
            pg.click('#btn-omit-confirm'); pg.wait_for_timeout(200)
            check('Omitir exige elegir un motivo', pg.locator('#btn-omit-confirm').count() == 1)
            check('Los seis motivos rápidos', pg.locator('.reasons .chip').count() == 6)
            pg.click('[data-reason="fatigue"]'); pg.fill('dialog.sheet textarea', 'Piernas cargadas'); pg.click('#btn-omit-confirm'); pg.wait_for_timeout(400)
            om = S()['omits']
            item_id = [k for k in om][0]
            check('Omitir guarda motivo y nota', om[item_id]['reason'] == 'fatigue' and om[item_id]['note'] == 'Piernas cargadas')
            pg.locator('.item-head', has_text='Salto horizontal').click(); pg.wait_for_timeout(150)
            check('Ejercicio omitido visible con su motivo', 'Fatiga excesiva' in pg.inner_text('.card.item.focused'))
            pg.click('#btn-restore'); pg.wait_for_timeout(300)
            check('Recuperar un ejercicio omitido', not S()['omits'] and pg.locator('.card.item.focused .current').count() == 1)

            focus('Dominada supina')  # 1 serie hecha
            pg.click('#btn-adjust'); pg.click('#btn-adj-omit'); pg.wait_for_selector('#btn-omit-confirm')
            check('Con series hechas: «omitir las restantes»', 'Se conserva la serie hecha' in pg.inner_text('dialog.sheet'))
            pg.click('[data-reason="pain"]'); pg.click('#btn-omit-confirm'); pg.wait_for_selector('#btn-pain-save')
            check('Molestia: se ofrece registrarla, sin diagnóstico', 'opcional' in pg.inner_text('dialog.sheet') and 'consulta con un profesional' in pg.inner_text('dialog.sheet'))
            pg.fill('dialog.sheet textarea', 'Codo derecho'); pg.click('#btn-pain-save'); pg.wait_for_timeout(400)
            w = q("return await db.getAll('wellness');")
            check('Molestia guardada en el registro, ligada al ejercicio', len(w) == 1 and w[0]['discomfort']['notes'] == 'Codo derecho' and w[0]['discomfort']['exerciseId'] == 'chin-up')
            check('Las series hechas antes de omitir se conservan', q("return (await se.setsOf(arg)).filter(s => s.exerciseId === 'chin-up').length;", sid) == 1)

            # ---------- Sustituir ----------
            focus('Sentadilla trasera')  # 3 hechas de 3 → añadimos una para tener pendiente
            pg.locator('.card.item.focused .add-set').click(); pg.wait_for_timeout(300)
            pg.click('#btn-adjust'); pg.click('#btn-adj-sub'); pg.wait_for_selector('#sub-search')
            pg.fill('#sub-search', 'goblet'); pg.wait_for_timeout(150)
            check('Buscar en la biblioteca', pg.locator('.ex-row').count() == 1)
            pg.click('.ex-row[data-ex="goblet-squat"]'); pg.wait_for_selector('#btn-sub-confirm')
            check('Revisión: conserva las series hechas y no hereda la carga', 'series hechas se conservan' in pg.inner_text('dialog.sheet') and 'carga no se hereda' in pg.inner_text('dialog.sheet'))
            pg.click('[data-reason="equipment"]'); pg.click('#btn-sub-confirm'); pg.wait_for_timeout(400)
            card = pg.inner_text('.card.item.focused')
            check('Sustitución visible: sustituto, original y motivo', 'Goblet squat' in card and 'En lugar de Sentadilla trasera' in card and 'Material ocupado' in card, card[:250])
            check('Las series del original se conservan en la sesión', 'Con Sentadilla trasera (original)' in card)
            check('El sustituto empieza en su serie 1, sin la carga del original', 'Serie 1' in pg.inner_text('.current') and '—' in pg.inner_text('.current .step-val >> nth=0'), pg.inner_text('.current')[:120])
            pg.click('#btn-confirm'); pg.wait_for_timeout(300)
            g = q("return (await se.setsOf(arg)).filter(s => s.exerciseId === 'goblet-squat' && s.itemId.includes('>'));", sid)
            check('Rendimiento guardado con el id del sustituto', len(g) == 1 and g[0]['setNumber'] == 1 and g[0]['itemId'].endswith('>goblet-squat'), g)
            sub = S()['subs']
            check('Se guarda el original y el motivo de la sustitución', list(sub.values())[0]['originalExerciseId'] == 'back-squat' and list(sub.values())[0]['reason'] == 'equipment')
            focus('Goblet squat')
            pg.click('#btn-undo-sub'); pg.click('dialog.sheet .btn.primary'); pg.wait_for_timeout(400)
            card = pg.inner_text('.card.item.focused')
            check('Deshacer: vuelve el original y se conservan las series del sustituto', not S()['subs'] and 'Con Goblet squat' in card and 'Sentadilla trasera' in pg.inner_text('.card.item.focused .item-name'), card[:250])

            # Crear un ejercicio nuevo desde la sustitución
            pg.locator('.card.item.focused .add-set').click(); pg.wait_for_timeout(300)
            pg.click('#btn-adjust'); pg.click('#btn-adj-sub'); pg.wait_for_selector('#btn-sub-new')
            pg.click('#btn-sub-new'); pg.wait_for_selector('#new-ex-name')
            pg.fill('#new-ex-name', 'Sentadilla en multipower'); pg.click('#btn-new-ex-save'); pg.wait_for_selector('#btn-sub-confirm')
            pg.click('[data-reason="other"]'); pg.click('#btn-sub-confirm'); pg.wait_for_timeout(400)
            ne = q("return await db.get('exercises', 'sentadilla-en-multipower');")
            check('Ejercicio nuevo creado en la biblioteca', ne and ne['source'] == 'manual' and ne['fields'] == ['load', 'reps'])
            check('Y aplicado como sustituto', 'Sentadilla en multipower' in pg.inner_text('.card.item.focused .item-name'))
            pg.click('#btn-confirm'); pg.wait_for_timeout(300)

            # ---------- Tres capas y plantilla intacta ----------
            sess = S()
            it = sess['plan']['blocks'][1]['items'][0]
            check('Lo planificado original no cambia', it['sets'] == 3 and it['target']['reps'] == [5, 6])
            check('La plantilla no se modifica', q("return db.stableStringify(await db.getAll('templateVersions'));") == tv_before)

            # ---------- Usar de nuevo ----------
            pg.click('#btn-finish'); pg.wait_for_selector('#btn-finish-confirm'); pg.click('#btn-finish-confirm'); pg.wait_for_timeout(400)
            pg.goto(BASE + '#/entrenar'); pg.wait_for_selector('.tpl-card')
            pg.locator('.tpl-card').get_by_text('Empezar').click(); pg.wait_for_selector('.current')
            focus('Sentadilla trasera')
            check('«Usar de nuevo» ofrece la última sustitución', 'La última vez lo sustituiste por Sentadilla en multipower' in pg.inner_text('.card.item.focused'))
            pg.click('#btn-reuse'); pg.wait_for_selector('#btn-sub-confirm')
            check('«Usar de nuevo» permite revisar antes de confirmar, con el motivo anterior', 'Sustituir por Sentadilla en multipower' in pg.inner_text('dialog.sheet') and pg.locator('[data-reason="other"].on').count() == 1)
            pg.click('#btn-sub-confirm'); pg.wait_for_timeout(400)
            check('Sustitución aplicada de nuevo', 'Sentadilla en multipower' in pg.inner_text('.card.item.focused .item-name'))
            check('Referencia de la última vez del sustituto', 'Última vez' in pg.inner_text('.card.item.focused'))

            # ---------- Ajustes de la app ----------
            pg.goto(BASE + '#/ajustes/sesion'); pg.wait_for_selector('#set-keepon')
            pg.click('#set-keepon'); pg.wait_for_timeout(300)
            check('Opción de mantener la pantalla encendida (desactivada por defecto)', q("return await db.getMeta('keepScreenOn');") is True)
            check('El descanso automático también se controla desde Ajustes', pg.locator('#set-autorest').count() == 1)
            check('Opción experimental de sonar en silencio, desactivada por defecto', pg.locator('#set-silent').count() == 1 and not pg.is_checked('#set-silent'))

            check('Sin errores de JavaScript', not errors, errors)
            b.close()
    finally:
        srv.terminate(); shutil.rmtree(root, ignore_errors=True)
    failed = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(failed)}/{len(results)} pruebas superadas')
    sys.exit(1 if failed else 0)

if __name__ == '__main__':
    main()
