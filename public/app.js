/* Panorama · la misma noticia contada por todos los medios.
   Votos, perfil y ajustes se guardan en este navegador; si el servidor (Supabase) está
   activado, también se guardan con un código personal para usarlos en otro dispositivo
   y para el correo de la mañana. */
(function () {
  "use strict";

  var DATOS_URL = "https://raw.githubusercontent.com/Arkus0/Scrappers/datos/noticias.json";
  var SB = "https://jpuzbsffkxmlhkjrsrkj.supabase.co";
  var SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImpwdXpic2Zma3htbGhranJzcmtqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI5MjEyNjAsImV4cCI6MjEwODQ5NzI2MH0.3ze0FCX_rFgaDUlWovZW73BKXSPi65Ix219gIzyr5HE";
  var CLAVE = "panorama.v1";
  var NOMBRE_TRAMO = { izq: "Izquierda", cizq: "Centroizquierda", centro: "Centro", cder: "Centroderecha", der: "Derecha", verificador: "Verificación" };
  var LADOS = [
    { id: "izquierda", nombre: "Izquierda", tramos: ["izq", "cizq"] },
    { id: "centro", nombre: "Centro", tramos: ["centro"] },
    { id: "derecha", nombre: "Derecha", tramos: ["cder", "der"] }
  ];
  var PESO_BASE = { espana: 1, internacional: 1, economia: 1, sociedad: 0.9, ciencia: 0.9, cultura: 0.6 };

  var datos = null, porId = {}, porArticulo = {};
  var vista = "portada", temaActivo = "todos", modoOtro = "enfoque";
  var servidor = null; // null: sin comprobar · true/false

  // ================================================================== estado
  function nuevoCodigo() {
    var a = new Uint8Array(18), abc = "abcdefghijkmnpqrstuvwxyz23456789", s = "";
    (window.crypto || window.msCrypto).getRandomValues(a);
    for (var i = 0; i < a.length; i++) s += abc[a[i] % abc.length];
    return s.slice(0, 6) + "-" + s.slice(6, 12) + "-" + s.slice(12, 18);
  }
  function cargar() {
    var base = { votos: {}, interes: {}, clics: {}, temasOff: {}, ajustes: { ciegas: false, soloVarios: true },
      intro: false, juego: false, codigo: nuevoCodigo(), correo: "", correoManana: false, version: 2 };
    try {
      var g = JSON.parse(localStorage.getItem(CLAVE));
      if (g && g.votos) {
        if (g.version !== 2) { g.ajustes = g.ajustes || {}; g.ajustes.ciegas = false; g.version = 2; }
        for (var k in base) if (!(k in g)) g[k] = base[k];
        for (var a in base.ajustes) if (!(a in g.ajustes)) g.ajustes[a] = base.ajustes[a];
        return g;
      }
    } catch (e) { /* sin almacenamiento */ }
    return base;
  }
  var estado = cargar();
  var temporizador = null;
  function guardar(sinSubir) {
    try { localStorage.setItem(CLAVE, JSON.stringify(estado)); } catch (e) { /* lleno o privado */ }
    if (!sinSubir) {
      clearTimeout(temporizador);
      temporizador = setTimeout(subirPerfil, 2500);
    }
  }
  function datosParaSubir() {
    var clics = {}, ids = Object.keys(estado.clics).slice(-80);
    ids.forEach(function (id) { clics[id] = estado.clics[id]; });
    return { votos: estado.votos, interes: estado.interes, clics: clics, temasOff: estado.temasOff, ajustes: estado.ajustes, juego: estado.juego };
  }

  // ================================================================== servidor
  function rpc(fn, cuerpo) {
    return fetch(SB + "/rest/v1/rpc/" + fn, {
      method: "POST",
      headers: { apikey: SB_KEY, Authorization: "Bearer " + SB_KEY, "Content-Type": "application/json" },
      body: JSON.stringify(cuerpo)
    }).then(function (r) {
      if (r.status === 404) { servidor = false; throw new Error("sin servidor"); }
      return r.text().then(function (t) {
        var j = null;
        try { j = t ? JSON.parse(t) : null; } catch (e) { j = null; }
        if (!r.ok) throw new Error((j && j.message) || ("HTTP " + r.status));
        servidor = true;
        return j;
      });
    });
  }
  function comprobarServidor() {
    if (servidor !== null) return Promise.resolve(servidor);
    return rpc("pan_leer_perfil", { p_codigo: estado.codigo }).then(function () { return true; }, function () { return servidor === true; });
  }
  function subirPerfil() {
    if (servidor === false) return;
    if (!Object.keys(estado.votos).length && !Object.keys(estado.interes).length && !estado.correoManana) return;
    rpc("pan_guardar_perfil", { p_codigo: estado.codigo, p_datos: datosParaSubir() }).catch(function () { /* se reintenta en el próximo cambio */ });
  }

  // ================================================================== utilidades
  function $(s, r) { return (r || document).querySelector(s); }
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
    return h < 24 ? "hace " + h + " h" : "hace " + Math.round(h / 24) + " d";
  }
  function coma(n, d) { return n.toFixed(d === undefined ? 1 : d).replace(".", ","); }
  function medio(id) { return datos.medios[id] || { nombre: id, escala: null, tramo: "centro" }; }
  function nota(m) { return m.escala == null ? "" : (m.estimada ? "≈" : "") + coma(m.escala); }
  function tramoDe(x) {
    var t = datos.escala.tramos;
    for (var i = 0; i < t.length; i++) if (x <= t[i].hasta) return t[i].id;
    return "der";
  }
  function ladoDe(tramo) {
    for (var i = 0; i < LADOS.length; i++) if (LADOS[i].tramos.indexOf(tramo) >= 0) return LADOS[i].id;
    return "centro";
  }
  function azar(semilla) {
    var h = 0;
    for (var i = 0; i < semilla.length; i++) h = (h * 31 + semilla.charCodeAt(i)) | 0;
    return function () { h = (h * 1103515245 + 12345) | 0; return ((h >>> 16) & 0x7fff) / 0x7fff; };
  }
  function aviso(texto) {
    var t = $("#toast");
    t.textContent = texto;
    t.hidden = false;
    clearTimeout(aviso.t);
    aviso.t = setTimeout(function () { t.hidden = true; }, 2600);
  }
  function copiar(texto) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(texto).then(function () { aviso("Enlace copiado"); }, function () { prompt("Copia esto:", texto); });
    } else {
      prompt("Copia esto:", texto);
    }
  }

  // ================================================================== perfil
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
    if (pesos < 2.5) return { listo: false, votos: n, porMedio: porMedio };
    var p = suma / pesos;
    return { listo: true, p: p, votos: n, tramo: tramoDe(p), firme: pesos >= 10, porMedio: porMedio };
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

  // ================================================================== datos
  function cargarDatos() {
    var param = new URLSearchParams(location.search).get("datos");
    var url = param || DATOS_URL + "?t=" + Math.floor(Date.now() / 3e5);
    return fetch(url, { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
  }
  function prepara(d) {
    datos = d; porId = {}; porArticulo = {};
    d.historias.forEach(function (h) {
      porId[h.id] = h;
      h.articulos.forEach(function (a) { porArticulo[a.id] = { a: a, h: h }; });
      var es = h.medios.map(function (m) { return medio(m).escala; }).filter(function (x) { return x != null; });
      h.media = es.length ? es.reduce(function (a, b) { return a + b; }, 0) / es.length : null;
      h.edad = horasDesde(h.ultima);
      var pbs = h.articulos.map(function (a) { return a.pb || 0; }).sort(function (a, b) { return a - b; });
      h.blandura = pbs.length ? pbs[Math.floor(pbs.length / 2)] : 0;
      h.lados = { izquierda: 0, centro: 0, derecha: 0 };
      h.medios.forEach(function (m) { if (medio(m).escala != null) h.lados[ladoDe(medio(m).tramo)]++; });
    });
  }
  function visibles() {
    return datos.historias.filter(function (h) {
      if (temaActivo !== "todos" && h.tema !== temaActivo) return false;
      if (temaActivo === "todos" && estado.temasOff[h.tema]) return false;
      if (estado.interes[h.id] && estado.interes[h.id].v < 0) return false;
      return true;
    });
  }

  // ================================================================== piezas
  function franja(h, conYo) {
    var filas = [], html = "";
    var lista = h.medios.map(function (m) { return { m: m, e: medio(m).escala, t: medio(m).tramo, est: medio(m).estimada }; })
      .filter(function (x) { return x.e != null; }).sort(function (a, b) { return a.e - b.e; });
    lista.forEach(function (x) {
      var fila = 0;
      while (filas[fila] != null && x.e - filas[fila] < 0.28) fila++;
      filas[fila] = x.e;
      var top = [7, 1, 13][Math.min(fila, 2)];
      html += '<span class="punto-medio p-' + x.t + (x.est ? " estimada" : "") + '" style="left:' + ((x.e - 1) / 9 * 100) + "%;top:" + top + 'px" title="' + esc(medio(x.m).nombre) + '"></span>';
    });
    if (conYo) {
      var pf = perfil();
      if (pf.listo) html += '<span class="marca-yo" style="left:' + ((pf.p - 1) / 9 * 100) + '%" title="Tú"></span>';
    }
    return '<div class="franja' + (conYo && perfil().listo ? " con-yo" : "") + '"><div class="eje">' + html + '</div><div class="rotulos"><span>← Izquierda</span><span>Centro</span><span>Derecha →</span></div></div>';
  }
  function recuento(h) {
    var partes = [];
    if (h.lados.izquierda) partes.push("<b>" + h.lados.izquierda + "</b> de izquierda");
    if (h.lados.centro) partes.push("<b>" + h.lados.centro + "</b> de centro");
    if (h.lados.derecha) partes.push("<b>" + h.lados.derecha + "</b> de derecha");
    return '<div class="recuento">' + (h.n_medios === 1 ? "1 medio: " : h.n_medios + " medios: ") + partes.join(" · ") + "</div>";
  }
  function avisos(h) {
    var a = "";
    if (h.punto_ciego === "derecha") a += '<span class="aviso izq">La derecha apenas lo cuenta</span>';
    if (h.punto_ciego === "izquierda") a += '<span class="aviso">La izquierda apenas lo cuenta</span>';
    if (h.verificadores && h.verificadores.length) a += '<span class="aviso verif">Hay un desmentido</span>';
    return a;
  }
  function tarjeta(h, extra) {
    return '<button class="tarjeta" data-historia="' + h.id + '">' +
      '<div class="meta"><span class="etiqueta">' + esc(datos.temas[h.tema] || h.tema) + "</span><span>" + hace(h.ultima) + "</span>" + avisos(h) + "</div>" +
      "<h3>" + esc(h.titulo) + "</h3>" + franja(h) + recuento(h) + (extra || "") + "</button>";
  }
  function vacio(texto) { return '<div class="vacio">' + texto + "</div>"; }
  function ctaJuego(texto) {
    return '<div class="cta tarjeta"><p>' + texto + '</p><button class="boton principal" data-accion="juego">Jugar: 5 titulares, 1 minuto</button></div>';
  }

  // ================================================================== vistas
  function pintarTemas() {
    var html = '<button class="chip' + (temaActivo === "todos" ? " activo" : "") + '" data-tema="todos">Todo</button>';
    Object.keys(datos.temas).forEach(function (t) {
      if (estado.temasOff[t] && temaActivo !== t) return;
      html += '<button class="chip' + (temaActivo === t ? " activo" : "") + '" data-tema="' + t + '">' + esc(datos.temas[t]) + "</button>";
    });
    $("#temas").innerHTML = html;
    $("#temas").style.display = vista === "perfil" ? "none" : "";
  }

  function vistaPortada() {
    var lista = visibles().filter(function (h) { return !estado.ajustes.soloVarios || h.n_medios >= 2; });
    lista.forEach(function (h) {
      var interes = estado.interes[h.id] && estado.interes[h.id].v > 0 ? 1.3 : 1;
      h.puntos = pesoTema(h.tema) * interes * (1 + Math.log(h.n_medios + 1) / Math.LN2) * Math.exp(-h.edad / 14) *
        (h.verificadores && h.verificadores.length ? 1.15 : 1) * (1 - 0.6 * h.blandura);
    });
    lista.sort(function (a, b) { return b.puntos - a.puntos; });
    var html = '<p class="explica">Cada noticia junta los titulares de todos los medios que la cuentan. Cada punto es un medio, colocado de izquierda a derecha. Toca una noticia para comparar los titulares.</p>';
    html += lista.slice(0, 80).map(function (h) { return tarjeta(h); }).join("");
    return lista.length ? html : vacio("No hay noticias con estos filtros.");
  }

  function vistaCalla() {
    var lista = visibles();
    var izq = lista.filter(function (h) { return h.punto_ciego === "derecha"; });
    var der = lista.filter(function (h) { return h.punto_ciego === "izquierda"; });
    var html = '<h2 class="titulo-vista">Lo que un lado calla</h2><p class="explica">Noticias que cuentan varios medios de un lado y casi ninguno del otro. Lo que no se cuenta también dice algo.</p>';
    html += '<h3 class="seccion-titulo">Lo que apenas cuenta la derecha</h3>';
    html += izq.length ? izq.map(function (h) { return tarjeta(h); }).join("") : vacio("Ahora mismo, nada.");
    html += '<h3 class="seccion-titulo">Lo que apenas cuenta la izquierda</h3>';
    html += der.length ? der.map(function (h) { return tarjeta(h); }).join("") : vacio("Ahora mismo, nada.");
    return html;
  }

  function vistaOtro() {
    var pf = perfil();
    var html = '<h2 class="titulo-vista">El otro lado</h2>';
    if (!pf.listo) {
      return html + '<p class="explica">Para enseñarte el otro lado, primero hay que saber cuál es el tuyo.</p>' +
        ctaJuego("Te enseñamos 5 noticias con titulares de distintos medios, sin decir de cuál es cada uno. Eliges el que más te convence y sale tu perfil.");
    }
    var p = pf.p;
    html += '<div class="segmentos">' + [["enfoque", "Otro enfoque"], ["fuera", "Fuera de tu burbuja"], ["dentro", "Solo en tu burbuja"]].map(function (m) {
      return '<button data-otro="' + m[0] + '" class="' + (modoOtro === m[0] ? "activo" : "") + '">' + m[1] + "</button>";
    }).join("") + "</div>";
    var lista = visibles().filter(function (h) { return h.n_medios >= 2; });
    var salida = [];

    if (modoOtro === "enfoque") {
      html += '<p class="explica">La misma noticia, contada por un medio alejado de tu perfil (' + coma(p) + '). Sin titulares sensacionalistas.</p>';
      lista.forEach(function (h) {
        var lejos = null, cerca = null;
        h.articulos.forEach(function (a) {
          var e = medio(a.medio).escala;
          if (e == null) return;
          var d = Math.abs(e - p);
          if (d >= 1.5 && a.amarillismo === 0 && (!lejos || d > lejos.d)) lejos = { a: a, d: d };
          if (!cerca || d < cerca.d) cerca = { a: a, d: d };
        });
        if (lejos) salida.push({ h: h, lejos: lejos.a, cerca: cerca && cerca.d < 1.2 ? cerca.a : null });
      });
      salida.sort(function (x, y) { return pesoTema(y.h.tema) * Math.exp(-y.h.edad / 14) - pesoTema(x.h.tema) * Math.exp(-x.h.edad / 14); });
      html += salida.length ? salida.slice(0, 60).map(function (s) {
        var extra = '<div class="contraste"><div class="quien">Así lo cuenta <b>' + esc(medio(s.lejos.medio).nombre) + "</b> (" + nota(medio(s.lejos.medio)) + ")</div><p>" + esc(s.lejos.titulo) + "</p>";
        if (s.cerca) extra += '<div class="quien">Y así uno de tus medios cercanos, <b>' + esc(medio(s.cerca.medio).nombre) + "</b></div><p>" + esc(s.cerca.titulo) + "</p>";
        return tarjeta(s.h, extra + "</div>");
      }).join("") : vacio("Ahora mismo no hay ninguna.");
    } else {
      var fuera = modoOtro === "fuera";
      html += '<p class="explica">' + (fuera
        ? "Noticias que solo cuentan medios alejados de tu perfil: lo que probablemente no te llega."
        : "Noticias que solo cuentan medios cercanos a tu perfil: lo que quizá solo ves tú.") + "</p>";
      lista.forEach(function (h) {
        var es = h.medios.map(function (m) { return medio(m).escala; }).filter(function (x) { return x != null; });
        if (es.length < 2) return;
        var ok = fuera
          ? es.every(function (e) { return e - p >= 1.5; }) || es.every(function (e) { return p - e >= 1.5; })
          : es.every(function (e) { return Math.abs(e - p) < 1.2; });
        if (ok) salida.push(h);
      });
      salida.sort(function (a, b) { return a.edad - b.edad; });
      html += salida.length ? salida.slice(0, 60).map(function (h) { return tarjeta(h); }).join("") : vacio("Ahora mismo no hay ninguna.");
    }
    return html;
  }

  function vistaPerfil() {
    var pf = perfil(), html = '<h2 class="titulo-vista">Mi perfil</h2>';
    html += '<div class="tarjeta">';
    if (pf.listo) {
      html += '<div class="cifra">' + coma(pf.p) + ' <small style="font:600 16px var(--sans)">' + NOMBRE_TRAMO[pf.tramo] + "</small></div>" +
        '<div class="escala"><div class="yo" style="left:' + ((pf.p - 1) / 9 * 100) + '%"></div></div>' +
        '<div class="escala-num"><span>1 · izquierda</span><span>10 · derecha</span></div>' +
        '<p class="explica" style="margin:6px 0 0">' + (pf.firme ? "" : "Aún orientativo. ") +
        "Sale de " + pf.votos + " votos a titulares («Me convence / No»), de lo que abres y de lo que marcas como interesante. Mide qué enfoques te convencen, no a quién votas.</p>" +
        '<button class="boton ancho" data-accion="juego">Repetir el juego de 5 titulares</button>';
    } else {
      html += '<p style="margin:0">Todavía no hay datos para calcular tu perfil.</p>' +
        '<button class="boton principal ancho" data-accion="juego">Jugar: 5 titulares, 1 minuto</button>' +
        '<p class="explica" style="margin:10px 0 0">También se va formando solo cuando votas titulares con «Me convence / No».</p>';
    }
    html += "</div>";

    var medios = Object.keys(pf.porMedio).map(function (m) { return { m: m, si: pf.porMedio[m].si, no: pf.porMedio[m].no }; });
    if (medios.length) {
      medios.sort(function (a, b) { return (b.si - b.no) - (a.si - a.no); });
      html += '<h3 class="seccion-titulo">Qué medios te convencen</h3><div class="tarjeta">' + medios.map(function (x) {
        return '<div class="fila"><span><i class="punto p-' + medio(x.m).tramo + '"></i>' + esc(medio(x.m).nombre) + "</span><span>👍 " + x.si + " · 👎 " + x.no + "</span></div>";
      }).join("") + "</div>";
    }

    // Correo de la mañana
    html += '<h3 class="seccion-titulo">Correo de la mañana</h3><div class="tarjeta">';
    if (servidor === false) {
      html += '<p class="explica" style="margin:0">Todavía no está activado. Pronto podrás apuntarte aquí.</p>';
    } else if (estado.correoManana) {
      html += '<p style="margin:0">Te llega cada mañana a <b>' + esc(estado.correo) + "</b>.</p>" +
        '<button class="boton ancho" data-accion="baja">Darme de baja</button>';
    } else {
      html += '<p class="explica" style="margin:0 0 8px">Cada mañana: las noticias del día contadas por los dos lados, titulares de tus medios con su contrario, lo que un lado calla y los desmentidos.</p>' +
        '<div class="fila-form"><input type="email" id="correo" placeholder="tu@correo.com" value="' + esc(estado.correo) + '" autocomplete="email">' +
        '<button class="boton principal" data-accion="suscribir">Apuntarme</button></div>' +
        '<p class="explica" style="margin:8px 0 0">Tu correo solo se usa para enviarte este boletín. Cada correo trae un enlace para darte de baja.</p>';
    }
    html += "</div>";

    // Otros dispositivos
    var enlace = location.origin + location.pathname + "?perfil=" + estado.codigo;
    html += '<h3 class="seccion-titulo">Tu perfil en otro dispositivo</h3><div class="tarjeta">';
    if (servidor === false) {
      html += '<p class="explica" style="margin:0">Todavía no está activado.</p>';
    } else {
      html += '<p class="explica" style="margin:0">Este es tu código personal. Ábrelo en otro móvil u ordenador y tendrás los mismos votos. No lo compartas: quien lo tenga puede cambiar tu perfil.</p>' +
        '<div class="codigo">' + esc(estado.codigo) + "</div>" +
        '<button class="boton" data-accion="copiar-enlace" data-enlace="' + esc(enlace) + '">Copiar enlace</button>' +
        '<p class="explica" style="margin:12px 0 0">¿Ya tienes un código de otro dispositivo?</p>' +
        '<div class="fila-form"><input type="text" id="codigo-otro" placeholder="xxxxxx-xxxxxx-xxxxxx" autocapitalize="off" autocomplete="off">' +
        '<button class="boton" data-accion="usar-codigo">Usar</button></div>';
    }
    html += "</div>";

    html += '<h3 class="seccion-titulo">Temas</h3><div class="tarjeta">' + Object.keys(datos.temas).map(function (t) {
      return '<label class="interruptor"><span>' + esc(datos.temas[t]) + '</span><input type="checkbox" data-tema-onoff="' + t + '"' + (estado.temasOff[t] ? "" : " checked") + "></label>";
    }).join("") + '<p class="explica" style="margin:8px 0 0">Con «Más / Menos» al final de cada noticia, la portada se adapta sola.</p></div>';

    var aj = estado.ajustes;
    html += '<h3 class="seccion-titulo">Ajustes</h3><div class="tarjeta">' +
      interruptor("ciegas", "Modo a ciegas: ocultar el medio hasta que votes su titular", aj.ciegas) +
      interruptor("soloVarios", "Solo noticias que cuentan varios medios", aj.soloVarios) + "</div>";

    html += '<h3 class="seccion-titulo">De dónde sale la posición de cada medio</h3><div class="tarjeta"><p class="explica" style="margin:0 0 8px">' +
      "Es la nota media que la ciudadanía pone a cada medio en la escala del 1 (izquierda) al 10 (derecha) del " +
      '<a href="' + esc(datos.escala.enlace) + '" target="_blank" rel="noopener">' + esc(datos.escala.fuente) + "</a>. " +
      "No es una opinión de la app: es lo que percibe la gente encuestada (15.017 entrevistas). Los cortes entre tramos son una convención: izquierda por debajo de 4, centroizquierda de 4 a 4,99, centro de 5 a 6, centroderecha hasta 7 y derecha por encima. Como referencia, en esa misma encuesta la ciudadanía se sitúa de media en 4,97.</p>" +
      '<table class="medios">' + Object.keys(datos.medios).filter(function (m) { return datos.medios[m].escala != null; })
        .sort(function (a, b) { return datos.medios[a].escala - datos.medios[b].escala; })
        .map(function (m) {
          var x = datos.medios[m];
          return '<tr><td><i class="punto p-' + x.tramo + (x.estimada ? " estimada" : "") + '"></i>' + esc(x.nombre) + '</td><td style="color:var(--suave);font-size:12px">' + esc(x.origen) + "</td><td>" + (x.estimada ? "≈" : "") + coma(x.escala, 2) + "</td></tr>";
        }).join("") + "</table>" +
      (datos.escala.nota_estimadas ? '<p class="explica" style="margin:10px 0 0"><span class="punto estimada p-centro" style="vertical-align:-1px"></span>' + esc(datos.escala.nota_estimadas) + "</p>" : "") +
      '<p class="explica" style="margin:10px 0 0">Verificadores (no cuentan en la escala): ' +
      Object.keys(datos.medios).filter(function (m) { return datos.medios[m].escala == null; }).map(function (m) { return esc(datos.medios[m].nombre); }).join(", ") +
      ". Se descartan la opinión, el ocio, los deportes y las piezas de consejos.</p></div>";

    html += '<h3 class="seccion-titulo">Tus datos</h3><div class="tarjeta"><p class="explica" style="margin:0">' +
      "<b>Qué se guarda:</b> tus votos, los temas que eliges y lo que abres, en este navegador" +
      (servidor === false ? "." : " y en el servidor de la app (Supabase, en la UE), con tu código personal. No se guarda tu nombre ni nada que te identifique, salvo el correo si te apuntas.") +
      "</p><p class=\"explica\" style=\"margin:8px 0 0\"><b>Para qué:</b> calcular tu perfil, tenerlo en otros dispositivos y mandarte el correo de la mañana si lo pides. Nadie más ve tus votos y no se comparten con nadie.</p>" +
      '<p class="explica" style="margin:8px 0 0"><b>Cómo borrarlo:</b> con el botón de abajo se borra todo, aquí y en el servidor. Para dejar solo el correo, «Darme de baja».</p>' +
      '<button class="boton peligro ancho" id="borrar">Borrar mis datos</button></div>';
    html += '<div class="pie"><button class="enlace-boton" data-accion="intro">Ver otra vez cómo funciona</button></div>';
    return html;
  }
  function interruptor(clave, texto, valor) {
    return '<label class="interruptor"><span>' + texto + '</span><input type="checkbox" data-ajuste="' + clave + '"' + (valor ? " checked" : "") + "></label>";
  }

  function pintar() {
    if (!datos) return;
    pintarTemas();
    $("#vista").innerHTML = { portada: vistaPortada, calla: vistaCalla, otro: vistaOtro, perfil: vistaPerfil }[vista]();
    Array.prototype.forEach.call(document.querySelectorAll(".pestanas button"), function (b) {
      b.classList.toggle("activa", b.getAttribute("data-vista") === vista);
    });
  }

  // ================================================================== detalle
  var avisoAbierto = false, avisoTipo = null;
  function abrir(id) {
    var h = porId[id];
    if (!h) return;
    avisoAbierto = false; avisoTipo = null;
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
    pintar();
  }

  function pintarDetalle(h) {
    var pf = perfil(), ciegas = estado.ajustes.ciegas;
    var arts = h.articulos.filter(function (a) { return medio(a.medio).escala != null; });
    var verifs = h.articulos.filter(function (a) { return medio(a.medio).escala == null; });

    var html = '<div class="meta"><span class="etiqueta">' + esc(datos.temas[h.tema] || h.tema) + "</span><span>" + hace(h.ultima) + "</span>" + avisos(h) + "</div>" +
      '<h2 id="hoja-titulo">' + esc(h.titulo) + "</h2>" + franja(h, true) + recuento(h);
    if (h.resumen) html += '<p class="resumen">' + esc(h.resumen) + "</p>";

    if (pf.listo && !ciegas && arts.length >= 2) {
      var cerca = null, lejos = null;
      arts.forEach(function (a) {
        var d = Math.abs(medio(a.medio).escala - pf.p);
        if (!cerca || d < cerca.d) cerca = { a: a, d: d };
        if (!lejos || d > lejos.d) lejos = { a: a, d: d };
      });
      if (cerca && lejos && cerca.a.medio !== lejos.a.medio) {
        html += '<div class="caja"><div class="quien"><span class="verde">El más cercano a ti</span> · ' + esc(medio(cerca.a.medio).nombre) + "</div><p>" + esc(cerca.a.titulo) + "</p>" +
          '<div class="quien"><span class="rojo">El más lejano</span> · ' + esc(medio(lejos.a.medio).nombre) + "</div><p>" + esc(lejos.a.titulo) + "</p></div>";
      }
    }

    if (verifs.length) {
      html += '<div class="bloque-lado"><div class="meta"><i class="punto p-verificador"></i><span class="etiqueta">Verificación</span></div>' +
        verifs.map(function (a) { return titular(a, false); }).join("") + "</div>";
    }

    if (ciegas) {
      html += '<h3 class="seccion-titulo">Titulares a ciegas</h3><p class="explica" style="margin:0 0 10px">Vota antes de saber de qué medio es cada uno. Al votar se descubre.</p>';
      var r = azar(h.id), copia = arts.slice();
      copia.forEach(function (a) { a._orden = r(); });
      copia.sort(function (a, b) { return a._orden - b._orden; });
      html += copia.map(function (a) { return titular(a, true); }).join("");
    } else {
      html += '<h3 class="seccion-titulo">Cómo lo cuenta cada lado</h3>';
      LADOS.forEach(function (lado) {
        var grupo = arts.filter(function (a) { return lado.tramos.indexOf(medio(a.medio).tramo) >= 0; });
        html += '<div class="bloque-lado"><div class="meta"><i class="punto p-' + (lado.id === "izquierda" ? "izq" : lado.id === "derecha" ? "der" : "centro") + '"></i><span class="etiqueta">' + lado.nombre + "</span>" +
          (grupo.length ? "" : "<span>Ningún medio de este lado la cuenta</span>") + "</div>" +
          grupo.map(function (a) { return titular(a, false); }).join("") + "</div>";
      });
    }

    var iv = estado.interes[h.id] ? estado.interes[h.id].v : 0, nombreTema = datos.temas[h.tema] || "este tema";
    html += '<h3 class="seccion-titulo">¿Quieres ver más noticias así?</h3><div class="dos">' +
      '<button data-interes="1" class="' + (iv > 0 ? "si" : "") + '">Más de ' + esc(nombreTema) + "</button>" +
      '<button data-interes="-1" class="' + (iv < 0 ? "no" : "") + '">Menos de ' + esc(nombreTema) + "</button></div>";

    html += '<div style="margin-top:14px">';
    if (!avisoAbierto) {
      html += '<button class="enlace-boton" data-accion="abrir-aviso">¿Algo raro? Avisar de un fallo</button>';
    } else {
      html += '<h3 class="seccion-titulo">¿Qué pasa con esta noticia?</h3><div class="opciones-aviso">' +
        [["mezcla", "Mezcla noticias distintas"], ["no_noticia", "Es opinión o no es una noticia seria"], ["medio", "Un medio está mal clasificado"], ["otro", "Otra cosa"]].map(function (o) {
          return '<button data-tipo-aviso="' + o[0] + '" class="' + (avisoTipo === o[0] ? "elegido" : "") + '">' + o[1] + "</button>";
        }).join("") + '</div><textarea id="aviso-texto" rows="2" placeholder="Si quieres, cuéntalo (opcional)"></textarea>' +
        '<button class="boton principal ancho" data-accion="enviar-aviso"' + (avisoTipo ? "" : " disabled") + ">Enviar aviso</button>";
    }
    html += "</div>";
    $("#hoja-contenido").innerHTML = html;
  }

  function titular(a, ciegas) {
    var m = medio(a.medio);
    var voto = estado.votos[a.id] ? estado.votos[a.id].v : 0;
    var visto = !ciegas || voto !== 0 || estado.clics[a.id];
    var cabecera = visto ? "<b>" + esc(m.nombre) + "</b>" + (m.escala != null ? " · " + nota(m) : "") : "Medio oculto";
    var amarillo = a.amarillismo >= 2 ? ' · <span class="rojo" style="font-weight:600">titular sensacionalista</span>' : "";
    var votos = m.escala == null ? "" :
      '<span class="votos"><button data-voto="1" data-art="' + a.id + '" class="' + (voto > 0 ? "si" : "") + '">👍 Me convence</button>' +
      '<button data-voto="-1" data-art="' + a.id + '" class="' + (voto < 0 ? "no" : "") + '">👎 No</button></span>';
    return '<div class="titular ' + (visto ? "b-" + m.tramo : "oculto") + '">' +
      '<div class="medio">' + cabecera + " · " + hace(a.fecha) + amarillo + "</div>" +
      "<p>" + esc(a.titulo) + "</p>" +
      '<div class="acciones"><a href="' + esc(a.enlace) + '" target="_blank" rel="noopener" data-clic="' + a.id + '">Leer' + (visto ? " en " + esc(m.nombre) : "") + " ↗</a>" + votos + "</div></div>";
  }

  // ================================================================== bienvenida
  var PASOS = [
    { t: "La misma noticia, todos los medios",
      x: "Panorama junta los titulares de 18 periódicos, radios y televisiones nacionales sobre cada noticia, para que veas de un vistazo cómo la cuenta cada uno." },
    { t: "De izquierda a derecha",
      x: "Cada punto es un medio, colocado donde lo sitúa la ciudadanía en la escala del CIS, del 1 (izquierda) al 10 (derecha). Si todos los puntos están a un lado, solo lo está contando ese lado." },
    { t: "Tu perfil",
      x: "Vota «Me convence» o «No» en los titulares. Con eso la app sabe qué enfoques te convencen, te marca el titular más cercano y el más lejano a ti, y te enseña el otro lado. Tus votos son tuyos: se quedan en tu móvil." }
  ];
  function abrirIntro(paso) {
    paso = paso || 0;
    var p = PASOS[paso], ultimo = paso === PASOS.length - 1, ilustra = "";
    if (paso === 1 && datos) {
      var ej = datos.historias.filter(function (h) { return h.n_medios >= 5 && h.lados.izquierda >= 2 && h.lados.derecha >= 2; })[0] ||
        datos.historias.filter(function (h) { return h.n_medios >= 5; })[0];
      if (ej) ilustra = '<div class="ilustra"><div style="font:600 15px/1.3 var(--serif);margin-bottom:8px">' + esc(ej.titulo) + "</div>" + franja(ej) + recuento(ej) + "</div>";
    }
    $("#capa").innerHTML = '<div class="capa-cuerpo"><div class="pasos">' + PASOS.map(function (_, i) { return '<i class="' + (i === paso ? "on" : "") + '"></i>'; }).join("") + "</div>" +
      "<h2>" + p.t + '</h2><div class="texto">' + p.x + "</div>" + ilustra + '<div class="abajo">' +
      (ultimo
        ? '<button class="boton principal ancho" data-accion="juego">Empezar con un juego de 5 titulares</button><button class="boton ancho" data-accion="cerrar-capa">Ir a la portada</button>'
        : '<button class="boton principal ancho" data-paso="' + (paso + 1) + '">Siguiente</button><button class="saltar" data-accion="cerrar-capa">Saltar</button>') +
      "</div></div>";
    $("#capa").hidden = false;
    $("#capa").scrollTop = 0;
    estado.intro = true;
    guardar(true);
  }
  function cerrarCapa() { $("#capa").hidden = true; pintar(); }

  // ================================================================== juego de 5 titulares
  var juego = null;
  // Palabras con contenido de un titular (para medir cuánto se parecen dos titulares)
  var VACIAS = " el la los las un una unos unas de del al a en y o que se su sus por para con sin sobre tras entre ante como mas más no lo le les es son ha han hay ser este esta esto ese esa pero ";
  function palabrasDe(t) {
    var limpio = t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9ñ ]/g, " ");
    var out = {};
    limpio.split(/\s+/).forEach(function (w) { if (w.length > 2 && VACIAS.indexOf(" " + w + " ") < 0) out[w] = 1; });
    return out;
  }
  function parecido(a, b) {
    var pa = palabrasDe(a), pb = palabrasDe(b), comunes = 0, total = 0, w;
    for (w in pa) { total++; if (pb[w]) comunes++; }
    for (w in pb) if (!pa[w]) total++;
    return total ? comunes / total : 1;
  }
  function prepararJuego() {
    var r = azar(String(Date.now()));
    var util = function (a) {
      return medio(a.medio).escala != null && a.amarillismo === 0 && a.titulo.length > 35 &&
        !/en directo|última hora|ultima hora|\| directo/i.test(a.titulo);
    };
    var candidatas = [];
    datos.historias.forEach(function (h) {
      if (!(h.n_medios >= 3 && h.lados.izquierda >= 1 && h.lados.derecha >= 1 && h.blandura < 0.5 && h.edad < 30 &&
        ["espana", "internacional", "economia", "sociedad"].indexOf(h.tema) >= 0)) return;
      var buenos = h.articulos.filter(util);
      var izq = buenos.filter(function (a) { return ladoDe(medio(a.medio).tramo) === "izquierda"; });
      var der = buenos.filter(function (a) { return ladoDe(medio(a.medio).tramo) === "derecha"; });
      var cen = buenos.filter(function (a) { return ladoDe(medio(a.medio).tramo) === "centro"; });
      if (!izq.length || !der.length) return;
      // el par izquierda-derecha con titulares más distintos
      var mejor = null;
      izq.forEach(function (a) {
        der.forEach(function (b) {
          var p = parecido(a.titulo, b.titulo);
          if (!mejor || p < mejor.p) mejor = { p: p, a: a, b: b };
        });
      });
      if (mejor.p > 0.45) return; // demasiado parecidos: no sirven para elegir
      var op = [mejor.a, mejor.b];
      // y, si lo hay, un titular de centro distinto de los dos
      var tercero = null;
      cen.forEach(function (c) {
        var p = Math.max(parecido(c.titulo, mejor.a.titulo), parecido(c.titulo, mejor.b.titulo));
        if (p < 0.45 && (!tercero || p < tercero.p)) tercero = { p: p, c: c };
      });
      if (tercero) op.push(tercero.c);
      candidatas.push({ h: h, op: op, distancia: 1 - mejor.p });
    });
    // las noticias con titulares más distintos, con un poco de azar y sin repetir tema más de dos veces
    candidatas.forEach(function (c) { c.orden = c.distancia + 0.15 * r() + 0.02 * c.h.n_medios; });
    candidatas.sort(function (a, b) { return b.orden - a.orden; });
    var rondas = [], porTema = {};
    candidatas.forEach(function (c) {
      if (rondas.length >= 5 || (porTema[c.h.tema] || 0) >= 2) return;
      porTema[c.h.tema] = (porTema[c.h.tema] || 0) + 1;
      c.op.forEach(function (a) { a._r = r(); });
      c.op.sort(function (a, b) { return a._r - b._r; });
      rondas.push({ h: c.h, op: c.op });
    });
    return rondas;
  }
  function abrirJuego() {
    if (!datos) return;
    var rondas = prepararJuego();
    if (rondas.length < 3) { aviso("Ahora mismo no hay noticias suficientes para el juego"); return; }
    juego = { rondas: rondas, i: 0, elegidos: [] };
    $("#capa").hidden = false;
    pintarJuego();
  }
  function pintarJuego() {
    var ronda = juego.rondas[juego.i];
    if (!ronda) return pintarFinJuego();
    $("#capa").innerHTML = '<div class="capa-cuerpo"><div class="pasos">' + juego.rondas.map(function (_, i) { return '<i class="' + (i <= juego.i ? "on" : "") + '"></i>'; }).join("") + "</div>" +
      '<div class="meta" style="margin-top:14px"><span class="etiqueta">' + (juego.i + 1) + " de " + juego.rondas.length + "</span><span>" + esc(datos.temas[ronda.h.tema] || "") + "</span></div>" +
      '<h2>¿Qué titular te convence más?</h2><p class="explica" style="margin:0 0 14px">Es la misma noticia contada por medios distintos. Hasta el final no sabrás cuál es cuál.</p>' +
      ronda.op.map(function (a, k) { return '<button class="opcion-juego" data-eleccion="' + k + '">' + esc(a.titulo) + "</button>"; }).join("") +
      '<div class="abajo"><button class="saltar" data-accion="saltar-ronda">Ninguno me convence, siguiente</button><br><button class="saltar" data-accion="cerrar-capa">Salir del juego</button></div></div>';
    $("#capa").scrollTop = 0;
  }
  function elegir(k) {
    var ronda = juego.rondas[juego.i];
    ronda.op.forEach(function (a, j) {
      estado.votos[a.id] = { v: j === k ? 1 : -1, medio: a.medio, escala: medio(a.medio).escala, tema: ronda.h.tema, t: Date.now(), juego: true };
    });
    juego.elegidos.push({ a: ronda.op[k], h: ronda.h });
    guardar();
    juego.i++;
    pintarJuego();
  }
  function pintarFinJuego() {
    estado.juego = true;
    guardar();
    var pf = perfil();
    var html = '<div class="capa-cuerpo"><h2>Tus elecciones</h2>' +
      (juego.elegidos.length ? juego.elegidos.map(function (e) {
        var m = medio(e.a.medio);
        return '<div class="titular b-' + m.tramo + '"><div class="medio"><b>' + esc(m.nombre) + "</b> · " + NOMBRE_TRAMO[m.tramo] + " (" + nota(m) + ")</div><p>" + esc(e.a.titulo) + "</p></div>";
      }).join("") : '<p class="explica">No has elegido ninguno.</p>');
    if (pf.listo) {
      html += '<div class="ilustra"><div class="cifra">' + coma(pf.p) + ' <small style="font:600 16px var(--sans)">' + NOMBRE_TRAMO[pf.tramo] + "</small></div>" +
        '<div class="escala"><div class="yo" style="left:' + ((pf.p - 1) / 9 * 100) + '%"></div></div><div class="escala-num"><span>1 · izquierda</span><span>10 · derecha</span></div>' +
        '<p class="explica" style="margin:4px 0 0">Es un primer cálculo. Se afina cada vez que votas un titular.</p></div>';
    }
    html += '<div class="abajo"><button class="boton principal ancho" data-accion="ver-otro">Ver el otro lado</button><button class="boton ancho" data-accion="cerrar-capa">Ir a la portada</button></div></div>';
    $("#capa").innerHTML = html;
    $("#capa").scrollTop = 0;
  }

  // ================================================================== eventos
  var SELECTOR = "[data-historia],[data-vista],[data-tema],[data-otro],[data-voto],[data-interes],[data-cerrar],[data-clic],[data-accion],[data-paso],[data-eleccion],[data-tipo-aviso],#borrar";
  document.addEventListener("click", function (ev) {
    var el = ev.target.closest ? ev.target.closest(SELECTOR) : null;
    if (!el) return;
    var accion = el.getAttribute("data-accion");

    if (el.hasAttribute("data-historia")) return abrir(el.getAttribute("data-historia"));
    if (el.hasAttribute("data-cerrar")) return cerrar();
    if (el.hasAttribute("data-vista")) { vista = el.getAttribute("data-vista"); pintar(); window.scrollTo(0, 0); return; }
    if (el.hasAttribute("data-tema")) { temaActivo = el.getAttribute("data-tema"); pintar(); return; }
    if (el.hasAttribute("data-otro")) { modoOtro = el.getAttribute("data-otro"); pintar(); return; }
    if (el.hasAttribute("data-paso")) return abrirIntro(Number(el.getAttribute("data-paso")));
    if (el.hasAttribute("data-eleccion")) return elegir(Number(el.getAttribute("data-eleccion")));

    var abierta = porId[(location.hash || "").slice(1)];
    if (el.hasAttribute("data-voto")) {
      var id = el.getAttribute("data-art"), v = Number(el.getAttribute("data-voto")), enc = porArticulo[id];
      if (!enc) return;
      if (estado.votos[id] && estado.votos[id].v === v) delete estado.votos[id];
      else {
        estado.votos[id] = { v: v, medio: enc.a.medio, escala: medio(enc.a.medio).escala, tema: enc.h.tema, t: Date.now() };
        if (Object.keys(estado.votos).length === 3) aviso("Con unos pocos votos más sale tu perfil");
      }
      guardar();
      pintarDetalle(enc.h);
      return;
    }
    if (el.hasAttribute("data-interes") && abierta) {
      var vi = Number(el.getAttribute("data-interes")), nombre = datos.temas[abierta.tema] || "este tema";
      if (estado.interes[abierta.id] && estado.interes[abierta.id].v === vi) delete estado.interes[abierta.id];
      else {
        estado.interes[abierta.id] = { v: vi, tema: abierta.tema, media: abierta.media, t: Date.now() };
        aviso(vi > 0 ? "Verás más de " + nombre : "Verás menos de " + nombre);
      }
      guardar();
      pintarDetalle(abierta);
      return;
    }
    if (el.hasAttribute("data-clic")) {
      var cid = el.getAttribute("data-clic"), e2 = porArticulo[cid];
      if (e2) {
        estado.clics[cid] = { medio: e2.a.medio, escala: medio(e2.a.medio).escala, t: Date.now() };
        guardar();
        setTimeout(function () { pintarDetalle(e2.h); }, 300);
      }
      return; // el enlace se abre igual
    }
    if (el.hasAttribute("data-tipo-aviso")) {
      avisoTipo = el.getAttribute("data-tipo-aviso");
      var texto = $("#aviso-texto") ? $("#aviso-texto").value : "";
      pintarDetalle(abierta);
      if ($("#aviso-texto")) $("#aviso-texto").value = texto;
      return;
    }
    if (el.id === "borrar") {
      if (el.getAttribute("data-seguro")) {
        var codigoViejo = estado.codigo;
        var borrarLocal = function (msg) {
          clearTimeout(temporizador);
          try { localStorage.removeItem(CLAVE); } catch (e) { /* nada */ }
          estado = cargar();
          estado.intro = true;
          guardar(true);
          pintar();
          aviso(msg);
        };
        if (servidor === false) return borrarLocal("Datos borrados");
        el.textContent = "Borrando…";
        rpc("pan_borrar_perfil", { p_codigo: codigoViejo })
          .then(function () { borrarLocal("Datos borrados aquí y en el servidor"); },
            function () {
              if (servidor === false) return borrarLocal("Datos borrados");
              el.textContent = "No se ha podido borrar del servidor. Pulsa para reintentar";
              el.removeAttribute("data-seguro");
            });
      } else {
        el.setAttribute("data-seguro", "1");
        el.textContent = "Pulsa otra vez para borrar todo";
      }
      return;
    }

    switch (accion) {
      case "intro": return abrirIntro(0);
      case "juego": return abrirJuego();
      case "cerrar-capa": return cerrarCapa();
      case "saltar-ronda": juego.i++; return pintarJuego();
      case "ver-otro": vista = "otro"; cerrarCapa(); window.scrollTo(0, 0); return;
      case "abrir-aviso": avisoAbierto = true; return pintarDetalle(abierta);
      case "enviar-aviso":
        if (!abierta || !avisoTipo) return;
        rpc("pan_avisar", { p_historia: abierta.id, p_articulo: null, p_tipo: avisoTipo, p_comentario: ($("#aviso-texto").value || "").slice(0, 500), p_codigo: estado.codigo })
          .then(function () { aviso("Gracias, aviso enviado"); }, function () { aviso(servidor === false ? "Los avisos aún no están activados" : "No se ha podido enviar"); });
        avisoAbierto = false; avisoTipo = null;
        return pintarDetalle(abierta);
      case "suscribir":
        var correo = ($("#correo").value || "").trim();
        if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(correo)) { aviso("Ese correo no parece válido"); return; }
        rpc("pan_guardar_perfil", { p_codigo: estado.codigo, p_datos: datosParaSubir() })
          .then(function () { return rpc("pan_suscribir", { p_codigo: estado.codigo, p_correo: correo, p_activo: true }); })
          .then(function () { estado.correo = correo; estado.correoManana = true; guardar(true); pintar(); aviso("¡Apuntado! Mañana te llega el primero"); },
            function (e) { aviso(servidor === false ? "El correo aún no está activado" : "No se ha podido: " + e.message); });
        return;
      case "baja":
        rpc("pan_suscribir", { p_codigo: estado.codigo, p_correo: estado.correo, p_activo: false })
          .then(function () { estado.correoManana = false; guardar(true); pintar(); aviso("Te has dado de baja"); }, function () { aviso("No se ha podido, prueba otra vez"); });
        return;
      case "copiar-enlace": return copiar(el.getAttribute("data-enlace"));
      case "usar-codigo":
        var cod = ($("#codigo-otro").value || "").trim().toLowerCase();
        if (cod.length < 20) { aviso("El código tiene 20 caracteres"); return; }
        return cargarPerfilRemoto(cod);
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
  document.addEventListener("keydown", function (ev) {
    if (ev.key !== "Escape") return;
    if (!$("#capa").hidden) cerrarCapa(); else if (!$("#hoja").hidden) cerrar();
  });
  window.addEventListener("popstate", function () {
    var id = (location.hash || "").slice(1);
    if (id && porId[id]) abrir(id); else if (!$("#hoja").hidden) cerrar(true);
  });

  // ================================================================== perfil remoto
  function cargarPerfilRemoto(codigo) {
    return rpc("pan_leer_perfil", { p_codigo: codigo }).then(function (r) {
      if (!r || !r.datos) { aviso("No hay ningún perfil con ese código"); return; }
      var d = r.datos;
      estado.codigo = codigo;
      estado.votos = d.votos || {}; estado.interes = d.interes || {}; estado.clics = d.clics || {};
      estado.temasOff = d.temasOff || {}; estado.ajustes = d.ajustes || estado.ajustes; estado.juego = !!d.juego;
      estado.correo = r.correo || ""; estado.correoManana = !!r.correo_manana;
      estado.intro = true;
      guardar(true);
      pintar();
      aviso("Perfil cargado en este dispositivo");
    }, function () { aviso(servidor === false ? "Aún no está activado" : "No se ha podido cargar el perfil"); });
  }
  function parametrosIniciales() {
    var u = new URLSearchParams(location.search), cambio = false;
    var perfilParam = u.get("perfil"), baja = u.get("baja");
    if (perfilParam) {
      u.delete("perfil"); cambio = true;
      estado.intro = true;
      if (perfilParam.toLowerCase() !== estado.codigo) cargarPerfilRemoto(perfilParam.toLowerCase());
    }
    if (baja) {
      u.delete("baja"); cambio = true;
      rpc("pan_baja", { p_codigo: baja }).then(function () {
        if (baja === estado.codigo) { estado.correoManana = false; guardar(true); }
        aviso("Te has dado de baja del correo de la mañana");
      }, function () { aviso("No se ha podido tramitar la baja"); });
    }
    if (cambio) history.replaceState(null, "", location.pathname + (u.toString() ? "?" + u.toString() : "") + location.hash);
  }

  // ================================================================== arranque
  function arrancar() {
    cargarDatos().then(function (d) {
      prepara(d);
      var varios = d.historias.filter(function (h) { return h.n_medios >= 2; }).length;
      $("#actualizado").textContent = "Actualizado " + hace(d.generado) + " · " + varios + " noticias";
      pintar();
      var id = (location.hash || "").slice(1);
      if (id && porId[id]) abrir(id);
      else if (!estado.intro && !Object.keys(estado.votos).length) abrirIntro(0);
    }).catch(function (e) {
      $("#actualizado").textContent = "No se han podido cargar las noticias";
      $("#vista").innerHTML = vacio("No se han podido cargar las noticias (" + esc(e.message) + ").<br><button class='boton' onclick='location.reload()'>Reintentar</button>");
    });
  }
  parametrosIniciales();
  comprobarServidor().then(function () { if (vista === "perfil") pintar(); });
  arrancar();
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible" && datos && horasDesde(datos.generado) > 1.2 && $("#hoja").hidden && $("#capa").hidden) arrancar();
  });
})();
