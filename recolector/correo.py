"""Correo de la mañana de Panorama.

Lee las noticias de la última pasada y los suscriptores de Supabase, y manda a cada uno un
correo con:
  1. El hilo imparcial: las noticias del día contadas por la izquierda y por la derecha.
  2. Tus medios con un toque contrario (si el perfil ya está calculado).
  3. Lo que un lado calla.
  4. Desmentidos de los verificadores.

Variables de entorno:
  PANORAMA_CLAVE  clave del boletín (select clave from pan_config)
  SMTP_USUARIO    cuenta que envía (por ejemplo, una de Gmail)
  SMTP_CLAVE      contraseña de aplicación de esa cuenta
  SMTP_SERVIDOR   por defecto smtp.gmail.com
  SMTP_PUERTO     por defecto 465
  PANORAMA_URL    dirección de la web

Prueba sin enviar nada:
  python recolector/correo.py --prueba vista.html [--perfil 4.2]
"""

from __future__ import annotations

import html
import json
import math
import os
import smtplib
import ssl
import sys
import urllib.request
from datetime import datetime, timezone
from email.message import EmailMessage
from email.utils import formataddr
from pathlib import Path
from zoneinfo import ZoneInfo

RAIZ = Path(__file__).resolve().parent.parent
NOTICIAS = RAIZ / "data" / "noticias.json"
SB = "https://jpuzbsffkxmlhkjrsrkj.supabase.co"
SB_KEY = ("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImpwdXpic2Zma3htbGhranJzcmtqIiwicm9sZSI6"
          "ImFub24iLCJpYXQiOjE3OTI5MjEyNjAsImV4cCI6MjEwODQ5NzI2MH0.3ze0FCX_rFgaDUlWovZW73BKXSPi65Ix219gIzyr5HE")
URL_APP = (os.environ.get("PANORAMA_URL") or "https://panorama-arkus0s-projects.vercel.app").rstrip("/")
PESO_BASE = {"espana": 1, "internacional": 1, "economia": 1, "sociedad": 0.9, "ciencia": 0.9, "cultura": 0.6}
DIAS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]
MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre",
         "noviembre", "diciembre"]
COLOR = {"izq": "#1f7a74", "cizq": "#6fb1a8", "centro": "#9c958a", "cder": "#d39a48", "der": "#a8620f",
         "verificador": "#6a5acd"}
AHORA = datetime.now(timezone.utc)


def rpc(funcion: str, cuerpo: dict):
    peticion = urllib.request.Request(
        f"{SB}/rest/v1/rpc/{funcion}", data=json.dumps(cuerpo).encode(), method="POST",
        headers={"apikey": SB_KEY, "Authorization": f"Bearer {SB_KEY}", "Content-Type": "application/json"})
    with urllib.request.urlopen(peticion, timeout=30) as r:
        texto = r.read().decode()
    return json.loads(texto) if texto else None


# ------------------------------------------------------------------ perfil (igual que en la web)

def calcular_perfil(datos: dict) -> float | None:
    suma = pesos = 0.0
    for v in (datos.get("votos") or {}).values():
        if v.get("escala") is None:
            continue
        if v.get("v", 0) > 0:
            suma += v["escala"]; pesos += 1
        else:
            suma += (11 - v["escala"]) * 0.6; pesos += 0.6
    for c in list((datos.get("clics") or {}).values())[-60:]:
        if c.get("escala") is not None:
            suma += c["escala"] * 0.25; pesos += 0.25
    for i in (datos.get("interes") or {}).values():
        if i.get("v", 0) > 0 and i.get("media") is not None and abs(i["media"] - 5.5) > 1:
            suma += i["media"] * 0.3; pesos += 0.3
    return suma / pesos if pesos >= 2.5 else None


def peso_tema(datos: dict, tema: str) -> float:
    if (datos.get("temasOff") or {}).get(tema):
        return 0
    w = PESO_BASE.get(tema, 0.8)
    for i in (datos.get("interes") or {}).values():
        if i.get("tema") == tema:
            w += 0.2 if i.get("v", 0) > 0 else -0.2
    return max(0.05, min(2.5, w))


# ------------------------------------------------------------------ selección

def horas(iso: str) -> float:
    return (AHORA - datetime.fromisoformat(iso)).total_seconds() / 3600


def lado(tramo: str) -> str:
    return "izquierda" if tramo in ("izq", "cizq") else "derecha" if tramo in ("cder", "der") else "centro"


def preparar(noticias: dict) -> list[dict]:
    medios = noticias["medios"]
    hs = []
    for h in noticias["historias"]:
        if horas(h["ultima"]) > 26:
            continue
        pbs = sorted(a.get("pb", 0) for a in h["articulos"])
        h["blandura"] = pbs[len(pbs) // 2] if pbs else 0
        h["lados"] = {"izquierda": 0, "centro": 0, "derecha": 0}
        for m in h["medios"]:
            if medios[m]["escala"] is not None:
                h["lados"][lado(medios[m]["tramo"])] += 1
        hs.append(h)
    return hs


def extremo(h: dict, medios: dict, lado_buscado: str) -> dict | None:
    candidatos = [a for a in h["articulos"] if medios[a["medio"]]["escala"] is not None
                  and lado(medios[a["medio"]]["tramo"]) == lado_buscado and a.get("amarillismo", 0) == 0]
    if not candidatos:
        return None
    clave = (lambda a: medios[a["medio"]]["escala"]) if lado_buscado == "izquierda" else (lambda a: -medios[a["medio"]]["escala"])
    return sorted(candidatos, key=clave)[0]


def seleccionar(noticias: dict, hs: list[dict], datos: dict, p: float | None) -> dict:
    medios = noticias["medios"]
    usadas: set[str] = set()

    def puntos(h):
        return peso_tema(datos, h["tema"]) * (1 + math.log2(h["n_medios"] + 1)) * math.exp(-horas(h["ultima"]) / 16) * (1 - 0.6 * h["blandura"])

    imparcial = [h for h in hs if h["lados"]["izquierda"] >= 1 and h["lados"]["derecha"] >= 1 and h["n_medios"] >= 4
                 and h["blandura"] < 0.5 and peso_tema(datos, h["tema"]) > 0]
    imparcial.sort(key=puntos, reverse=True)
    hilo = []
    for h in imparcial[:5]:
        usadas.add(h["id"])
        hilo.append({"h": h, "izq": extremo(h, medios, "izquierda"), "der": extremo(h, medios, "derecha")})

    contrario = []
    if p is not None:
        for h in sorted(hs, key=puntos, reverse=True):
            if h["id"] in usadas or h["n_medios"] < 2 or peso_tema(datos, h["tema"]) == 0:
                continue
            arts = [a for a in h["articulos"] if medios[a["medio"]]["escala"] is not None]
            cerca = min(arts, key=lambda a: abs(medios[a["medio"]]["escala"] - p), default=None)
            lejos = [a for a in arts if abs(medios[a["medio"]]["escala"] - p) >= 1.5 and a.get("amarillismo", 0) == 0]
            if cerca and abs(medios[cerca["medio"]]["escala"] - p) < 1.2 and lejos:
                lejos = max(lejos, key=lambda a: abs(medios[a["medio"]]["escala"] - p))
                contrario.append({"h": h, "cerca": cerca, "lejos": lejos})
                usadas.add(h["id"])
            if len(contrario) >= 3:
                break

    calla = {"derecha": [], "izquierda": []}
    for h in sorted(hs, key=puntos, reverse=True):
        if h.get("punto_ciego") and h["id"] not in usadas and len(calla[h["punto_ciego"]]) < 2:
            calla[h["punto_ciego"]].append(h)
            usadas.add(h["id"])

    desmentidos = []
    for h in hs:
        for a in h["articulos"]:
            if medios[a["medio"]]["escala"] is None and horas(a["fecha"]) < 30:
                desmentidos.append(a)
    desmentidos.sort(key=lambda a: a["fecha"], reverse=True)
    return {"hilo": hilo, "contrario": contrario, "calla": calla, "desmentidos": desmentidos[:4]}


# ------------------------------------------------------------------ correo

def e(t) -> str:
    return html.escape(str(t or ""))


def coma(x: float) -> str:
    return f"{x:.1f}".replace(".", ",")


def linea_medio(a: dict, medios: dict) -> str:
    m = medios[a["medio"]]
    color = COLOR.get(m["tramo"], "#9c958a")
    escala = f" · {'≈' if m.get('estimada') else ''}{coma(m['escala'])}" if m["escala"] is not None else ""
    return (f'<tr><td style="width:4px;background:{color};border-radius:2px"></td><td style="padding:4px 0 8px 10px">'
            f'<div style="font:12px/1.3 Arial,sans-serif;color:#5f6368"><b style="color:#1d1f22">{e(m["nombre"])}</b>{escala}</div>'
            f'<a href="{e(a["enlace"])}" style="font:600 15px/1.35 Georgia,serif;color:#1d1f22;text-decoration:none">{e(a["titulo"])}</a>'
            f"</td></tr>")


def bloque_historia(h: dict, noticias: dict, filas: list[dict]) -> str:
    temas = noticias["temas"]
    filas_html = "".join(linea_medio(a, noticias["medios"]) for a in filas if a)
    resumen = f'<p style="font:15px/1.5 Georgia,serif;color:#1d1f22;margin:6px 0 10px">{e(h.get("resumen"))}</p>' if h.get("resumen") else ""
    reparto = " · ".join(f"{n} de {k}" for k, n in h["lados"].items() if n)
    return (f'<div style="background:#fffdf9;border:1px solid #e3ddd3;border-radius:12px;padding:14px;margin:0 0 12px">'
            f'<div style="font:12px Arial,sans-serif;color:#5f6368"><b style="color:#1d1f22">{e(temas.get(h["tema"], ""))}</b> · {h["n_medios"]} medios ({reparto})</div>'
            f'<a href="{URL_APP}/#{e(h["id"])}" style="display:block;font:700 18px/1.3 Georgia,serif;color:#1d1f22;text-decoration:none;margin-top:4px">{e(h["titulo"])}</a>'
            f'{resumen}<table cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:0 4px;width:100%">{filas_html}</table>'
            f'<a href="{URL_APP}/#{e(h["id"])}" style="font:13px Arial,sans-serif;color:#5f6368">Comparar todos los titulares →</a></div>')


def seccion(titulo: str, explica: str, cuerpo: str) -> str:
    if not cuerpo:
        return ""
    return (f'<h2 style="font:700 13px Arial,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:#5f6368;margin:26px 0 4px">{titulo}</h2>'
            f'<p style="font:13.5px/1.4 Arial,sans-serif;color:#5f6368;margin:0 0 12px">{explica}</p>{cuerpo}')


def componer(noticias: dict, sel: dict, p: float | None, codigo: str) -> tuple[str, str, str]:
    hoy = datetime.now(ZoneInfo("Europe/Madrid"))
    fecha = f"{DIAS[hoy.weekday()]} {hoy.day} de {MESES[hoy.month - 1]}"
    medios = noticias["medios"]

    hilo = "".join(bloque_historia(x["h"], noticias, [x["izq"], x["der"]]) for x in sel["hilo"])
    contrario = "".join(bloque_historia(x["h"], noticias, [x["cerca"], x["lejos"]]) for x in sel["contrario"])
    calla = ""
    for lado_ausente, texto in (("derecha", "La derecha apenas lo cuenta"), ("izquierda", "La izquierda apenas lo cuenta")):
        for h in sel["calla"][lado_ausente]:
            calla += (f'<div style="margin:0 0 10px"><div style="font:600 12px Arial,sans-serif;color:#a8620f">{texto}</div>'
                      f'<a href="{URL_APP}/#{e(h["id"])}" style="font:600 16px/1.35 Georgia,serif;color:#1d1f22;text-decoration:none">{e(h["titulo"])}</a></div>')
    desmentidos = "".join(
        f'<table cellpadding="0" cellspacing="0" style="width:100%">{linea_medio(a, medios)}</table>' for a in sel["desmentidos"])

    if p is not None:
        texto_perfil = f"Tu perfil de lectura está en {coma(p)} (de 1, izquierda, a 10, derecha)."
        explica_contrario = "Noticias que cuentan tus medios cercanos, junto a cómo las cuenta uno alejado."
    else:
        texto_perfil = "Aún no tenemos tu perfil: vota algunos titulares en la web y el correo se ajustará a ti."
        explica_contrario = ""

    cuerpo = (
        '<div style="background:#f6f3ee;padding:18px 10px"><div style="max-width:620px;margin:0 auto">'
        f'<div style="font:700 26px Georgia,serif;color:#1d1f22">Panorama</div>'
        f'<div style="font:14px Arial,sans-serif;color:#5f6368;margin-bottom:6px">{fecha.capitalize()} · la misma noticia, todos los medios</div>'
        f'<p style="font:13.5px/1.4 Arial,sans-serif;color:#5f6368;margin:0">{e(texto_perfil)}</p>'
        + seccion("El hilo del día", "Lo más contado hoy, con un titular de cada lado.", hilo)
        + seccion("Tus medios y su contrario", explica_contrario, contrario)
        + seccion("Lo que un lado calla", "Noticias que cuentan varios medios de un lado y casi ninguno del otro.", calla)
        + seccion("Desmentidos", "De Maldita, Newtral y EFE Verifica.", desmentidos)
        + '<p style="font:12px/1.5 Arial,sans-serif;color:#5f6368;margin:28px 0 0">La posición de cada medio es la que le da la ciudadanía en el CIS '
          f'(estudio 3511, mayo de 2025). <a href="{URL_APP}" style="color:#5f6368">Abrir Panorama</a> · '
          f'<a href="{URL_APP}/?baja={e(codigo)}" style="color:#5f6368">Darme de baja</a></p>'
        "</div></div>")
    html_doc = f'<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head><body style="margin:0">{cuerpo}</body></html>'

    texto = [f"Panorama · {fecha}", texto_perfil, "", "EL HILO DEL DÍA"]
    for x in sel["hilo"]:
        texto.append(f"\n{x['h']['titulo']}\n{URL_APP}/#{x['h']['id']}")
        for a in (x["izq"], x["der"]):
            if a:
                texto.append(f"  {medios[a['medio']]['nombre']}: {a['titulo']}")
    if sel["contrario"]:
        texto.append("\nTUS MEDIOS Y SU CONTRARIO")
        for x in sel["contrario"]:
            texto.append(f"\n{x['h']['titulo']}")
            for a in (x["cerca"], x["lejos"]):
                texto.append(f"  {medios[a['medio']]['nombre']}: {a['titulo']}")
    if sel["desmentidos"]:
        texto.append("\nDESMENTIDOS")
        texto += [f"  {medios[a['medio']]['nombre']}: {a['titulo']} {a['enlace']}" for a in sel["desmentidos"]]
    texto.append(f"\nDarme de baja: {URL_APP}/?baja={codigo}")
    asunto = f"Panorama · {fecha}: " + (sel["hilo"][0]["h"]["titulo"][:70] if sel["hilo"] else "las noticias del día")
    return asunto, html_doc, "\n".join(texto)


def main() -> int:
    noticias = json.loads(NOTICIAS.read_text(encoding="utf-8"))
    hs = preparar(noticias)

    if "--prueba" in sys.argv:
        salida = sys.argv[sys.argv.index("--prueba") + 1]
        p = float(sys.argv[sys.argv.index("--perfil") + 1]) if "--perfil" in sys.argv else None
        sel = seleccionar(noticias, hs, {}, p)
        asunto, html_doc, texto = componer(noticias, sel, p, "codigo-de-prueba")
        Path(salida).write_text(html_doc, encoding="utf-8")
        print(asunto)
        print(texto[:1500])
        return 0

    clave = os.environ.get("PANORAMA_CLAVE")
    usuario, contrasena = os.environ.get("SMTP_USUARIO"), os.environ.get("SMTP_CLAVE")
    if not (clave and usuario and contrasena):
        print("Faltan PANORAMA_CLAVE, SMTP_USUARIO o SMTP_CLAVE: no se envía nada.")
        return 0
    suscriptores = rpc("pan_suscriptores", {"p_clave": clave}) or []
    print(f"{len(suscriptores)} suscriptores")
    if not suscriptores:
        return 0

    contexto = ssl.create_default_context()
    servidor = os.environ.get("SMTP_SERVIDOR", "smtp.gmail.com")
    puerto = int(os.environ.get("SMTP_PUERTO", "465"))
    enviados = 0
    with smtplib.SMTP_SSL(servidor, puerto, context=contexto, timeout=60) as smtp:
        smtp.login(usuario, contrasena)
        for s in suscriptores:
            datos = s.get("datos") or {}
            p = calcular_perfil(datos)
            sel = seleccionar(noticias, preparar(noticias), datos, p)
            asunto, html_doc, texto = componer(noticias, sel, p, s["codigo"])
            msg = EmailMessage()
            msg["Subject"] = asunto
            msg["From"] = formataddr(("Panorama", usuario))
            msg["To"] = s["correo"]
            msg["List-Unsubscribe"] = f"<{URL_APP}/?baja={s['codigo']}>"
            msg.set_content(texto)
            msg.add_alternative(html_doc, subtype="html")
            try:
                smtp.send_message(msg)
                enviados += 1
            except smtplib.SMTPException as error:
                print(f"  fallo con un destinatario: {error}")
    print(f"{enviados} correos enviados")
    return 0


if __name__ == "__main__":
    sys.exit(main())
