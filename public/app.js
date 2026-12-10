/* Panorama · agregador de noticias por posición ideológica percibida.
   Todo lo personal (votos, perfil, ajustes) se guarda solo en este navegador. */
(function () {
  "use strict";

  var DATOS_URL = "https://raw.githubusercontent.com/Arkus0/Scrappers/datos/noticias.json";
  var CLAVE = "panorama.v1";
  var TRAMOS = ["izq", "cizq", "centro", "cder", "der"];
  var NOMBRE_TRAMO = { izq: "Izquierda", cizq: "Centroizquierda", centro: "Centro", cder: "Centroderecha", der: "Derecha", verificador: "Verificador" };
  var PESO_BASE = { espana: 1, internacional: 1, economia: 1, sociedad: 0.9, ciencia: 0.9, cultura: 0.6 };

  var datos = null;
  var porId = {};
  var vista = "parati";
  var temaActivo = "todos";
  var modoMirada = "contrarias";

  // ------------------------------------------------------------------ estado
  var estado = cargar();
  function cargar() {
    var vacio = { votos: {}, interes: {}, clics: {}, temasOff: {}, ajustes: { ciegas: true, soloVarios: true } };
    try {
      var guardado = JSON.parse(localStorage.getItem(CLAVE));
      if (guardado && guardado.votos) {
        for (var k in vacio.ajustes) if (!(k in guardado.ajustes)) guardado.ajustes[k] = vacio.ajustes[k];
        return guardado;
      }
    } catch (e) { /* navegador sin almacenamiento */ }
    return vacio;
  }
  function guardar() {
    try { localStorage.setItem(CLAVE, JSON.stringify(estado)); } catch (e) { /* sin espacio o modo privado */ }
  }

  // ------------------------------------------------------------------ utilidades
  function $(sel, raiz) { return (raiz || document).querySelector(sel); }
  function esc(t) {
    return String(t == null ? "" : t).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function horasDesde(iso) { return (Date.now() - new Date(iso).getTime()) / 36e5; }
  function hace(iso) {
    var m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 6e4));
    if (m < 60) return "hace " + m + " min";
    var h = Math.round(m / 60);
    if (h < 24) return "hace " + h + " h";
    return "hace " + Math.round(h / 24) + " d";
  }
  function coma(n, d) { return n.toFixed(d === undefined ? 1 : d).replace(".", ","); }
  function medio(id) { return datos.medios[id] || { nombre: id, escala: null, tramo: "centro" }; }
  function tramoDe(x) {
    var t = datos.escala.tramos;
    for (var i = 0; i < t.length; i++) if (x <= t[i].hasta) return t[i].id;
    return "der";
  }
  function azar(semilla) {
    var h = 0;
    for (var i = 0; i < semilla.length; i++) h = (h * 31 + semilla.charCodeAt(i)) | 0;
    return function () { h = (h * 1103515245 + 12345) | 0; return ((h >>> 16) & 0x7fff) / 0x7fff; };
  }

  // ------------------------------------------------------------------ perfil
  function perfil() {
    var suma = 0, pesos = 0, n = 0, porMedio = {};
    function sumar(x, w) { suma += x * w; pesos += w; }
    Object.keys(estado.votos).forEach(function (id) {
      var v = estado.votos[id];
      if (v.escala == null) return;
      n++;
      if (v.v > 0) sumar(v.escala, 1); else sumar(11 - v.escala, 0.6);
      var pm = porMedio[v.medio] || (porMedio[v.medio] = { si: 0, no: 0 });
      if (v.v > 0) pm.si++; else pm.no++;
    });
    Object.keys(estado.clics).slice(-60).forEach(function (id) {
      var c = estado.clics[id];
      if (c.escala != null) sumar(c.escala, 0.25);
    });
    Object.keys(estado.interes).forEach(function (id) {
      var i = estado.interes[id];
      if (i.v > 0 && i.media != null && Math.abs(i.media - 5.5) > 1) sumar(i.media, 0.3);
    });
    if (pesos < 2.5) return { listo: false, votos: n, pesos: pesos, porMedio: porMedio };
    var p = suma / pesos;
    return { listo: true, p: p, votos: n, pesos: pesos, tramo: tramoDe(p), firme: pesos >= 10, porMedio: porMedio };
  }

  function pesoTema(tema) {
    if (estado.temasOff[tema]) return 0;
    var w = PESO_BASE[tema] || 0.8;
    Object.keys(estado.interes).forEach(function (id) {
      var i = estado.interes[id];
      if (i.tema === tema) w += i.v > 0 ? 0.2 : -0.2;
    });
    return Math.max(0.05, Math.min(2.5, w));
  }

  // ------------------------------------------------------------------ datos
  function cargarDatos() {
    var param = new URLSearchParams(location.search).get("datos");
    var urls = param ? [param] : [DATOS_URL + "?t=" + Math.floor(Date.now() / 3e5)];
    return fetch(urls[0], { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
  }

  function prepara(d) {
    datos = d;
    porId = {};
    d.historias.forEach(function (h) {
      porId[h.id] = h;
      var conEscala = h.medios.map(function (m) { return medio(m).escala; }).filter(function (x) { return x != null; });
      h.media = conEscala.length ? conEscala.reduce(function (a, b) { return a + b; }, 0) / conEscala.length : null;
      h.edad = horasDesde(h.ultima);
      var pbs = h.articulos.map(function (a) { return a.pb || 0; }).sort(function (a, b) { return a - b; });
      h.blandura = pbs.length ? pbs[Math.floor(pbs.length / 2)] : 0;
    });
  }

  function visibles() {
    var aj = estado.ajustes;
    return datos.historias.filter(function (h) {
      if (temaActivo !== "todos" && h.tema !== temaActivo) return false;
      if (temaActivo === "todos" && estado.temasOff[h.tema]) return false;
      if (estado.interes[h.id] && estado.interes[h.id].v < 0) return false;
      return true;
    });
  }

  // ------------------------------------------------------------------ piezas
  function barra(h) {
    var total = h.n_medios || 1, html = "";
    TRAMOS.forEach(function (t) {
      var n = h.cobertura[t] || 0;
      if (n) html += '<span class="t-' + t + '" style="width:' + (100 * n / total) + '%" title="' + NOMBRE_TRAMO[t] + ': ' + n + '"></span>';
    });
    return '<div class="barra" aria-hidden="true">' + html + "</div>";
  }

  function leyenda(h) {
    var partes = [];
    TRAMOS.forEach(function (t) {
      var n = h.cobertura[t] || 0;
      if (n) partes.push('<span><i class="punto t-' + t + '"></i>' + NOMBRE_TRAMO[t] + " " + n + "</span>");
    });
    if (h.verificadores && h.verificadores.length) partes.push('<span><i class="punto t-verificador"></i>Verificación</span>');
    return '<div class="leyenda">' + partes.join("") + "</div>";
  }

  function avisos(h) {
    var a = "";
    if (h.punto_ciego === "derecha") a += '<span class="aviso izq">La derecha apenas lo cuenta</span>';
    if (h.punto_ciego === "izquierda") a += '<span class="aviso">La izquierda apenas lo cuenta</span>';
    if (h.verificadores && h.verificadores.length) a += '<span class="aviso verif">Desmentido o verificación</span>';
    return a;
  }

  function tarjeta(h, extra) {
    return '<button class="tarjeta" data-historia="' + h.id + '">' +
      '<div class="meta"><span class="etiqueta">' + esc(datos.temas[h.tema] || h.tema) + "</span>" +
      "<span>" + hace(h.ultima) + "</span><span>" + h.n_medios + (h.n_medios === 1 ? " medio" : " medios") + "</span>" + avisos(h) + "</div>" +
      "<h3>" + esc(h.titulo) + "</h3>" + barra(h) + leyenda(h) + (extra || "") + "</button>";
  }

  function vacio(texto) { return '<div class="vacio">' + texto + "</div>"; }

  // ------------------------------------------------------------------ vistas
  function pintarTemas() {
    var html = '<button class="chip' + (temaActivo === "todos" ? " activo" : "") + '" data-tema="todos">Todo</button>';
    Object.keys(datos.temas).forEach(function (t) {
      if (estado.temasOff[t] && temaActivo !== t) return;
      html += '<button class="chip' + (temaActivo === t ? " activo" : "") + '" data-tema="' + t + '">' + esc(datos.temas[t]) + "</button>";
    });
    $("#temas").innerHTML = html;
    $("#temas").style.display = vista === "perfil" ? "none" : "";
  }

  function vistaParaTi() {
    var aj = estado.ajustes;
    var lista = visibles().filter(function (h) {
      return !aj.soloVarios || h.n_medios >= 2 || (h.verificadores && h.verificadores.length && h.n_medios >= 1);
    });
    lista.forEach(function (h) {
      var interes = estado.interes[h.id] && estado.interes[h.id].v > 0 ? 1.3 : 1;
      h.puntos = pesoTema(h.tema) * interes * (1 + Math.log(h.n_medios + 1) / Math.LN2) * Math.exp(-h.edad / 14) *
        (h.verificadores && h.verificadores.length ? 1.15 : 1) * (1 - 0.6 * h.blandura);
    });
    lista.sort(function (a, b) { return b.puntos - a.puntos; });
    var html = '<p class="explica">Cada noticia junta los titulares de todos los medios que la cuentan. La barra muestra de qué lado vienen.</p>';
    html += lista.slice(0, 80).map(function (h) { return tarjeta(h); }).join("");
    return lista.length ? html : vacio("No hay noticias con estos filtros.");
  }

  function vistaCiegos() {
    var lista = visibles();
    var izq = lista.filter(function (h) { return h.punto_ciego === "derecha"; });
    var der = lista.filter(function (h) { return h.punto_ciego === "izquierda"; });
    var html = '<p class="explica">Noticias que cuentan varios medios de un lado y casi ninguno del otro. Lo que no ves también informa.</p>';
    html += '<h2 class="seccion-titulo">Lo que apenas cuenta la derecha</h2>';
    html += izq.length ? izq.map(function (h) { return tarjeta(h); }).join("") : vacio("Ahora mismo, nada.");
    html += '<h2 class="seccion-titulo">Lo que apenas cuenta la izquierda</h2>';
    html += der.length ? der.map(function (h) { return tarjeta(h); }).join("") : vacio("Ahora mismo, nada.");
    return html;
  }

  function vistaMirada() {
    var pf = perfil();
    var html = '<div class="segmentos">' +
      ['contrarias', 'lejanos', 'afines'].map(function (m) {
        var t = { contrarias: "El otro lado", lejanos: "Solo en medios lejanos", afines: "Solo en los tuyos" }[m];
        return '<button data-mirada="' + m + '" class="' + (modoMirada === m ? "activo" : "") + '">' + t + "</button>";
      }).join("") + "</div>";
    if (!pf.listo) {
      return html + vacio("Para esto hace falta tu perfil.<br>Abre unas cuantas noticias y vota con 👍 o 👎 los titulares que te convencen o no. Con 4 o 5 votos ya se calcula.");
    }
    var p = pf.p;
    var lista = visibles().filter(function (h) { return h.n_medios >= 2; });
    var salida = [];

    if (modoMirada === "contrarias") {
      html += '<p class="explica">Titulares de medios alejados de tu perfil (' + coma(p) + '), en noticias que cuentan varios medios y sin titulares sensacionalistas.</p>';
      lista.forEach(function (h) {
        var mejor = null, afin = null;
        h.articulos.forEach(function (a) {
          var e = medio(a.medio).escala;
          if (e == null) return;
          var d = Math.abs(e - p);
          if (d >= 1.5 && a.amarillismo === 0 && (!mejor || d > mejor.d)) mejor = { a: a, d: d };
          if (!afin || d < afin.d) afin = { a: a, d: d };
        });
        if (mejor) salida.push({ h: h, otro: mejor.a, afin: afin && afin.d < 1.2 ? afin.a : null });
      });
      salida.sort(function (x, y) { return pesoTema(y.h.tema) * Math.exp(-y.h.edad / 14) - pesoTema(x.h.tema) * Math.exp(-x.h.edad / 14); });
      html += salida.slice(0, 60).map(function (s) {
        var extra = '<div class="contraste"><div class="quien">Cómo lo cuenta <b>' + esc(medio(s.otro.medio).nombre) + "</b> (" + coma(medio(s.otro.medio).escala) + ")</div><p>" + esc(s.otro.titulo) + "</p>";
        if (s.afin) extra += '<div class="quien">Y uno de tus afines, <b>' + esc(medio(s.afin.medio).nombre) + "</b></div><p>" + esc(s.afin.titulo) + "</p>";
        return tarjeta(s.h, extra + "</div>");
      }).join("");
    } else {
      var lejanos = modoMirada === "lejanos";
      html += '<p class="explica">' + (lejanos
        ? "Noticias que solo cuentan medios alejados de tu perfil: lo que probablemente no te llega."
        : "Noticias que solo cuentan medios cercanos a tu perfil: lo que quizá solo ves tú.") + "</p>";
      lista.forEach(function (h) {
        var escalas = h.medios.map(function (m) { return medio(m).escala; }).filter(function (x) { return x != null; });
        if (escalas.length < 2) return;
        var ok = lejanos
          ? escalas.every(function (e) { return e - p >= 1.5; }) || escalas.every(function (e) { return p - e >= 1.5; })
          : escalas.every(function (e) { return Math.abs(e - p) < 1.2; });
        if (ok) salida.push(h);
      });
      salida.sort(function (a, b) { return a.edad - b.edad; });
      html += salida.length ? salida.slice(0, 60).map(function (h) { return tarjeta(h); }).join("") : vacio("Ahora mismo no hay ninguna.");
    }
    if (modoMirada === "contrarias" && !salida.length) html += vacio("Ahora mismo no hay ninguna.");
    return html;
  }

  function vistaPerfil() {
    var pf = perfil();
    var html = '<h2 class="seccion-titulo">Tu perfil de lectura</h2><div class="tarjeta">';
    if (pf.listo) {
      html += '<div class="cifra">' + coma(pf.p) + ' <small style="font:600 16px var(--sans)">' + NOMBRE_TRAMO[pf.tramo] + "</small></div>" +
        '<div class="escala"><div class="yo" style="left:' + ((pf.p - 1) / 9 * 100) + '%"></div></div>' +
        '<div class="escala-num"><span>1 · izquierda</span><span>10 · derecha</span></div>' +
        '<p class="explica" style="margin:6px 0 0">' + (pf.firme ? "" : "Aún orientativo. ") +
        "Sale de " + pf.votos + " votos a titulares, de lo que abres y de las noticias que marcas como interesantes. Mide qué enfoques te convencen, no a quién votas.</p>";
    } else {
      html += '<p style="margin:0">Todavía no hay datos suficientes.</p><p class="explica" style="margin:6px 0 0">Abre noticias y vota con 👍 o 👎 los titulares. Con 4 o 5 votos aparece tu posición en la escala del 1 al 10 del CIS.</p>';
    }
    html += "</div>";

    var medios = Object.keys(pf.porMedio).map(function (m) { return { m: m, si: pf.porMedio[m].si, no: pf.porMedio[m].no }; });
    if (medios.length) {
      medios.sort(function (a, b) { return (b.si - b.no) - (a.si - a.no); });
      html += '<h2 class="seccion-titulo">Medios según tus votos</h2><div class="tarjeta">' + medios.map(function (x) {
        return '<div class="fila"><span>' + esc(medio(x.m).nombre) + " <small>" + coma(medio(x.m).escala) + "</small></span><span>👍 " + x.si + " · 👎 " + x.no + "</span></div>";
      }).join("") + "</div>";
    }

    html += '<h2 class="seccion-titulo">Temas</h2><div class="tarjeta">' + Object.keys(datos.temas).map(function (t) {
      return '<label class="interruptor"><span>' + esc(datos.temas[t]) + " <small style=\"color:var(--suave)\">peso " + coma(pesoTema(t) || 0) + "</small></span>" +
        '<input type="checkbox" data-tema-onoff="' + t + '"' + (estado.temasOff[t] ? "" : " checked") + "></label>";
    }).join("") + '<p class="explica" style="margin:8px 0 0">El peso sube o baja con tus «me interesa / no me interesa».</p></div>';

    var aj = estado.ajustes;
    html += '<h2 class="seccion-titulo">Ajustes</h2><div class="tarjeta">' +
      interruptor("ciegas", "Titulares a ciegas (el medio se ve después de votar)", aj.ciegas) +
      interruptor("soloVarios", "Solo noticias que cuentan varios medios", aj.soloVarios) + "</div>";

    html += '<h2 class="seccion-titulo">Medios y método</h2><div class="tarjeta"><p class="explica" style="margin:0 0 8px">' +
      "La posición de cada medio es la media que le da la ciudadanía en la escala del 1 (izquierda) al 10 (derecha) del " +
      '<a href="' + esc(datos.escala.enlace) + '" target="_blank" rel="noopener">' + esc(datos.escala.fuente) + "</a>. No es una opinión de la app: es lo que percibe la gente encuestada (15.017 entrevistas). Los cortes entre tramos son una convención: izquierda por debajo de 4, centroizquierda de 4 a 4,99, centro de 5 a 6, centroderecha hasta 7 y derecha por encima. Como referencia, en esa misma encuesta la ciudadanía se sitúa de media en 4,97.</p>" +
      '<table class="medios">' + Object.keys(datos.medios).filter(function (m) { return datos.medios[m].escala != null; })
        .sort(function (a, b) { return datos.medios[a].escala - datos.medios[b].escala; })
        .map(function (m) {
          var x = datos.medios[m];
          return '<tr><td><i class="punto t-' + x.tramo + '"></i>' + esc(x.nombre) + '</td><td style="color:var(--suave);font-size:12px">' + esc(x.origen) + "</td><td>" + coma(x.escala, 2) + "</td></tr>";
        }).join("") + "</table>" +
      '<p class="explica" style="margin:10px 0 0">Verificadores (no cuentan en la escala): ' +
      Object.keys(datos.medios).filter(function (m) { return datos.medios[m].escala == null; }).map(function (m) { return esc(datos.medios[m].nombre); }).join(", ") +
      ". Las noticias se agrupan por parecido de titulares. Se descartan la opinión, el ocio, los deportes y las piezas de consejos; el amarillismo se detecta por expresiones y signos del titular.</p></div>";

    html += '<div class="pie">Tus votos y tu perfil se guardan solo en este navegador. <button class="boton peligro" id="borrar" style="margin-top:10px;display:block">Borrar mis datos</button></div>';
    return html;
  }

  function interruptor(clave, texto, valor) {
    return '<label class="interruptor"><span>' + texto + '</span><input type="checkbox" data-ajuste="' + clave + '"' + (valor ? " checked" : "") + "></label>";
  }

  function pintar() {
    pintarTemas();
    var html = { parati: vistaParaTi, ciegos: vistaCiegos, mirada: vistaMirada, perfil: vistaPerfil }[vista]();
    $("#vista").innerHTML = html;
    Array.prototype.forEach.call(document.querySelectorAll(".pestanas button"), function (b) {
      b.classList.toggle("activa", b.getAttribute("data-vista") === vista);
    });
  }

  // ------------------------------------------------------------------ detalle
  function abrir(id) {
    var h = porId[id];
    if (!h) return;
    pintarDetalle(h);
    $("#hoja").hidden = false;
    document.body.style.overflow = "hidden";
    $(".hoja-cuerpo").scrollTop = 0;
    if (location.hash !== "#" + id) history.pushState(null, "", "#" + id);
  }
  function cerrar(sinHistoria) {
    $("#hoja").hidden = true;
    document.body.style.overflow = "";
    if (!sinHistoria && location.hash) history.back();
  }

  function pintarDetalle(h) {
    var pf = perfil();
    var ciegas = estado.ajustes.ciegas;
    var arts = h.articulos.filter(function (a) { return medio(a.medio).escala != null; });
    var verifs = h.articulos.filter(function (a) { return medio(a.medio).escala == null; });

    var afin = null, lejana = null;
    if (pf.listo) {
      arts.forEach(function (a) {
        var d = Math.abs(medio(a.medio).escala - pf.p);
        if (!afin || d < afin.d) afin = { a: a, d: d };
        if (!lejana || d > lejana.d) lejana = { a: a, d: d };
      });
      if (afin && lejana && afin.a.medio === lejana.a.medio) lejana = null;
    }

    var html = '<div class="meta"><span class="etiqueta">' + esc(datos.temas[h.tema] || h.tema) + "</span><span>" + hace(h.ultima) + "</span>" + avisos(h) + "</div>" +
      '<h2 id="hoja-titulo">' + esc(h.titulo) + "</h2>" + barra(h) + leyenda(h);
    if (h.resumen) html += '<p class="resumen">' + esc(h.resumen) + "</p>";

    var iv = estado.interes[h.id] ? estado.interes[h.id].v : 0;
    html += '<div class="interes"><button data-interes="1" class="' + (iv > 0 ? "si" : "") + '">Me interesa</button>' +
      '<button data-interes="-1" class="' + (iv < 0 ? "no" : "") + '">No me interesa</button></div>';

    if (verifs.length) {
      html += '<h3 class="seccion-titulo">Verificación</h3>' + verifs.map(function (a) { return titular(a, false, "", h); }).join("");
    }

    html += '<h3 class="seccion-titulo">Cómo lo cuenta cada medio</h3>';
    if (ciegas) {
      html += '<p class="explica" style="margin:0 0 10px">Modo a ciegas: vota el titular antes de saber de qué medio es.</p>';
      var r = azar(h.id), copia = arts.slice();
      copia.forEach(function (a) { a._orden = r(); });
      copia.sort(function (a, b) { return a._orden - b._orden; });
      html += copia.map(function (a) { return titular(a, true, marcaPara(a, afin, lejana), h); }).join("");
    } else {
      TRAMOS.forEach(function (t) {
        var grupo = arts.filter(function (a) { return medio(a.medio).tramo === t; });
        if (!grupo.length) return;
        html += '<div class="meta" style="margin:10px 2px 6px"><i class="punto t-' + t + '"></i><span class="etiqueta">' + NOMBRE_TRAMO[t] + "</span></div>";
        html += grupo.map(function (a) { return titular(a, false, marcaPara(a, afin, lejana), h); }).join("");
      });
    }
    if (pf.listo) {
      html += '<p class="pie">«Más afín» y «más lejano» se calculan con tu perfil (' + coma(pf.p) + ").</p>";
    }
    $("#hoja-contenido").innerHTML = html;
  }

  function marcaPara(a, afin, lejana) {
    if (afin && afin.a.id === a.id) return '<span class="marca-afin">Más afín a ti</span>';
    if (lejana && lejana.a.id === a.id) return '<span class="marca-lejana">Más lejano a ti</span>';
    return "";
  }

  function titular(a, ciegas, marca, h) {
    var m = medio(a.medio);
    var voto = estado.votos[a.id] ? estado.votos[a.id].v : 0;
    var visto = !ciegas || voto !== 0 || estado.clics[a.id];
    if (!visto) marca = "";
    var cabecera = visto
      ? "<b>" + esc(m.nombre) + "</b>" + (m.escala != null ? " · " + NOMBRE_TRAMO[m.tramo] + " (" + coma(m.escala) + ")" : " · Verificación")
      : "Medio oculto";
    var amarillo = a.amarillismo >= 2 ? ' · <span style="color:var(--mal)">titular sensacionalista</span>' : "";
    var votos = m.escala == null ? "" :
      '<span class="votos"><button data-voto="1" data-art="' + a.id + '" class="' + (voto > 0 ? "si" : "") + '" aria-label="Me convence">👍</button>' +
      '<button data-voto="-1" data-art="' + a.id + '" class="' + (voto < 0 ? "no" : "") + '" aria-label="No me convence">👎</button></span>';
    return '<div class="titular ' + (visto ? "t-borde-" + m.tramo : "oculto") + '">' +
      '<div class="medio">' + cabecera + " · " + hace(a.fecha) + amarillo + (marca ? " · " + marca : "") + "</div>" +
      "<p>" + esc(a.titulo) + "</p>" +
      '<div class="acciones"><a href="' + esc(a.enlace) + '" target="_blank" rel="noopener" data-clic="' + a.id + '">Leer ' + (visto ? "en " + esc(m.nombre) : "la noticia") + " ↗</a>" + votos + "</div></div>";
  }

  function buscarArticulo(id) {
    for (var i = 0; i < datos.historias.length; i++) {
      var arts = datos.historias[i].articulos;
      for (var j = 0; j < arts.length; j++) if (arts[j].id === id) return { a: arts[j], h: datos.historias[i] };
    }
    return null;
  }

  // ------------------------------------------------------------------ eventos
  document.addEventListener("click", function (ev) {
    var el = ev.target.closest ? ev.target.closest("[data-historia],[data-vista],[data-tema],[data-mirada],[data-voto],[data-interes],[data-cerrar],[data-clic],#borrar") : null;
    if (!el) return;

    if (el.hasAttribute("data-historia")) return abrir(el.getAttribute("data-historia"));
    if (el.hasAttribute("data-cerrar")) return cerrar();
    if (el.hasAttribute("data-vista")) { vista = el.getAttribute("data-vista"); pintar(); window.scrollTo(0, 0); return; }
    if (el.hasAttribute("data-tema")) { temaActivo = el.getAttribute("data-tema"); pintar(); return; }
    if (el.hasAttribute("data-mirada")) { modoMirada = el.getAttribute("data-mirada"); pintar(); return; }

    var abierta = porId[(location.hash || "").slice(1)];
    if (el.hasAttribute("data-voto")) {
      var id = el.getAttribute("data-art"), v = Number(el.getAttribute("data-voto"));
      var encontrado = buscarArticulo(id);
      if (!encontrado) return;
      if (estado.votos[id] && estado.votos[id].v === v) delete estado.votos[id];
      else estado.votos[id] = { v: v, medio: encontrado.a.medio, escala: medio(encontrado.a.medio).escala, tema: encontrado.h.tema, t: Date.now() };
      guardar();
      pintarDetalle(encontrado.h);
      return;
    }
    if (el.hasAttribute("data-interes") && abierta) {
      var vi = Number(el.getAttribute("data-interes"));
      if (estado.interes[abierta.id] && estado.interes[abierta.id].v === vi) delete estado.interes[abierta.id];
      else estado.interes[abierta.id] = { v: vi, tema: abierta.tema, media: abierta.media, t: Date.now() };
      guardar();
      pintarDetalle(abierta);
      return;
    }
    if (el.hasAttribute("data-clic")) {
      var cid = el.getAttribute("data-clic"), enc = buscarArticulo(cid);
      if (enc) {
        estado.clics[cid] = { medio: enc.a.medio, escala: medio(enc.a.medio).escala, t: Date.now() };
        guardar();
        setTimeout(function () { pintarDetalle(enc.h); }, 300);
      }
      return; // dejamos que el enlace se abra
    }
    if (el.id === "borrar") {
      if (el.getAttribute("data-seguro")) {
        localStorage.removeItem(CLAVE);
        estado = cargar();
        pintar();
      } else {
        el.setAttribute("data-seguro", "1");
        el.textContent = "Pulsa otra vez para borrar todo";
      }
    }
  });

  document.addEventListener("change", function (ev) {
    var el = ev.target;
    if (el.hasAttribute("data-ajuste")) {
      estado.ajustes[el.getAttribute("data-ajuste")] = el.checked;
      guardar();
    }
    if (el.hasAttribute("data-tema-onoff")) {
      var t = el.getAttribute("data-tema-onoff");
      if (el.checked) delete estado.temasOff[t]; else estado.temasOff[t] = true;
      guardar();
      pintar();
    }
  });

  document.addEventListener("keydown", function (ev) { if (ev.key === "Escape" && !$("#hoja").hidden) cerrar(); });
  window.addEventListener("popstate", function () {
    var id = (location.hash || "").slice(1);
    if (id && porId[id]) abrir(id); else if (!$("#hoja").hidden) cerrar(true);
  });

  // ------------------------------------------------------------------ arranque
  function arrancar() {
    cargarDatos().then(function (d) {
      prepara(d);
      var varios = d.historias.filter(function (h) { return h.n_medios >= 2; }).length;
      $("#actualizado").textContent = "Actualizado " + hace(d.generado) + " · " + varios + " noticias en varios medios";
      pintar();
      var id = (location.hash || "").slice(1);
      if (id && porId[id]) abrir(id);
    }).catch(function (e) {
      $("#actualizado").textContent = "No se han podido cargar las noticias";
      $("#vista").innerHTML = vacio("No se han podido cargar las noticias (" + esc(e.message) + ").<br><button class='boton' onclick='location.reload()'>Reintentar</button>");
    });
  }
  arrancar();
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible" && datos && horasDesde(datos.generado) > 1.2 && $("#hoja").hidden) arrancar();
  });
})();
