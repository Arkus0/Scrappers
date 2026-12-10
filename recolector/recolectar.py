"""Recolector de noticias para «Panorama».

Lee los RSS de los medios de medios.json, une la misma noticia contada por
distintos medios, asigna tema y nivel de amarillismo y escribe
data/noticias.json para la web. Pensado para ejecutarse cada hora en una
GitHub Action, pero funciona igual en local:

    pip install -r recolector/requirements.txt
    python recolector/recolectar.py
"""

from __future__ import annotations

import hashlib
import html
import json
import os
import re
import sys
import time
import unicodedata
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

import feedparser
import numpy as np

RAIZ = Path(__file__).resolve().parent.parent
MEDIOS = RAIZ / "recolector" / "medios.json"
SALIDA = RAIZ / "data" / "noticias.json"
ESTADO = RAIZ / "data" / "estado.json"

VENTANA_HORAS = 48          # cuánto tiempo se guardan los artículos
UMBRAL_DISTANCIA = 0.55     # distancia máxima para unir titulares (ajustado con titulares reales, dic. 2026)
PESO_PALABRAS = 0.30        # peso del parecido de palabras frente al de significado
MIN_ARTICULOS_FEED = 10     # por debajo, se completa con Google News si el medio lo tiene
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"
MODELO = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"

AHORA = datetime.now(timezone.utc)

# --------------------------------------------------------------------------
# Temas
# --------------------------------------------------------------------------

TEMAS = {
    "espana": "España",
    "internacional": "Internacional",
    "economia": "Economía",
    "sociedad": "Sociedad",
    "ciencia": "Ciencia y tecnología",
    "cultura": "Cultura",
}
# Temas que se usan para clasificar pero no se publican: no son noticias para comparar enfoques
TEMAS_DESCARTADOS = {"deportes", "gente"}
# Solo en estos temas tiene sentido hablar de «puntos ciegos» ideológicos
TEMAS_CIEGOS = {"espana", "internacional", "economia", "sociedad"}
PARECIDO_LADO_AUSENTE = 0.60  # si el otro lado tiene un titular así de parecido, no es punto ciego
BLANDURA_CIEGOS = 0.55  # los puntos ciegos solo se marcan en noticias claramente duras

# Primer o segundo tramo de la URL (o etiqueta del RSS) -> tema
SECCIONES = {
    "espana": "espana", "nacional": "espana", "politica": "espana", "elecciones": "espana",
    "tribunales": "espana", "justicia": "espana", "casa-real": "espana", "elecciones-generales": "espana",
    "internacional": "internacional", "mundo": "internacional", "america": "internacional",
    "europa": "internacional", "us": "internacional", "mexico": "internacional", "latinoamerica": "internacional",
    "economia": "economia", "mercados": "economia", "empresas": "economia", "vivienda": "economia",
    "empleo": "economia", "lainformacion": "economia", "dinero": "economia", "finanzas": "economia",
    "economia-y-negocios": "economia", "negocios": "economia", "inmobiliario": "economia",
    "sociedad": "sociedad", "sucesos": "sociedad", "educacion": "sociedad", "vida": "sociedad",
    "igualdad": "sociedad", "mujer": "sociedad", "clima-y-medio-ambiente": "ciencia",
    "medio-ambiente": "ciencia", "clima": "ciencia", "religion": "sociedad", "consumo": "sociedad",
    "ciencia": "ciencia", "salud": "ciencia", "tecnologia": "ciencia", "ciencia-y-salud": "ciencia",
    "tecnologia-y-ciencia": "ciencia", "ciencia-tecnologia": "ciencia", "medicina": "ciencia",
    "cultura": "cultura", "cine": "cultura", "cinemania": "cultura", "libros": "cultura",
    "musica": "cultura", "babelia": "cultura", "arte": "cultura", "toros": "cultura", "series": "cultura",
    "deportes": "deportes", "futbol": "deportes", "baloncesto": "deportes", "tenis": "deportes",
    "motor": "deportes", "formula-1": "deportes", "motociclismo": "deportes", "ciclismo": "deportes",
    "gente": "gente", "television": "gente", "icon": "gente", "estilo": "gente", "gastronomia": "gente",
    "viajes": "gente", "comer": "gente", "magazine": "gente", "famosos": "gente", "corazon": "gente",
    "loterias": "gente", "loteria": "gente", "horoscopo": "gente", "el-comidista": "gente",
}

OPINION = {"opinion", "opiniones", "editorial", "editoriales", "tribuna", "columnistas", "blogs",
           "firmas", "cartas-al-director", "el-blog", "ideas", "columnas", "la-tribuna", "analisis-opinion"}

# Secciones blandas: opinión, ocio, consejos, deportes, famosos... Se usan para entrenar el filtro
# y después se descartan.
BLANDAS = OPINION | {
    "gente", "television", "tele", "icon", "estilo", "smoda", "moda", "belleza", "gastronomia", "recetas",
    "viajes", "comer", "magazine", "famosos", "corazon", "celebrities", "loterias", "loteria", "horoscopo",
    "el-comidista", "cinemania", "cool", "curiosidades", "bienestar", "buenavida", "okgreen", "ok-vs-ko",
    "consumoclaro", "spin", "motor", "yodona", "play", "podcast", "podcasts", "programas", "salud",
    "vida-sana", "cuidate", "mascotas", "decoracion", "fueradeserie", "lifestyle", "tendencias", "planes",
    "ocio", "familia", "bebes", "mamas-papas", "deportes", "futbol", "baloncesto", "tenis", "formula-1",
    "motociclismo", "ciclismo", "tikitakas", "series", "videos", "video", "fotos", "fotogalerias",
}

# Secciones de noticias duras (ejemplos negativos del filtro). «nacional» y «noticias» no valen:
# algunos medios meten ahí de todo.
DURAS = {
    "espana", "politica", "elecciones", "tribunales", "justicia", "internacional", "mundo", "america",
    "europa", "economia", "mercados", "empresas", "vivienda", "empleo", "lainformacion", "sociedad",
    "sucesos", "educacion", "ciencia", "clima-y-medio-ambiente", "medio-ambiente", "tecnologia", "defensa",
    "union-europea", "elecciones-generales", "casa-real",
}

# Piezas de servicio y SEO que no son noticia aunque vengan en secciones serias
SERVICIO = re.compile("|".join([
    r"\btrucos?\b", r"\bconsejos para\b", r"\blos consejos de\b", r"\blo que (debes|tienes que|hay que) saber\b", r"\bas[íi] (puedes|podr[áa]s|es como)\b",
    r"\blos? mejores\b", r"\blas mejores\b", r"\brecetas?\b", r"\bhor[óo]scopo", r"\bdieta\b", r"\badelgaz",
    r"\bla psicolog[íi]a (explica|dice)\b", r"seg[úu]n (la psicolog[íi]a|la ciencia|un experto|una experta|los expertos)",
    r"\bel error (de|que)\b", r"\bcompara \d+ modelos\b", r"\bcupones?\b", r"desde [\d.,]+ ?€",
    r"\bloter[íi]a\b", r"\bel gordo\b", r"\bvillancicos?\b", r"\bm[áa]s elegantes\b", r"\bzod[íi]aco\b",
    r"\bmenstruaci", r"\b(resultados? (de la )?once|comprobar (n[úu]mero|bonoloto|primitiva|euromillones|loter[íi]a)|bonoloto|euromillones|la primitiva)\b",
    r"^\d{1,2}:\d{2} ?h ?\|", r"\|\s*(Mediod[íi]a COPE|La Linterna|Herrera en COPE|Hoy por hoy|La Ventana|Hora 25)\b", r"\bplanes (para|de) (este|el) (fin de semana|puente)\b", r"\bqu[ée] ver (hoy|este)\b",
    r"^[^,]{3,40}, (abogad[oa]|economista|mec[áa]nic[oa]|psic[óo]log[oa]|nutricionista|m[ée]dic[oa]|"
    r"expert[oa]|fontaner[oa]|asesor[a]? fiscal|gestor[a]?|dentista|veterinari[oa]|arquitect[oa]|ingenier[oa]|"
    r"enfermer[oa]|electricista|farmac[ée]utic[oa]|dermat[óo]log[oa]|cardi[óo]log[oa]|fisioterapeuta|"
    r"agente inmobiliario|tasador[a]?|camioner[oa]|jardiner[oa]|cociner[oa]|chef|inspector[a]? de hacienda)\b",
]), re.IGNORECASE)

# Secciones que no queremos: compras, publicidad y noticias locales
EXCLUIR = {
    "escaparate", "comprar", "compras", "ofertas", "seleccion", "guia-de-compras", "branded",
    "patrocinado", "publirreportaje", "participacion", "local", "farmacias", "loterias-y-sorteos",
    "andalucia", "aragon", "asturias", "baleares", "canarias", "cantabria", "castillayleon",
    "castilla-y-leon", "castillalamancha", "castilla-la-mancha", "cataluna", "catalunya",
    "comunitat-valenciana", "comunidad-valenciana", "cmadrid", "madrid", "euskadi", "pais-vasco",
    "extremadura", "galicia", "murcia", "region-de-murcia", "navarra", "la-rioja", "rioja", "ceuta",
    "melilla", "barcelona", "valencia", "sevilla", "malaga", "bilbao", "zaragoza", "alicante",
    "castellon", "girona", "tarragona", "lleida", "mallorca", "emisoras", "cupones", "descuentos",
    "comunidad-de-madrid", "andalucía", "asturias", "cantabria", "malaga", "cordoba", "granada", "almeria",
}

PALABRAS_TEMA = {
    "espana": ["gobierno", "congreso", "senado", "psoe", "pp ", "vox", "sumar", "podemos", "feijóo",
               "sánchez", "abascal", "ministr", "investidura", "elecciones", "diputad", "tribunal supremo",
               "fiscal", "juez", "audiencia nacional", "moncloa", "generalitat", "junta electoral"],
    "internacional": ["trump", "putin", "ucrania", "rusia", "israel", "gaza", "irán", "china", "eeuu",
                      "estados unidos", "otan", "unión europea", "bruselas", "macron", "venezuela", "onu"],
    "economia": ["ibex", "bolsa", "inflación", "ipc", "euros", "empresa", "banco", "paro", "empleo",
                 "salario", "pensiones", "hacienda", "impuesto", "vivienda", "alquiler", "precio"],
    "ciencia": ["científic", "estudio", "salud", "cáncer", "virus", "ia ", "inteligencia artificial",
                "nasa", "clima", "temperatura", "medicamento", "hospital"],
    "deportes": ["liga", "fútbol", "real madrid", "barça", "atlético", "champions", "partido", "gol",
                 "seleccion", "nba", "tenis", "alcaraz", "fórmula 1", "entrenador"],
    "cultura": ["película", "cine", "libro", "novela", "museo", "concierto", "festival", "premio",
                "escritor", "exposición"],
    "gente": ["lotería", "famos", "boda", "royal", "televisión", "presentador", "reality", "horóscopo"],
}

# --------------------------------------------------------------------------
# Amarillismo: señales en el titular. Cada coincidencia suma un punto.
# --------------------------------------------------------------------------

EXPRESIONES_AMARILLAS = [
    r"no te (lo )?creer[áa]s", r"lo que (pas[óo]|ocurri[óo]) despu[ée]s", r"te sorprender[áa]",
    r"\bbrutal\b", r"\bzasca\b", r"\bhumill", r"\bdestroza", r"\brevienta", r"\bestalla",
    r"\barrasa\b", r"\bsalvaje\b", r"\bdemoledor", r"\bbochorn", r"\bverg[üu]enza\b",
    r"\bpillad[oa]s?\b", r"\bfulmina", r"\bridícul", r"\batiza\b", r"\bse mofa", r"\bse burla",
    r"\bviral\b", r"incendia las redes", r"\blas redes (estallan|arden)", r"\bno da cr[ée]dito",
    r"\balucinante\b", r"\bincre[íi]ble\b", r"\bimpactante\b", r"\bpatético", r"\bridiculiza",
    r"\bdespedaza", r"\bdinamita\b", r"\bterremoto\b", r"\bbomba\b", r"\bescandal", r"\bpelotazo\b",
    r"\bsin piedad\b", r"\bdeja ret[ra]atad", r"\bretrata a\b", r"\bla cara de\b", r"\bsonrojante",
    r"\bnadie esperaba\b", r"\b(as[íi]|esto) es lo que\b", r"\bel motivo por el que\b",
    r"\bla raz[óo]n por la que\b", r"\bmenudo\b", r"\bojo\b", r"\batenci[óo]n\b",
]
PATRON_AMARILLO = re.compile("|".join(EXPRESIONES_AMARILLAS), re.IGNORECASE)
SIGLAS = re.compile(r"^[A-ZÁÉÍÓÚÑ0-9\-]{2,6}$")


def amarillismo(titulo: str) -> int:
    puntos = len(PATRON_AMARILLO.findall(titulo))
    if "!" in titulo or "¡" in titulo:
        puntos += 1
    gritos = [p for p in re.findall(r"[A-ZÁÉÍÓÚÑ]{4,}", titulo) if not SIGLAS.match(p)]
    if len(gritos) >= 2:
        puntos += 1
    if titulo.strip().endswith("?") and len(titulo) < 90:
        puntos += 1
    return puntos


# --------------------------------------------------------------------------
# Utilidades
# --------------------------------------------------------------------------

def sin_tildes(texto: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", texto) if unicodedata.category(c) != "Mn")


def limpiar_html(texto: str) -> str:
    texto = re.sub(r"<[^>]+>", " ", texto or "")
    texto = html.unescape(texto)
    return re.sub(r"\s+", " ", texto).strip()


def recortar(texto: str, maximo: int) -> str:
    if len(texto) <= maximo:
        return texto
    corte = texto[:maximo].rsplit(" ", 1)[0].rstrip(",;:.-–")
    return corte + "…"


def normalizar_titulo(titulo: str) -> str:
    return re.sub(r"[^a-z0-9 ]", "", sin_tildes(titulo.lower())).strip()


def ident(texto: str) -> str:
    return hashlib.sha1(texto.encode("utf-8")).hexdigest()[:12]


def fecha_de(entrada) -> datetime | None:
    for clave in ("published_parsed", "updated_parsed"):
        valor = entrada.get(clave)
        if valor:
            try:
                return datetime(*valor[:6], tzinfo=timezone.utc)
            except (TypeError, ValueError):
                pass
    for clave in ("published", "updated"):
        valor = entrada.get(clave)
        if valor:
            try:
                return parsedate_to_datetime(valor).astimezone(timezone.utc)
            except (TypeError, ValueError):
                pass
    return None


def descargar(url: str, intentos: int = 2) -> bytes:
    ultimo = None
    for intento in range(intentos):
        try:
            peticion = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "es-ES,es"})
            with urllib.request.urlopen(peticion, timeout=25) as respuesta:
                return respuesta.read()
        except Exception as error:  # noqa: BLE001 - registramos cualquier fallo de red
            ultimo = error
            time.sleep(4 * (intento + 1))
    raise ultimo


def tramos_url(enlace: str) -> list[str]:
    ruta = urllib.parse.urlparse(enlace).path.lower()
    return [t for t in ruta.split("/") if t][:3]


def clasificar_por_reglas(enlace: str, etiquetas: list[str], titulo: str) -> dict:
    """Mira las secciones de la URL y las etiquetas del RSS."""
    tramos = tramos_url(enlace)
    # En la URL solo miramos las secciones (no el último tramo, que es el titular)
    secciones = [t for t in tramos[:3] if not re.search(r"\d{4}|\.html?$|-.*-.*-", t)]
    claves = secciones + [sin_tildes(e.lower()).replace(" ", "-") for e in etiquetas[:3]]
    if any(c in EXCLUIR for c in secciones[:2]):
        return {"excluir": True}
    blanda = any(c in BLANDAS for c in claves) or bool(re.match(r"^(tribuna|opini[óo]n|editorial)\b", titulo, re.I))
    tema = next((SECCIONES[c] for c in claves if c in SECCIONES), None)
    dura = not blanda and any(c in DURAS for c in secciones[:2])
    return {"excluir": False, "tema": tema, "blanda": blanda, "dura": dura}


def tema_por_palabras(titulo: str) -> str | None:
    texto = " " + titulo.lower() + " "
    puntos = Counter()
    for tema, palabras in PALABRAS_TEMA.items():
        for palabra in palabras:
            if palabra in texto:
                puntos[tema] += 1
    return puntos.most_common(1)[0][0] if puntos else None


# --------------------------------------------------------------------------
# Recogida
# --------------------------------------------------------------------------

def leer_feed(medio: dict, url: str, google: bool = False) -> list[dict]:
    datos = descargar(url)
    feed = feedparser.parse(datos)
    articulos = []
    for entrada in feed.entries:
        titulo = limpiar_html(entrada.get("title", ""))
        enlace = entrada.get("link", "")
        if not titulo or not enlace:
            continue
        if google:
            # «Titular - Nombre del medio»
            titulo = re.sub(r"\s+[-–|]\s+[^-–|]{2,40}$", "", titulo).strip()
            resumen = ""
            fuente = (entrada.get("source") or {}).get("href", "")
            etiquetas = []
        else:
            resumen = recortar(limpiar_html(entrada.get("summary", "")), 260)
            fuente = ""
            etiquetas = [t.get("term", "") for t in entrada.get("tags", []) if t.get("term")]
        fecha = fecha_de(entrada)
        reglas = clasificar_por_reglas(enlace, etiquetas, titulo)
        if reglas["excluir"]:
            continue
        articulos.append({
            "id": ident(enlace),  # en los de Google News, el id sale del enlace de Google y no cambia al resolverlo
            "medio": medio["id"],
            "titulo": titulo,
            "resumen": resumen if resumen != titulo else "",
            "enlace": enlace,
            "fecha": (fecha or AHORA).isoformat(timespec="minutes"),
            "tema_regla": reglas["tema"],
            "amarillismo": amarillismo(titulo),
            "via": "google" if google else "rss",
            "gn": enlace if google else None,
            "_fuente": fuente,
            "_etiquetas": etiquetas[:3],
        })
    return articulos


def recoger_medio(medio: dict) -> tuple[list[dict], dict]:
    estado = {"medio": medio["id"], "feeds": []}
    articulos: list[dict] = []
    for url in medio.get("feeds", []):
        try:
            nuevos = leer_feed(medio, url)
            estado["feeds"].append({"url": url, "ok": True, "articulos": len(nuevos)})
            articulos += nuevos
        except Exception as error:  # noqa: BLE001
            estado["feeds"].append({"url": url, "ok": False, "error": f"{type(error).__name__}: {error}"[:160]})
    return articulos, estado


def recoger_google(medio: dict, estado: dict) -> list[dict]:
    consulta = urllib.parse.quote_plus(medio["google_news"] + " when:1d")
    url = f"https://news.google.com/rss/search?q={consulta}&hl=es&gl=ES&ceid=ES:es"
    try:
        nuevos = leer_feed(medio, url, google=True)
        estado["feeds"].append({"url": url, "ok": True, "articulos": len(nuevos), "google_news": True})
        return nuevos
    except Exception as error:  # noqa: BLE001
        estado["feeds"].append({"url": url, "ok": False, "google_news": True,
                                "error": f"{type(error).__name__}: {error}"[:160]})
        return []


def deduplicar(articulos: list[dict]) -> list[dict]:
    vistos_enlace, vistos_titulo, unicos = set(), set(), []
    for a in sorted(articulos, key=lambda x: x["via"] != "rss"):  # preferimos el RSS propio
        clave_titulo = (a["medio"], normalizar_titulo(a["titulo"]))
        if a["enlace"] in vistos_enlace or clave_titulo in vistos_titulo:
            continue
        vistos_enlace.add(a["enlace"])
        vistos_titulo.add(clave_titulo)
        unicos.append(a)
    return unicos


def cargar_anteriores() -> list[dict]:
    if not SALIDA.exists():
        return []
    try:
        previo = json.loads(SALIDA.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return []
    articulos = []
    for historia in previo.get("historias", []):
        for a in historia.get("articulos", []):
            a = dict(a)
            a.pop("opinion", None)
            a.setdefault("tema_regla", None)
            a.setdefault("via", "rss")
            articulos.append(a)
    return articulos


# --------------------------------------------------------------------------
# Agrupación
# --------------------------------------------------------------------------

def vectores(textos: list[str]) -> np.ndarray:
    from fastembed import TextEmbedding

    cache = RAIZ / ".cache_modelo"
    modelo = TextEmbedding(MODELO, cache_dir=str(cache))
    matriz = np.array(list(modelo.embed(textos, batch_size=64)), dtype=np.float32)
    matriz /= np.linalg.norm(matriz, axis=1, keepdims=True) + 1e-9
    return matriz


VACIAS = set(sin_tildes(p) for p in (
    "el la los las un una unos unas de del al a en y o u que se su sus por para con sin sobre tras entre ante "
    "bajo desde hasta como más mas menos muy ya no si sí lo le les me te nos este esta estos estas ese esa eso "
    "esto es son ha han hay ser será fue era tiene tienen dice dicen asegura afirma pide qué cómo cuándo quién "
    "así otro otra todo todos toda todas hoy ayer mañana año años día días durante pero aunque cuando donde porque "
    "directo última hora claves").split())


def palabras(texto: str) -> list[str]:
    return [p for p in re.findall(r"[a-z0-9ñ]{3,}", sin_tildes(texto.lower())) if p not in VACIAS]


def agrupar(matriz: np.ndarray, textos: list[str]) -> np.ndarray:
    """Une titulares de la misma noticia.

    Mezcla el parecido de significado (embeddings) con el de palabras concretas
    (TF-IDF): dos titulares del mismo hecho suelen compartir nombres y cifras,
    mientras que dos noticias del mismo tema general no.
    """
    from sklearn.cluster import AgglomerativeClustering
    from sklearn.feature_extraction.text import TfidfVectorizer

    if len(matriz) < 2:
        return np.zeros(len(matriz), dtype=int)
    tfidf = TfidfVectorizer(tokenizer=palabras, lowercase=False, sublinear_tf=True, token_pattern=None)
    t = tfidf.fit_transform(textos)
    parecido = (1 - PESO_PALABRAS) * (matriz @ matriz.T) + PESO_PALABRAS * (t @ t.T).toarray()
    distancia = np.clip(1 - parecido, 0, 2)
    modelo = AgglomerativeClustering(n_clusters=None, metric="precomputed", linkage="average",
                                     distance_threshold=UMBRAL_DISTANCIA)
    etiquetas = modelo.fit_predict(distancia)
    return refinar_grupos(etiquetas, matriz, parecido, textos)


# Nombres que salen en demasiadas noticias como para decir que dos titulares hablan de lo mismo
GENERICOS = {sin_tildes(p.lower()) for p in (
    "Sánchez Pedro Feijóo Alberto Núñez PP PSOE Vox Sumar Podemos Gobierno España Congreso Abascal "
    "Moncloa Madrid Europa UE EEUU Trump Junts Generalitat Estado Ejecutivo Senado Unión Europea").split()}


def anclas(titulos: list[str], minimo: float) -> set[str]:
    """Nombres propios concretos que comparten al menos `minimo` de los titulares."""
    cuenta = Counter()
    for t in titulos:
        nombres = {sin_tildes(w.lower()) for w in re.findall(r"\b[A-ZÁÉÍÓÚÑ][\wáéíóúñü]{3,}", t)}
        cuenta.update(n for n in nombres if n not in GENERICOS and n not in VACIAS)
    return {w for w, n in cuenta.items() if n >= max(2, minimo * len(titulos))}


def refinar_grupos(etiquetas, matriz, parecido, textos) -> np.ndarray:
    """Segunda pasada: parte los grupos flojos sin un nombre común y une los que se partieron."""
    from sklearn.cluster import AgglomerativeClustering

    grupos = defaultdict(list)
    for i, g in enumerate(etiquetas):
        grupos[int(g)].append(i)
    titulos = [t.split(". ")[0] for t in textos]

    # 1. partir: grupos de 4 o más, poco parecidos entre sí y sin ningún nombre concreto en común
    nuevos = []
    for indices in grupos.values():
        n = len(indices)
        if n >= 4:
            sub = parecido[np.ix_(indices, indices)]
            cohesion = (sub.sum() - n) / (n * n - n)
            if cohesion < 0.51 and not anclas([titulos[i] for i in indices], 0.5):
                partes = AgglomerativeClustering(n_clusters=None, metric="precomputed", linkage="average",
                                                 distance_threshold=0.42).fit_predict(np.clip(1 - sub, 0, 2))
                trozos = defaultdict(list)
                for j, l in enumerate(partes):
                    trozos[int(l)].append(indices[j])
                nuevos.extend(trozos.values())
                continue
        nuevos.append(indices)

    # 2. unir: grupos muy parecidos que comparten dos o más nombres concretos
    centros = np.array([matriz[g].mean(axis=0) for g in nuevos])
    centros /= np.linalg.norm(centros, axis=1, keepdims=True) + 1e-9
    firmas = [anclas([titulos[i] for i in g], 0.4) for g in nuevos]
    padre = list(range(len(nuevos)))

    def raiz(k):
        while padre[k] != k:
            padre[k] = padre[padre[k]]
            k = padre[k]
        return k

    tam = [len(g) for g in nuevos]
    cercania = centros @ centros.T
    pares = [(cercania[a, b], a, b) for a in range(len(nuevos)) for b in range(a + 1, len(nuevos))
             if cercania[a, b] >= 0.74 and len(firmas[a] & firmas[b]) >= 2]
    for _, a, b in sorted(pares, reverse=True):
        ra, rb = raiz(a), raiz(b)
        if ra != rb and tam[ra] + tam[rb] <= 25:
            padre[rb] = ra
            tam[ra] += tam[rb]

    resultado = np.zeros(len(etiquetas), dtype=int)
    for k, g in enumerate(nuevos):
        for i in g:
            resultado[i] = raiz(k)
    return resultado


def completar_temas(articulos: list[dict], matriz: np.ndarray) -> None:
    conocidos = [i for i, a in enumerate(articulos) if a.get("tema_regla")]
    if conocidos:
        base = matriz[conocidos]
    for i, a in enumerate(articulos):
        if a.get("tema_regla"):
            a["tema"] = a["tema_regla"]
            continue
        tema = None
        if conocidos:
            sim = base @ matriz[i]
            mejores = np.argsort(-sim)[:7]
            votos = Counter()
            for j in mejores:
                if sim[j] > 0.35:
                    votos[articulos[conocidos[j]]["tema_regla"]] += float(sim[j])
            if votos:
                tema = votos.most_common(1)[0][0]
        a["tema"] = tema or tema_por_palabras(a["titulo"]) or "sociedad"


def rasgos(a: dict) -> list[float]:
    t = a["titulo"]
    return [len(t.split()) <= 6, ":" in t, '"' in t or "«" in t, bool(re.search(r"\d", t)), t.strip().endswith("?")]


def filtrar_blandas(articulos: list[dict], matriz: np.ndarray, verificadores: set[str]) -> tuple[list[int], Counter, list]:
    """Decide qué artículos se quedan: noticias, no opinión ni piezas blandas.

    1. Reglas: secciones blandas (opinión, ocio, consejos, deportes...) y titulares de servicio.
    2. Un clasificador que se entrena en cada pasada con los artículos cuya sección es clara
       (dura o blanda) y se aplica a los que no la tienen (Google News, secciones genéricas).
    """
    from sklearn.linear_model import LogisticRegression

    reglas = [clasificar_por_reglas(a["enlace"], a.get("_etiquetas", []), a["titulo"]) for a in articulos]
    X = np.hstack([matriz, np.array([rasgos(a) for a in articulos], dtype=np.float32)])
    y_idx = [i for i, r in enumerate(reglas) if not r["excluir"] and (r["blanda"] or r["dura"])]
    y = np.array([1 if reglas[i]["blanda"] else 0 for i in y_idx])
    prob = np.zeros(len(articulos))
    if len(y) and y.sum() >= 40 and (len(y) - y.sum()) >= 40:
        modelo = LogisticRegression(max_iter=2000, C=2.0, class_weight="balanced")
        modelo.fit(X[y_idx], y)
        prob = modelo.predict_proba(X)[:, 1]

    quedan, motivos, lista = [], Counter(), []
    for i, (a, r) in enumerate(zip(articulos, reglas)):
        antes = sum(motivos.values())
        if a["medio"] in verificadores:
            quedan.append(i)
            continue
        if r["excluir"]:
            motivos["local o compras"] += 1
        elif r["blanda"]:
            motivos["sección de opinión u ocio"] += 1
        elif SERVICIO.search(a["titulo"]):
            motivos["pieza de servicio"] += 1
        elif a.get("tema_regla") in TEMAS_DESCARTADOS or (
                a.get("tema") in TEMAS_DESCARTADOS and (prob[i] > 0.75 or tema_por_palabras(a["titulo"]) in TEMAS_DESCARTADOS)):
            motivos["deportes o gente"] += 1
        elif prob[i] > (0.95 if r["dura"] else 0.90):
            motivos["parece opinión u ocio"] += 1
        else:
            a["pb"] = round(float(prob[i]), 2)   # probabilidad de ser opinión u ocio
            if a.get("tema") in TEMAS_DESCARTADOS:
                # el vecino más parecido era de ocio o deportes, pero esto parece noticia
                palabras_tema = tema_por_palabras(a["titulo"])
                a["tema"] = palabras_tema if palabras_tema in TEMAS else "sociedad"
            quedan.append(i)
        if sum(motivos.values()) > antes and not r["excluir"]:
            lista.append({"medio": a["medio"], "titulo": a["titulo"], "p": round(float(prob[i]), 2),
                          "motivo": ("seccion" if r["blanda"] else "servicio" if SERVICIO.search(a["titulo"])
                                     else "tema" if (a.get("tema_regla") in TEMAS_DESCARTADOS or a.get("tema") in TEMAS_DESCARTADOS)
                                     else "clasificador")})
    return quedan, motivos, lista


def tramo_de(escala: float, tramos: list[dict]) -> str:
    for t in tramos:
        if escala <= t["hasta"]:
            return t["id"]
    return tramos[-1]["id"]


def construir_historias(articulos, matriz, etiquetas, medios, tramos, descartados=None, matriz_descartados=None):
    grupos = defaultdict(list)
    for i, g in enumerate(etiquetas):
        grupos[int(g)].append(i)

    def escala(m):
        return medios[m].get("escala")

    izquierda_idx = [i for i, a in enumerate(articulos) if escala(a["medio"]) is not None and escala(a["medio"]) < 5]
    derecha_idx = [i for i, a in enumerate(articulos) if escala(a["medio"]) is not None and escala(a["medio"]) > 6]
    def del_cis(m):  # los de posición estimada no cuentan para los puntos ciegos
        return escala(m) is not None and not medios[m].get("estimada")

    izquierda_total = sum(1 for m in medios if del_cis(m) and escala(m) < 5)
    derecha_total = sum(1 for m in medios if del_cis(m) and escala(m) > 6)
    historias = []
    for indices in grupos.values():
        arts = [articulos[i] for i in indices]
        centro = matriz[indices].mean(axis=0)
        cercania = matriz[indices] @ centro
        # titular representativo: el más cercano al centro, penalizando verificadores y amarillismo
        orden = sorted(range(len(indices)), key=lambda k: (escala(arts[k]["medio"]) is None, arts[k].get("pb", 0) > 0.5,
                                                          arts[k]["amarillismo"] > 0, -cercania[k]))
        principal = arts[orden[0]]
        verificadores = sorted({a["medio"] for a in arts if escala(a["medio"]) is None})

        medios_en = sorted({a["medio"] for a in arts if escala(a["medio"]) is not None}, key=escala)
        cobertura = Counter(tramo_de(medios[m]["escala"], tramos) for m in medios_en)
        izq = sum(1 for m in medios_en if del_cis(m) and medios[m]["escala"] < 5)
        der = sum(1 for m in medios_en if del_cis(m) and medios[m]["escala"] > 6)
        temas = Counter()
        for a in arts:
            temas[a["tema"]] += 2 if a.get("tema_regla") else 1
        tema = temas.most_common(1)[0][0]

        # cohesión: parecido medio entre titulares (alto = mismo hecho; bajo = mismo tema general)
        n = len(indices)
        if n >= 2:
            sim = matriz[indices] @ matriz[indices].T
            cohesion = float((sim.sum() - n) / (n * n - n))
        else:
            cohesion = 1.0

        blandura = float(np.median([a.get("pb", 0) for a in arts]))
        punto_ciego = None
        if tema in TEMAS_CIEGOS and blandura < BLANDURA_CIEGOS:
            if (izq >= 3 and der == 0) or (izq >= 5 and der <= 1):
                punto_ciego = "derecha"      # la derecha apenas lo cuenta
            elif (der >= 3 and izq == 0) or (der >= 5 and izq <= 1):
                punto_ciego = "izquierda"    # la izquierda apenas lo cuenta
        if punto_ciego:
            # ¿El lado ausente lo ha contado en otra agrupación, o en una sección que descartamos
            # (deportes, opinión...)? Entonces no es que lo calle.
            c = centro / (np.linalg.norm(centro) + 1e-9)
            lado = derecha_idx if punto_ciego == "derecha" else izquierda_idx
            dentro = set(indices)
            fuera = [j for j in lado if j not in dentro]
            parecido = float((matriz[fuera] @ c).max()) if fuera else 0.0
            if descartados and matriz_descartados is not None and len(matriz_descartados):
                del_lado = [k for k, a in enumerate(descartados) if escala(a["medio"]) is not None and
                            (escala(a["medio"]) > 6 if punto_ciego == "derecha" else escala(a["medio"]) < 5)]
                if del_lado:
                    parecido = max(parecido, float((matriz_descartados[del_lado] @ c).max()))
            if parecido >= PARECIDO_LADO_AUSENTE:
                punto_ciego = None
        fechas = sorted(a["fecha"] for a in arts)
        historias.append({
            "id": ident(min(a["enlace"] for a in arts)),
            "titulo": principal["titulo"],
            "resumen": principal.get("resumen", ""),
            "tema": tema,
            "primera": fechas[0],
            "ultima": fechas[-1],
            "n_medios": len(medios_en),
            "medios": medios_en,
            "cobertura": {t["id"]: cobertura.get(t["id"], 0) for t in tramos},
            "izquierda": izq,
            "derecha": der,
            "punto_ciego": punto_ciego,
            "cohesion": round(cohesion, 2),
            "verificadores": verificadores,
            "articulos": [
                {k: v for k, v in a.items() if not k.startswith("_")}
                for a in sorted(arts, key=lambda a: (escala(a["medio"]) if escala(a["medio"]) is not None else 99,
                                                     a["fecha"]))
            ],
        })
    historias.sort(key=lambda h: (h["n_medios"] >= 2, h["ultima"]), reverse=True)
    return historias, izquierda_total, derecha_total


# --------------------------------------------------------------------------
# Enlaces de Google News → enlace directo al medio
# --------------------------------------------------------------------------

MAX_RESOLVER = int(os.environ.get("PANORAMA_MAX_RESOLVER", "150"))  # enlaces nuevos de Google News por pasada (~1,5 s cada uno)


def resolver_google(articulos: list[dict], cache: dict[str, str]) -> tuple[list[dict], dict]:
    """Cambia los enlaces de Google News por el del medio (con caché entre pasadas).

    Con el enlace real se ven también las secciones (opinión, deportes...) de esos medios.
    """
    pendientes = [a for a in articulos if a.get("gn") and "news.google.com" in a["enlace"]]
    for a in pendientes:
        if a["gn"] in cache:
            a["enlace"] = cache[a["gn"]]
    nuevos = [a for a in pendientes if "news.google.com" in a["enlace"]]
    nuevos.sort(key=lambda a: a["fecha"], reverse=True)
    resueltos = fallidos = 0
    if nuevos:
        try:
            from googlenewsdecoder import gnewsdecoder
        except ImportError:
            gnewsdecoder = None
        for a in nuevos[:MAX_RESOLVER] if gnewsdecoder else []:
            try:
                r = gnewsdecoder(a["gn"], interval=1)
                if r.get("status") is not False and r.get("decoded_url", "").startswith("http"):
                    a["enlace"] = r["decoded_url"]
                    resueltos += 1
                else:
                    fallidos += 1
            except Exception:  # noqa: BLE001 - si Google corta, seguimos con el enlace de Google
                fallidos += 1
            if fallidos >= 8 and resueltos == 0:
                break  # Google nos está bloqueando: lo intentamos en la próxima pasada
    # con el enlace real, volvemos a mirar la sección
    quedan = []
    for a in articulos:
        if a.get("gn") and "news.google.com" not in a["enlace"]:
            reglas = clasificar_por_reglas(a["enlace"], [], a["titulo"])
            if reglas["excluir"]:
                continue
            a["tema_regla"] = a.get("tema_regla") or reglas["tema"]
        quedan.append(a)
    sin_resolver = sum(1 for a in quedan if "news.google.com" in a["enlace"])
    return quedan, {"resueltos_ahora": resueltos, "fallidos": fallidos, "sin_resolver": sin_resolver,
                    "de_cache": len(pendientes) - len(nuevos)}


# --------------------------------------------------------------------------
# Avisos del grupo (Supabase)
# --------------------------------------------------------------------------

SB = "https://jpuzbsffkxmlhkjrsrkj.supabase.co"
SB_KEY = ("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImpwdXpic2Zma3htbGhranJzcmtqIiwicm9sZSI6"
          "ImFub24iLCJpYXQiOjE3OTI5MjEyNjAsImV4cCI6MjEwODQ5NzI2MH0.3ze0FCX_rFgaDUlWovZW73BKXSPi65Ix219gIzyr5HE")
AVISOS_PARA_QUITAR = 2   # personas distintas que tienen que marcar una noticia como «no es noticia»


def enlaces_avisados() -> tuple[set[str], dict]:
    """Enlaces que el grupo ha marcado como opinión o no-noticia, y un resumen de avisos."""
    clave = os.environ.get("PANORAMA_CLAVE")
    if not clave:
        return set(), {"activado": False}
    try:
        peticion = urllib.request.Request(
            f"{SB}/rest/v1/rpc/pan_avisos_recientes", method="POST",
            data=json.dumps({"p_clave": clave, "p_horas": 168}).encode(),
            headers={"apikey": SB_KEY, "Authorization": f"Bearer {SB_KEY}", "Content-Type": "application/json"})
        with urllib.request.urlopen(peticion, timeout=30) as r:
            avisos = json.loads(r.read().decode() or "[]")
    except Exception as error:  # noqa: BLE001
        return set(), {"activado": True, "error": f"{type(error).__name__}: {error}"[:120]}
    por_tipo = Counter(a["tipo"] for a in avisos)
    quienes = defaultdict(set)
    for a in avisos:
        if a["tipo"] == "no_noticia":
            quienes[a["historia"]].add(a.get("codigo") or f"anon-{a['id']}")
    marcadas = {h for h, q in quienes.items() if len(q) >= AVISOS_PARA_QUITAR}
    enlaces = set()
    if marcadas and SALIDA.exists():
        try:
            previo = json.loads(SALIDA.read_text(encoding="utf-8"))
            for h in previo.get("historias", []):
                if h["id"] in marcadas:
                    enlaces.update(a["enlace"] for a in h["articulos"])
        except (json.JSONDecodeError, KeyError):
            pass
    return enlaces, {"activado": True, "avisos_7_dias": dict(por_tipo), "noticias_quitadas": len(marcadas),
                     "articulos_quitados": len(enlaces)}


# --------------------------------------------------------------------------

def main() -> int:
    config = json.loads(MEDIOS.read_text(encoding="utf-8"))
    fuentes = config["medios"] + [dict(v, escala=None, verificador=True) for v in config.get("verificadores", [])]
    medios = {m["id"]: m for m in fuentes}
    tramos = config["escala"]["tramos"]

    with ThreadPoolExecutor(max_workers=6) as pool:
        resultados = list(pool.map(recoger_medio, fuentes))

    nuevos, estados = [], []
    for medio, (arts, estado) in zip(fuentes, resultados):
        if medio.get("google_news") and (len(arts) < MIN_ARTICULOS_FEED or medio.get("google_news_siempre")):
            arts += recoger_google(medio, estado)
            time.sleep(3)  # Google News corta si se le pide mucho seguido
        estado["articulos"] = len(arts)
        nuevos += arts
        estados.append(estado)

    limite = AHORA - timedelta(hours=VENTANA_HORAS)
    avisados, resumen_avisos = enlaces_avisados()
    anteriores = cargar_anteriores()
    cache_gn = {a["gn"]: a["enlace"] for a in anteriores if a.get("gn") and "news.google.com" not in a["enlace"]}
    todos = deduplicar(nuevos + anteriores)
    todos = [a for a in todos if a["medio"] in medios and datetime.fromisoformat(a["fecha"]) >= limite]
    todos, resumen_google = resolver_google(todos, cache_gn)
    todos = deduplicar(todos)  # con los enlaces reales pueden aparecer duplicados del RSS
    if avisados:
        todos = [a for a in todos if a["enlace"] not in avisados]
    # fechas futuras (zonas horarias mal puestas en algún RSS)
    for a in todos:
        if datetime.fromisoformat(a["fecha"]) > AHORA + timedelta(minutes=30):
            a["fecha"] = AHORA.isoformat(timespec="minutes")

    if not todos:
        print("No hay artículos: no se toca noticias.json", file=sys.stderr)
        return 1

    textos = [a["titulo"] + ". " + a.get("resumen", "")[:160] for a in todos]
    matriz = vectores(textos)
    completar_temas(todos, matriz)
    verificadores = {m["id"] for m in fuentes if m.get("verificador")}
    quedan, descartes, lista_descartes = filtrar_blandas(todos, matriz, verificadores)
    fuera = sorted(set(range(len(todos))) - set(quedan))
    descartados, matriz_descartados = [todos[i] for i in fuera], matriz[fuera]
    todos = [todos[i] for i in quedan]
    textos = [textos[i] for i in quedan]
    matriz = matriz[quedan]
    etiquetas = agrupar(matriz, textos)
    historias, izq_total, der_total = construir_historias(todos, matriz, etiquetas, medios, tramos,
                                                          descartados, matriz_descartados)

    salida = {
        "generado": AHORA.isoformat(timespec="minutes"),
        "escala": config["escala"],
        "temas": TEMAS,
        "medios": {m["id"]: {"nombre": m["nombre"], "escala": m["escala"], "origen": m.get("origen", ""),
                             "estimada": bool(m.get("estimada")),
                             "tramo": tramo_de(m["escala"], tramos) if m["escala"] is not None else "verificador"}
                   for m in fuentes},
        "lados": {"izquierda": izq_total, "derecha": der_total},
        "historias": historias,
    }
    SALIDA.parent.mkdir(parents=True, exist_ok=True)
    SALIDA.write_text(json.dumps(salida, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    ESTADO.write_text(json.dumps({"generado": salida["generado"], "articulos": len(todos),
                                  "historias": len(historias),
                                  "varios_medios": sum(1 for h in historias if h["n_medios"] >= 2),
                                  "descartados": dict(descartes),
                                  "avisos": resumen_avisos,
                                  "google_news": resumen_google,
                                  "lista_descartados": [d for d in lista_descartes if d["motivo"] != "seccion"][:400],
                                  "medios": estados}, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{len(todos)} artículos, {len(historias)} historias "
          f"({sum(1 for h in historias if h['n_medios'] >= 2)} con varios medios). Descartados: {dict(descartes)}")
    for e in estados:
        fallos = [f for f in e["feeds"] if not f["ok"]]
        print(f"  {e['medio']:15s} {e['articulos']:4d}" + (f"  FALLOS: {len(fallos)}" if fallos else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())
