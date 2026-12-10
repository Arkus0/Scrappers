# Panorama · la misma noticia, todos los medios

Agregador de noticias nacionales que junta los titulares de una misma noticia en 18 medios y
los ordena según la posición ideológica que la ciudadanía atribuye a cada medio.

- **Para ti**: noticias ordenadas por tus temas, con una barra que muestra de qué lado viene la cobertura.
- **Puntos ciegos**: lo que cuentan varios medios de un lado y casi ninguno del otro.
- **Otra mirada**: titulares de medios alejados de tu perfil (sin opinión ni titulares sensacionalistas),
  noticias que solo cuentan medios lejanos a ti y noticias que solo cuentan los tuyos.
- **Mi perfil**: tu posición en la escala del 1 al 10, calculada con tus votos 👍/👎 a titulares
  (por defecto a ciegas: el medio se ve después de votar), lo que abres y lo que marcas como interesante.
- Desmentidos de Maldita, Newtral y EFE Verifica unidos a la noticia a la que se refieren.

Los votos y el perfil se guardan **solo en el navegador** de cada persona. No hay cuentas ni servidor.

## La escala ideológica

La posición de cada medio es la media que le da la ciudadanía en el
[CIS, estudio 3511 (mayo de 2025)](https://www.cis.es/documents/d/cis/es3511marMT_a), preguntas 22 a 24:
«en una escala del 1 (lo más a la izquierda) al 10 (lo más a la derecha), ¿dónde colocaría a…?».
Tramos: izquierda < 4, centroizquierda 4–4,99, centro 5–6, centroderecha 6–7, derecha > 7.

Cuatro medios no salen en el CIS (Europa Press, El Español, El Debate y Libertad Digital). Su posición es
**orientativa**: la puntuación de Media Bias/Fact Check (de -10 a +10) pasada a la escala del CIS con una recta
ajustada a los 7 medios que tienen las dos notas (CIS ≈ 5,67 + 0,283 × MBFC; correlación 0,92, error típico
±0,65). En la web salen como punto hueco y con «≈», y no cuentan para los puntos ciegos. infoLibre, El Salto,
HuffPost o The Objective no están ni en el CIS ni en MBFC, así que no tienen posición. Datos y fuente de cada
medio en `recolector/medios.json`.

## Cómo funciona

```
GitHub Action (cada hora) → recolector/recolectar.py
   RSS de cada medio (o Google News si el medio no tiene RSS; sus enlaces se cambian por el directo al medio)
   → agrupa titulares de la misma noticia (embeddings multilingües + palabras en común) y hace una
     segunda pasada: parte los grupos flojos sin un nombre común y une los que se habían partido
   → descarta opinión, ocio, deportes y piezas de consejos o compras: por sección de la URL, por
     expresiones del titular y con un clasificador que se entrena en cada pasada con los artículos
     de sección clara y se aplica a los que no la tienen (los de Google News, por ejemplo)
   → tema por sección de la URL, amarillismo por expresiones del titular
   → noticias.json en la rama `datos` (un único commit que se sobrescribe: el repo no crece)

public/ (Vercel) → web estática que lee noticias.json de la rama datos en raw.githubusercontent.com
```

Vercel solo vuelve a desplegar cuando cambia `public/` o `vercel.json` en `main`; la rama `datos` no se
despliega.

### En local

```bash
pip install -r recolector/requirements.txt
python recolector/recolectar.py                    # escribe data/noticias.json
python -m http.server 8000                         # y abre:
# http://localhost:8000/public/?datos=/data/noticias.json
```

`estado.json` (en la rama `datos`) dice qué feeds han fallado en la última pasada y qué titulares se han descartado y por qué.

## Perfil, avisos y correo (Supabase)

Las funciones están en `supabase/esquema.sql` (ya aplicado en el proyecto «176-29n»). Nadie lee las
tablas directamente: la web usa funciones con un código personal aleatorio por persona.

- **Perfil en varios dispositivos**: cada navegador genera un código; los votos se suben con él y se
  recuperan con el enlace `?perfil=CÓDIGO`.
- **Avisos del grupo**: «¿Algo raro? Avisar de un fallo» en cada noticia. Si dos personas marcan una
  noticia como «no es noticia», el recolector la quita en la siguiente pasada.
- **Correo de la mañana** (`recolector/correo.py`, workflow `correo.yml`, hacia las 7:15).

Secretos que hay que crear en GitHub (Settings → Secrets and variables → Actions):

| Secreto | Qué es |
|---|---|
| `PANORAMA_CLAVE` | `select clave from pan_config;` en Supabase |
| `SMTP_USUARIO` | la cuenta de Gmail que envía |
| `SMTP_CLAVE` | una contraseña de aplicación de esa cuenta |

Y, si cambia la dirección de la web, la variable `PANORAMA_URL` (pestaña *Variables*).
Vista previa del correo sin enviar nada: `python recolector/correo.py --prueba vista.html --perfil 4.5`.

## Próximos pasos

- Síntesis de cada noticia con todos los puntos de vista y sus fuentes, hecha con un modelo local.
- Ajustar la agrupación con los avisos del grupo.
- Buscar una fuente para situar infoLibre, El Salto, HuffPost o The Objective.

---

El juego «176 TCG» que vivía antes en este repositorio está en la rama `archivo-176-tcg`.
