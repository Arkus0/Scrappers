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
Solo se incluyen medios que aparecen en ese estudio. Tramos: izquierda < 4, centroizquierda 4–4,99,
centro 5–6, centroderecha 6–7, derecha > 7. Datos y fuente de cada medio en `recolector/medios.json`.

## Cómo funciona

```
GitHub Action (cada hora) → recolector/recolectar.py
   RSS de cada medio (o Google News si el medio no tiene RSS)
   → agrupa titulares de la misma noticia (embeddings multilingües + palabras en común)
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

## Próximos pasos

- Correo de la mañana personalizado (necesita guardar suscripciones: Supabase + un servicio de envío).
- Síntesis de cada noticia con todos los puntos de vista y sus fuentes, hecha con un modelo local.
- Ajustar la agrupación con lo que digan los usuarios.

---

El juego «176 TCG» que vivía antes en este repositorio está en la rama `archivo-176-tcg`.
