LIME='#C6FF3A'; INK='#0B0D10'; INK2='#11140A'
F="font-family:'Barlow Condensed',sans-serif;font-weight:800"
football=lambda cx,cy,w,h,fill,stroke,sw: f'<path d="M{cx-w/2},{cy} Q{cx},{cy-h} {cx+w/2},{cy} Q{cx},{cy+h} {cx-w/2},{cy} Z" fill="{fill}" stroke="{stroke}" stroke-width="{sw}" stroke-linejoin="round"/>'

def A():  # Monogram
    return f'''<rect x="10" y="10" width="180" height="180" rx="40" fill="{LIME}"/>
<text x="100" y="134" text-anchor="middle" style="{F};font-size:104px;letter-spacing:-2px" fill="{INK2}">ST</text>'''

def B():  # Laces chart: football whose laces are a rising bar chart
    bars=''.join(f'<rect x="{70+i*17}" y="{112-h}" width="10" height="{h}" rx="2" fill="{INK2}"/>' for i,h in enumerate([14,22,31,42]))
    return f'''<rect x="10" y="10" width="180" height="180" rx="40" fill="{INK}"/>
<g transform="rotate(-28 100 100)">{football(100,100,150,78,LIME,'none',0)}
<path d="M44,88 Q49,100 44,112" fill="none" stroke="{INK2}" stroke-width="5" stroke-linecap="round"/><path d="M156,88 Q151,100 156,112" fill="none" stroke="{INK2}" stroke-width="5" stroke-linecap="round"/>
<line x1="62" y1="116" x2="140" y2="116" stroke="{INK2}" stroke-width="5" stroke-linecap="round"/>{bars}</g>'''

def C():  # Trendline ending in a football
    pts=[(38,150),(70,122),(96,134),(128,92),(150,104)]
    d='M'+' L'.join(f'{x},{y}' for x,y in pts)
    grid=''.join(f'<line x1="34" x2="166" y1="{y}" y2="{y}" stroke="#262C35" stroke-width="2"/>' for y in (60,100,140))
    return f'''<rect x="10" y="10" width="180" height="180" rx="40" fill="{INK}"/>{grid}
<path d="{d}" fill="none" stroke="{LIME}" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>
<g transform="rotate(-35 160 60)">{football(160,60,46,24,LIME,'none',0)}<line x1="150" y1="60" x2="170" y2="60" stroke="{INK2}" stroke-width="3"/>
<line x1="155" y1="55" x2="155" y2="65" stroke="{INK2}" stroke-width="2.5"/><line x1="160" y1="55" x2="160" y2="65" stroke="{INK2}" stroke-width="2.5"/><line x1="165" y1="55" x2="165" y2="65" stroke="{INK2}" stroke-width="2.5"/></g>'''

def D():  # Lens over a football
    return f'''<rect x="10" y="10" width="180" height="180" rx="40" fill="{LIME}"/>
<line x1="124" y1="124" x2="160" y2="160" stroke="{INK2}" stroke-width="17" stroke-linecap="round"/>
<circle cx="88" cy="88" r="50" fill="{LIME}" stroke="{INK2}" stroke-width="12"/>
<g transform="rotate(-30 88 88)">{football(88,88,62,32,INK2,'none',0)}
<line x1="74" y1="88" x2="102" y2="88" stroke="{LIME}" stroke-width="3.5" stroke-linecap="round"/>
{''.join(f'<line x1="{x}" y1="82" x2="{x}" y2="94" stroke="{LIME}" stroke-width="3" stroke-linecap="round"/>' for x in (79,86,93))}</g>'''

def E():  # Badge
    return f'''<circle cx="100" cy="100" r="92" fill="{INK}"/>
<circle cx="100" cy="100" r="86" fill="none" stroke="{LIME}" stroke-width="4"/>
<defs><path id="ring" d="M100,100 m-66,0 a66,66 0 1,1 132,0 a66,66 0 1,1 -132,0"/></defs>
<text style="{F};font-size:19px;letter-spacing:3.6px" fill="{LIME}"><textPath href="#ring" startOffset="0">SNAP THEORY · NFL BETTING RESEARCH · </textPath></text>
<circle cx="100" cy="100" r="46" fill="{LIME}"/>
<text x="100" y="121" text-anchor="middle" style="{F};font-size:58px;letter-spacing:-1px" fill="{INK2}">ST</text>'''

LOGOS=[('A','Monogram','The current "ST" mark, cleaned up. Simplest and most readable at tiny sizes.',A),
       ('B','Laces Chart','A football whose laces are a rising bar chart: football + data in one shape.',B),
       ('C','Trendline','A rising profit line that ends in a football. Says "results over time".',C),
       ('D','Research Lens','A magnifying glass over a football: "we investigate".',D),
       ('E','Badge','A round seal with "ST" and ring text. Classic sports-seal look. The ring text becomes unreadable when tiny.',E)]

def svg(fn,size): return f'<svg width="{size}" height="{size}" viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg">{fn()}</svg>'
cards=''.join(f'''<div class="card"><div class="row"><div class="dark">{svg(fn,190)}</div><div class="light">{svg(fn,190)}</div>
<div class="tiny"><div class="dark t">{svg(fn,48)}</div><div class="light t">{svg(fn,48)}</div><div class="feed">{svg(fn,40)}<span><b>Snap Theory</b> @snaptheory</span></div></div></div>
<h2><span>{k}</span> {name}</h2><p>{desc}</p></div>''' for k,name,desc,fn in LOGOS)
html=f'''<!doctype html><html><head><meta charset="utf-8"><link href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@700;800&family=Inter:wght@400;600&display=swap" rel="stylesheet">
<style>body{{margin:0;background:#15181d;color:#edf0f4;font-family:Inter,sans-serif;padding:28px;width:1240px}}
h1{{font-family:'Barlow Condensed';font-size:40px;text-transform:uppercase;margin:0 0 4px}} .sub{{color:#8a94a3;margin:0 0 20px}}
.grid{{display:grid;grid-template-columns:1fr 1fr;gap:18px}} .card{{background:#0b0d10;border:1px solid #262c35;border-radius:16px;padding:18px}}
.row{{display:flex;gap:14px;align-items:center}} .dark,.light{{border-radius:12px;padding:8px;display:grid;place-items:center}} .dark{{background:#0b0d10;border:1px solid #262c35}} .light{{background:#fff}}
.tiny{{display:flex;flex-direction:column;gap:8px}} .t{{padding:6px}} .feed{{display:flex;align-items:center;gap:6px;font-size:11px;color:#8a94a3}} .feed svg,.t svg{{border-radius:50%;overflow:hidden}} .feed b{{color:#edf0f4}}
h2{{font-family:'Barlow Condensed';font-size:26px;margin:12px 0 2px;text-transform:uppercase}} h2 span{{background:#C6FF3A;color:#11140a;border-radius:6px;padding:0 8px;margin-right:6px}} p{{margin:0;color:#b9c1cc;font-size:14px;line-height:1.45}}</style></head>
<body><h1>Snap Theory logo options</h1><p class="sub">Each shown on dark and light backgrounds, and at small size cropped to a circle, the way X shows profile photos.</p><div class="grid">{cards}</div></body></html>'''
open('/tmp/logos/sheet.html','w').write(html)
import json; json.dump({k:svg(fn,200) for k,_,_,fn in LOGOS}, open('/tmp/logos/svgs.json','w'))
