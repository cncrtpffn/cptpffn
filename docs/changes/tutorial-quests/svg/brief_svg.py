# Схемы для брифингов уроков (src/tutorial/dialogs/img/*.svg) в стиле схем учебника (manual.html):
# тот же силуэт лодки, классы и цвета светлой темы, стили внутри файла (SVG грузится через <img>).
# Запуск из корня проекта: python3 docs/changes/tutorial-quests/svg/brief_svg.py [имя …]
import math, sys, os

OUT = 'src/tutorial/dialogs/img'
C = dict(ink='#2c3440', soft='#5c6675', accent='#e9553b', sea='#7cc3e6', hull='#f4ead6', wood='#a8743f',
         sailc='#fffaf0', wind='#2f7fd1', force='#e9553b', line='#2c3440', true='#e08a1e', mark='#ffc93c', border='rgba(80,60,30,0.18)')
STYLE = f"""
text {{ font-family: Nunito, system-ui, -apple-system, 'Segoe UI', sans-serif; font-size: 15px; font-weight: 700; fill: {C['ink']}; }}
.soft {{ fill: {C['soft']}; font-weight: 600; font-size: 13px; }}
.b {{ font-weight: 800; }}
.w {{ fill: {C['true']}; font-weight: 800; }}
.num {{ fill: {C['accent']}; font-weight: 800; }}
.f {{ fill: {C['force']}; font-weight: 800; }}
.sea {{ fill: {C['sea']}; opacity: 0.35; }}
.hull {{ fill: {C['hull']}; stroke: {C['line']}; stroke-width: 1.5; }}
.sail {{ fill: {C['sailc']}; stroke: {C['line']}; stroke-width: 1.2; }}
.sail-top {{ fill: none; stroke: {C['line']}; stroke-width: 1.6; }}
.sail-luff {{ fill: none; stroke: {C['line']}; stroke-width: 1.4; stroke-dasharray: 3 2; }}
.spar {{ stroke: {C['wood']}; stroke-width: 5; stroke-linecap: round; }}
.spar.thin {{ stroke-width: 2.2; }}
.mast {{ fill: {C['wood']}; stroke: {C['line']}; stroke-width: 0.8; }}
.board {{ fill: {C['wood']}; stroke: {C['line']}; stroke-width: 1.2; }}
.crew {{ fill: {C['accent']}; }}
.crew-line {{ stroke: {C['accent']}; stroke-width: 4; stroke-linecap: round; }}
.rope {{ stroke: {C['soft']}; stroke-width: 1.2; fill: none; }}
.lead {{ stroke: {C['soft']}; stroke-width: 1; }}
.dp {{ stroke: {C['soft']}; stroke-width: 1; stroke-dasharray: 2 4; }}
.track {{ fill: none; stroke: {C['soft']}; stroke-width: 1.5; stroke-dasharray: 6 5; }}
.route {{ fill: none; stroke: {C['wind']}; stroke-width: 2; stroke-dasharray: 7 5; }}
.wind {{ stroke: {C['true']}; stroke-width: 3; stroke-linecap: round; marker-end: url(#ah-wind); }}
.force {{ stroke: {C['force']}; stroke-width: 3.5; stroke-linecap: round; marker-end: url(#ah-force); }}
.line {{ stroke: {C['soft']}; stroke-width: 2.5; stroke-linecap: round; marker-end: url(#ah-soft); }}
.turn {{ fill: none; stroke: {C['accent']}; stroke-width: 2.5; marker-end: url(#ah-accent); }}
.zone-dead {{ fill: {C['force']}; opacity: 0.22; }}
.mark {{ fill: {C['mark']}; stroke: #7a5a00; stroke-width: 1.5; }}
.ring {{ fill: none; stroke: {C['border']}; stroke-width: 1.5; }}
.gate {{ stroke: {C['soft']}; stroke-width: 1.5; stroke-dasharray: 4 4; }}
.mk-wind {{ fill: {C['true']}; }} .mk-force {{ fill: {C['force']}; }} .mk-soft {{ fill: {C['soft']}; }} .mk-accent {{ fill: {C['accent']}; }}
"""
DEFS = ''.join(f'<marker id="ah-{k}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="{s}" markerHeight="{s}" markerUnits="userSpaceOnUse" orient="auto">'
               f'<path d="M0,0 L10,5 L0,10 z" class="mk-{k}"/></marker>' for k, s in [('wind', 12), ('force', 13), ('soft', 11), ('accent', 11)])
HULL = 'M0,-20 C6,-17 9,-8 9,2 C9,10 8,16 7.5,20 L-7.5,20 C-8,16 -9,10 -9,2 C-9,-8 -6,-17 0,-20 Z'

def f(v): return f'{v:.1f}'.rstrip('0').rstrip('.')

def boat(x, y, hdg, boom=None, scale=1.4, crew=None, luff=False, reef=False):
    """Лодка сверху, как в учебнике: hdg — курс на схеме (0 — вверх, по часовой), boom — угол гика от ДП, ° (+ — к правому борту);
    crew — сторона экипажа (+1 правый, −1 левый борт); luff — парус полощет (гик по ДП)."""
    s = [f'<g transform="translate({f(x)},{f(y)}) rotate({f(hdg)}) scale({scale})">', f'<path d="{HULL}" class="hull"/>']
    if crew: s.append(f'<circle cx="{7 * crew}" cy="8" r="2.6" class="crew"/>')
    L = 24 if reef else 30
    if luff and boom is not None:
        # полощет при потравленном гике: парус волной вдоль гика (пунктир, как sail-luff учебника)
        bb = math.radians(boom)
        ex, ey = L * math.sin(bb), -14 + L * math.cos(bb)
        nx, ny = math.cos(bb), -math.sin(bb)
        pts = ['M0,-14']
        for k in range(1, 7):
            t = k / 6
            o = 0 if k == 6 else 5 * (1 if k % 2 else -1)
            pts.append(f'L{f(ex * t + nx * o)},{f(-14 + (ey + 14) * t + ny * o)}')
        s.append(f'<path d="{" ".join(pts)}" class="sail-luff" stroke-linejoin="round"/><line x1="0" y1="-14" x2="{f(ex)}" y2="{f(ey)}" class="spar thin"/>')
    elif luff:
        s.append('<path d="M0,-14 Q-4,-6.5 0,1 T0,16" class="sail-luff"/><line x1="0" y1="-14" x2="0" y2="16" class="spar thin"/>')
    else:
        b = math.radians(boom)
        ex, ey = L * math.sin(b), -14 + L * math.cos(b)
        mx, my = ex / 2, (-14 + ey) / 2
        k = 0.2 * L * (1 if boom >= 0 else -1)  # пузо паруса — под ветер, наружу от ДП
        nx, ny = math.cos(b), -math.sin(b)
        s.append(f'<path d="M0,-14 Q{f(mx + nx * k)},{f(my + ny * k)} {f(ex)},{f(ey)}" class="sail-top"/>'
                 f'<line x1="0" y1="-14" x2="{f(ex)}" y2="{f(ey)}" class="spar thin"/>')
    s.append('<circle cx="0" cy="-14" r="2.2" class="mast"/></g>')
    return ''.join(s)

def mark(x, y, r=7): return f'<circle cx="{f(x)}" cy="{f(y)}" r="{r}" class="mark"/>'
def text(x, y, s, anchor='start', cls='', size=None):
    st = f' style="font-size:{size}px"' if size else ''
    return f'<text x="{f(x)}" y="{f(y)}" text-anchor="{anchor}" class="{cls}"{st}>{s}</text>'
def line(x1, y1, x2, y2, cls): return f'<line x1="{f(x1)}" y1="{f(y1)}" x2="{f(x2)}" y2="{f(y2)}" class="{cls}"/>'
def wind(x, y, label='ветер', length=36):
    return line(x, y, x, y + length, 'wind') + text(x + 10, y + 16, label, cls='w')

def svg(w, h, label, body):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-label="{label}">'
            f'<style>{STYLE}</style><defs>{DEFS}</defs>{"".join(body)}</svg>\n')

# --- урок 5: треугольник. Ветер сверху (в игре — с востока: x игры → вверх, z → вправо) ---
def gybe_triangle():
    W, H = 600, 400
    def P(gx, gz): return 300 + gz * 2.9, 360 - (gx - 40) * 1.95  # знаки урока 5 → схема (поперёк ветра растянуто)
    L, Wm, X = P(40, 30), P(190, 30), P(115, -35)
    b = [wind(40, 12)]
    # лавировка: зигзаг галсами ±45° к верхнему знаку, обход слева
    zig = [(L[0], L[1] - 12), (L[0] - 46, L[1] - 58), (L[0] + 46, L[1] - 150), (L[0] - 20, L[1] - 216), (Wm[0] + 14, Wm[1] - 4)]
    b.append('<path d="M' + ' L'.join(f'{f(x)},{f(y)}' for x, y in zig) + f' Q{f(Wm[0] + 8)},{f(Wm[1] - 22)} {f(Wm[0] - 12)},{f(Wm[1] - 8)}" class="route"/>')
    # бакштаги: к боковому знаку и от него к нижнему
    b.append(f'<path d="M{f(Wm[0] - 12)},{f(Wm[1] - 8)} L{f(X[0] - 2)},{f(X[1] - 14)} Q{f(X[0] - 16)},{f(X[1] + 2)} {f(X[0] + 4)},{f(X[1] + 14)} L{f(L[0] - 12)},{f(L[1] + 2)}" class="route"/>')
    b += [mark(*L), mark(*Wm), mark(*X)]
    b.append(text(Wm[0] + 14, Wm[1] + 5, '<tspan class="num">1</tspan> верхний знак'))
    b.append(text(X[0] - 14, X[1] + 5, 'боковой знак <tspan class="num">2</tspan>', 'end'))
    b.append(text(L[0] + 14, L[1] + 5, '<tspan class="num">3</tspan> нижний знак'))
    # лодки: бейдевинд правого галса (вверх-влево), бакштаг правого галса, бакштаг левого галса
    b.append(boat(L[0] - 23, L[1] - 35, -45, boom=-12, crew=1))
    b.append(text(L[0] + 62, L[1] - 112, 'лавировка', 'start', 'b'))
    b.append(text(L[0] + 62, L[1] - 96, 'бейдевинд, оверштаги', 'start', 'soft'))
    m2 = ((Wm[0] + X[0]) / 2, (Wm[1] + X[1]) / 2 - 4)
    b.append(boat(m2[0], m2[1], 234, boom=-55, crew=1))
    b.append(text(m2[0] + 40, m2[1] - 36, 'бакштаг', 'start', 'b'))
    b.append(text(m2[0] + 40, m2[1] - 20, 'правого галса', 'start', 'soft'))
    b.append(text(X[0] - 16, X[1] - 18, 'фордевинд', 'end', 'f'))
    m3 = ((X[0] + L[0]) / 2, (X[1] + L[1]) / 2 + 4)
    b.append(boat(m3[0], m3[1], 126, boom=55, crew=-1))
    b.append(text(m3[0] - 30, m3[1] + 34, 'бакштаг', 'end', 'b'))
    b.append(text(m3[0] - 30, m3[1] + 50, 'левого галса', 'end', 'soft'))
    b.append(text(W - 10, H - 8, 'знаки оставляем слева', 'end', 'soft'))
    return svg(W, H, 'Треугольник: лавировка к верхнему знаку, бакштагом правого галса к боковому, фордевинд, бакштагом левого галса к нижнему', b)

# --- урок 6: настройка шкота на галфвинде. Ветер сверху, лодки идут вправо ---
def sheet_trim():
    W, H = 600, 260
    b = [wind(40, 12)]
    cols = [(110, 88, True, 'полощет', 'выберите шкот', ''), (300, 45, False, 'настроен', 'чуть выбран от полоскания', 'b'),
            (490, 12, False, 'перетянут', 'кренится и тормозит', '')]
    for x, boom, luff, title, sub, cls in cols:
        y = 120
        b.append(boat(x, y, 90, boom=boom, luff=luff, scale=1.8))
        b.append(text(x, 212, title, 'middle', 'b f' if title != 'настроен' else 'b'))
        b.append(text(x, 230, sub, 'middle', 'soft'))
    b.append(text(300, 252, 'травите до полоскания — и чуть выберите', 'middle', 'soft'))
    return svg(W, H, 'Галфвинд: парус полощет, настроен, перетянут', b)

# --- урок 7: вид с кормы, как схема #heel учебника. Ветер слева: слева наветренный борт ---
def stern_boat(cx, wl, heel, mast_h, crew_hike=True, scale=0.62):
    # корпус, шверт, мачта и парус в координатах схемы учебника (центр 240, ватерлиния 250), с креном heel° (вправо — под ветер)
    g = [f'<g transform="translate({f(cx)},{f(wl)}) scale({scale}) rotate({heel}) translate(-240,-250)">',
         '<path d="M160,228 L320,228 Q322,280 240,286 Q158,280 160,228 Z" class="hull"/>',
         '<path d="M234,284 L246,284 L244,360 L236,360 Z" class="board"/>',
         f'<line x1="240" y1="228" x2="240" y2="{228 - mast_h}" class="spar"/>',
         f'<path d="M238,210 L238,{228 - mast_h + 10} Q{238 + mast_h * 0.16},{f(228 - mast_h * 0.48)} 238,210 Z" class="sail"/>']
    if crew_hike: g.append('<circle cx="148" cy="210" r="11" class="crew"/><path d="M160,228 L150,216" class="crew-line"/>')
    g.append('</g>')
    return ''.join(g)

def balance_heel():
    W, H = 600, 330
    b = [f'<rect x="0" y="200" width="{W}" height="130" class="sea"/>']
    b.append(line(20, 70, 90, 70, 'wind') + text(20, 58, 'ветер', cls='w'))
    # слева — полный парус, крен большой; справа — риф, крен меньше
    b.append(stern_boat(160, 200, 24, 208))
    b.append(stern_boat(440, 200, 11, 150))
    b.append(text(160, 300, 'полный парус: сильный крен', 'middle', 'b'))
    b.append(text(160, 318, 'рулевой — на наветренном борту', 'middle', 'soft'))
    b.append(text(440, 300, 'риф: парус меньше, крен меньше', 'middle', 'b'))
    b.append(text(440, 318, 'в порыв ещё и травим шкот', 'middle', 'soft'))
    b.append(text(W - 10, 20, 'вид с кормы', 'end', 'soft'))
    return svg(W, H, 'Вид с кормы: с полным парусом лодка кренится сильно, с рифом — меньше; рулевой на наветренном борту', b)

# --- урок 8: снос со швертом поднятым и опущенным. Ветер сверху, обе лодки бейдевиндом левого галса, нос на буй ---
def board_drift():
    W, H = 600, 330
    b = [wind(300, 10)]
    hd = 45
    def pt(x, y, ang, d): return x + d * math.sin(math.radians(ang)), y - d * math.cos(math.radians(ang))
    for x0, drift, title, sub in [(80, 22, 'шверт поднят — сносит', 'нос на буй, а лодка ползёт боком'),
                                  (350, 3, 'шверт опущен', 'идёт туда, куда смотрит нос')]:
        y0 = 270
        bx, by = pt(x0, y0, hd, 210)
        b.append(line(x0, y0, bx, by, 'dp'))
        b.append(mark(bx, by))
        tx, ty = pt(x0, y0, hd + drift, 180)
        b.append(f'<path d="M{f(x0)},{f(y0)} L{f(tx)},{f(ty)}" class="route"/>')
        b.append(boat(x0 + 10, y0 - 10, hd, boom=14, scale=1.3, crew=-1))
        b.append(text(x0 + 70, 300, title, 'middle', 'b f' if drift > 10 else 'b'))
        b.append(text(x0 + 70, 318, sub, 'middle', 'soft'))
        if drift > 10: b.append(text(tx + 6, ty + 18, 'путь', 'start', 'soft'))
    b.append(text(W - 10, 20, 'вид сверху', 'end', 'soft'))
    return svg(W, H, 'Бейдевинд: со швертом поднятым лодку сносит боком мимо буя, с опущенным — идёт на буй', b)

# --- урок 9: схема гонки. Ветер сверху (в игре — с востока), знаки экзамена ---
def exam_course():
    W, H = 600, 420
    def P(gx, gz): return 300 + gz * 2.9, 300 - (gx - 40) * 1.5
    G1, G2, Wm, X = P(40, 5), P(40, 45), P(200, 25), P(120, -30)
    S = ((G1[0] + G2[0]) / 2, G1[1])
    b = [wind(40, 12)]
    b.append(line(*G1, *G2, 'gate'))
    zig = [(S[0] + 20, S[1] + 30), (S[0] + 12, S[1] - 4), (S[0] - 40, S[1] - 60), (S[0] + 40, S[1] - 150), (Wm[0] + 14, Wm[1] - 4)]
    b.append('<path d="M' + ' L'.join(f'{f(x)},{f(y)}' for x, y in zig) + f' Q{f(Wm[0] + 8)},{f(Wm[1] - 22)} {f(Wm[0] - 12)},{f(Wm[1] - 8)}" class="route"/>')
    b.append(f'<path d="M{f(Wm[0] - 12)},{f(Wm[1] - 8)} L{f(X[0] - 2)},{f(X[1] - 14)} Q{f(X[0] - 16)},{f(X[1] + 2)} {f(X[0] + 4)},{f(X[1] + 14)} L{f(S[0] - 10)},{f(S[1] + 34)}" class="route"/>')
    b += [mark(*G1), mark(*G2), mark(*Wm), mark(*X)]
    b.append(text(G2[0] + 14, G2[1] + 5, 'старт и финиш', 'start', 'b'))
    b.append(text(G2[0] + 14, G2[1] + 21, 'между двумя знаками', 'start', 'soft'))
    b.append(boat(S[0] + 30, S[1] + 40, 45, boom=-14, crew=1, scale=1.2))
    b.append(text(S[0] + 54, S[1] + 48, 'отсчёт 10 с,', 'start', 'soft'))
    b.append(text(S[0] + 54, S[1] + 64, 'старт по сигналу', 'start', 'soft'))
    b.append(text(Wm[0] + 14, Wm[1] + 5, '<tspan class="num">1</tspan> верхний знак'))
    b.append(text(Wm[0] + 14, Wm[1] + 21, 'дальше ветер окрепнет', 'start', 'f', 13))
    b.append(text(X[0] - 14, X[1] + 5, 'боковой знак <tspan class="num">2</tspan>', 'end'))
    b.append(text(X[0] - 14, X[1] + 21, 'фордевинд', 'end', 'soft'))
    b.append(text(S[0] + 52, S[1] - 110, 'лавировка', 'start', 'b'))
    m2 = ((Wm[0] + X[0]) / 2 - 20, (Wm[1] + X[1]) / 2 - 22)
    b.append(text(*m2, 'бакштаг', 'end', 'b'))
    m3 = ((X[0] + S[0]) / 2 - 24, (X[1] + S[1]) / 2 + 26)
    b.append(text(*m3, 'бакштаг на финиш', 'end', 'b'))
    b.append(text(W - 10, H - 8, 'знаки оставляем слева, касание — +10 с', 'end', 'soft'))
    return svg(W, H, 'Гонка: старт по сигналу между двумя знаками, лавировка к верхнему знаку, бакштаг к боковому, финиш через ту же линию', b)

SCHEMES = {'gybe-triangle': gybe_triangle, 'sheet-trim': sheet_trim, 'balance-heel': balance_heel, 'board-drift': board_drift,
           'exam-course': exam_course}

if __name__ == '__main__':
    for name in sys.argv[1:] or SCHEMES:
        with open(os.path.join(OUT, name + '.svg'), 'w') as fh: fh.write(SCHEMES[name]())
        print('ok', name)
