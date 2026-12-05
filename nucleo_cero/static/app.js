/* Núcleo Cero · interfaz (Cargar → Mejorar → Exportar). Sin dependencias. */
'use strict';

const API = '/api/v1';
const NIVELES = {
  sutil: ['Sutil', 'Limpia y afina sin cambiar el carácter de la foto. Lo más fiel al original.'],
  equilibrado: ['Equilibrado', 'Quita ruido y bloques de compresión y recupera nitidez. Recomendado para fotos de WhatsApp.'],
  intenso: ['Intenso', 'Máxima recuperación. Con poca información real puede inventar detalle: revisa las caras.'],
};
const TIPOS = [
  ['apariencia', 'Apariencia', 'Quita ruido y bloques de compresión.', 'spark'],
  ['iluminacion', 'Iluminación', 'Equilibra sombras y luces.', 'sun'],
  ['pixelado', 'Pixelado', 'Recupera nitidez en fotos pequeñas.', 'grid'],
  ['estructura', 'Estructura', 'Define bordes y texturas.', 'layers'],
];
const AJUSTES_BASE = { nivel: 'equilibrado', apariencia: true, iluminacion: false, pixelado: false, estructura: true, proteger_caras: true, solo_matematica: false, suavizar_bordes: false };
const METODOS = { tv_rl: 'Variación total + Richardson-Lucy', tv: 'Variación total', tv_bordes_rl: 'Variación total + bordes (DCCI) + Richardson-Lucy', tv_bordes: 'Variación total + bordes (DCCI)', bicubica: 'Bicúbica + enfoque' };
const ESTADOS = {
  subida: ['Sin mejorar', 'e-subida'], en_cola: ['En cola', 'e-cola'], procesando: ['Procesando…', 'e-proc'],
  lista: ['Mejorada', 'e-lista'], error: ['Error', 'e-error'],
};

const S = {
  cfg: null, fotos: [], sel: null, ajustes: {},
  vista: 50, zoom: 'fit', mostrarCaras: true,
  subiendo: null, errores: [],
  exp: { formato: 'jpg', calidad: 88, ancho: null, web: true, webp: false, archivos: null, generando: false },
};
const $ = (s, r = document) => r.querySelector(s);
const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const foto = () => S.fotos.find(f => f.id === S.sel) || null;
const ajustesDe = f => S.ajustes[f.id] || (S.ajustes[f.id] = { ...AJUSTES_BASE, ...f.ajustes_aplicados });
const listas = () => S.fotos.filter(f => f.estado === 'lista');

function kb(b) { return b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB'; }

const ICO = {
  subir: '<path d="M12 16V4m0 0L7 9m5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
  clip: '<path d="m21 12-8.5 8.5a5 5 0 0 1-7-7L14 5a3.3 3.3 0 0 1 4.7 4.7L10.2 18.2a1.7 1.7 0 0 1-2.4-2.4L15 8.6"/>',
  spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  grid: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5zM3 13l9 5 9-5"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  flechas: '<path d="m9 7-5 5 5 5M15 7l5 5-5 5"/>',
  ojo: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  escudo: '<path d="M12 3 4 6v6c0 4.5 3.4 8 8 9 4.6-1 8-4.5 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
};
const ico = (n, w = 20, cls = '') => `<svg class="${cls}" width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICO[n]}</svg>`;

/* ─── Red ───────────────────────────────────────────────────────── */
async function api(ruta, opts = {}) {
  const r = await fetch(API + ruta, opts);
  if (!r.ok) {
    let msg = r.statusText;
    try { const j = await r.json(); msg = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail); } catch (_) {}
    throw new Error(msg);
  }
  return r;
}
const json = (ruta, cuerpo, metodo = 'POST') => api(ruta, { method: metodo, headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) }).then(r => r.json());

function aviso(texto, mal = false, ms = 4500) {
  const d = document.createElement('div');
  if (mal) d.className = 'mal';
  d.textContent = texto;
  $('#aviso').append(d);
  setTimeout(() => d.remove(), ms);
}

/* ─── Subida (XHR para tener progreso) ──────────────────────────── */
function subir(archivos) {
  archivos = [...archivos];
  if (!archivos.length) return;
  const datos = new FormData();
  archivos.forEach(a => datos.append('fotos', a));
  S.subiendo = { n: archivos.length, pct: 0 };
  S.errores = [];
  render();
  const x = new XMLHttpRequest();
  x.open('POST', API + '/fotos');
  x.upload.onprogress = e => { if (e.lengthComputable) { S.subiendo.pct = Math.round(e.loaded / e.total * 100); const b = $('#sub-barra'); if (b) b.style.width = S.subiendo.pct + '%'; } };
  x.onerror = () => { S.subiendo = null; S.errores = [{ nombre: '', error: 'No se pudo conectar con el servidor.' }]; render(); };
  x.onload = () => {
    S.subiendo = null;
    let j = {};
    try { j = JSON.parse(x.responseText); } catch (_) {}
    if (x.status >= 400) { S.errores = [{ nombre: '', error: j.detail || 'No se pudo subir.' }]; render(); return; }
    S.errores = j.errores || [];
    (j.fotos || []).forEach(f => S.fotos.push(f));
    if (j.fotos && j.fotos.length) {
      if (!foto()) S.sel = j.fotos[0].id;
      if (S.errores.length) aviso(`${S.errores.length} archivo(s) no se pudieron subir; el resto sigue en la cola.`, true);
      location.hash = '#/mejorar';
    }
    render();
  };
  x.send(datos);
}

/* ─── Procesar ──────────────────────────────────────────────────── */
async function aplicar() {
  const f = foto();
  if (!f || ['en_cola', 'procesando'].includes(f.estado)) return;
  try {
    const { job_id } = await json(`/fotos/${f.id}/mejorar`, ajustesDe(f));
    f.estado = 'en_cola'; f.job = job_id; f.error = null; f.jobInfo = null;
    S.exp.archivos = null;
    empezarSondeo(); render();
  } catch (e) { aviso(e.message, true); }
}
async function cancelar() {
  const f = foto();
  if (!f || !f.job) return;
  try { await api(`/jobs/${f.job}`, { method: 'DELETE' }); f.cancelando = true; render(); } catch (e) { aviso(e.message, true); }
}
let sondeo = null;
function empezarSondeo() { if (!sondeo) sondeo = setInterval(sondear, 1000); }
async function sondear() {
  const activas = S.fotos.filter(f => ['en_cola', 'procesando'].includes(f.estado));
  if (!activas.length) { clearInterval(sondeo); sondeo = null; return; }
  for (const f of activas) {
    try {
      const j = await api(`/jobs/${f.job}`).then(r => r.json());
      f.jobInfo = j;
      if (['listo', 'error', 'cancelado'].includes(j.estado)) {
        const nueva = await api(`/fotos/${f.id}`).then(r => r.json());
        Object.assign(f, nueva, { cancelando: false });
        if (j.estado === 'listo') { S.ajustes[f.id] = { ...f.ajustes_aplicados }; if (f.id === S.sel) aviso('Mejora aplicada.'); }
      }
    } catch (_) { /* el servidor puede estar ocupado: se reintenta en el siguiente ciclo */ }
  }
  if (location.hash.startsWith('#/mejorar')) render();
}

/* ─── Estimación de peso (solo UI; se sustituye por el real al generar) ─ */
function estimar(ancho, alto, e) {
  const px = ancho * alto, q = e.web ? 80 : e.calidad;
  let jpg = px * (0.035 + (q - 50) / 50 * 0.10); if (e.web) jpg *= 0.9;
  let png = px * 1.5; if (e.web) png *= 0.85;
  return { jpg, png, webp: jpg * 0.7 };
}

/* ─── Vistas ────────────────────────────────────────────────────── */
function render() {
  const ruta = (location.hash.replace(/^#\/?/, '') || 'cargar');
  const r = ['cargar', 'mejorar', 'exportar'].includes(ruta) ? ruta : 'cargar';
  if (r !== 'cargar' && !S.fotos.length) { location.hash = '#/'; return; }
  if (!foto() && S.fotos.length) S.sel = S.fotos[0].id;
  document.querySelectorAll('.stepper a').forEach(a => { if (a.dataset.ruta === r) a.setAttribute('aria-current', 'step'); else a.removeAttribute('aria-current'); });
  document.body.classList.toggle('en-mejorar', r === 'mejorar');
  $('#paso-movil').textContent = { cargar: 'Paso 1 de 3 · Cargar', mejorar: 'Paso 2 de 3 · Mejorar', exportar: 'Paso 3 de 3 · Exportar' }[r];
  ({ cargar: vCargar, mejorar: vMejorar, exportar: vExportar })[r]();
  document.title = `${{ cargar: 'Cargar', mejorar: 'Mejorar', exportar: 'Exportar' }[r]} · Núcleo Cero`;
}

function bloqueSubida() {
  let h = '';
  if (S.subiendo) h += `<div class="subida" role="status"><p>Subiendo ${S.subiendo.n} foto(s)…</p><div class="barra"><i id="sub-barra" style="width:${S.subiendo.pct}%"></i></div></div>`;
  if (S.errores.length) h += `<ul class="errores">${S.errores.map(e => `<li><b>${esc(e.nombre || 'Error')}</b> ${e.nombre ? '· ' : ''}${esc(e.error)}</li>`).join('')}</ul>`;
  return h;
}

function vCargar() {
  const c = S.cfg || { max_fotos: 20, max_mb: 25, almacenamiento: '' };
  $('#app').innerHTML = `
  <section class="hero">
    <div>
      <p class="eyebrow">MEJORA DE FOTOS · SIN INVENTAR CARAS</p>
      <h1>Recupera la nitidez de las fotos que WhatsApp aplastó.</h1>
      <p class="sub">Elige cuánto mejorar, compara el antes y el después con un deslizador y descarga. Si la mejora cambia demasiado una cara, se descarta y queda la versión fiel.</p>
      <label class="drop" id="drop">
        ${ico('subir', 40)}
        <p class="t">Arrastra tus fotos aquí</p><p class="peq">o</p>
        <span class="btn primario">Elegir fotos</span>
        <input class="sr" id="archivo" type="file" multiple accept=".jpg,.jpeg,.png,.webp,.heic,.heif,image/*">
        <p class="peq">JPG, PNG, WebP o HEIC · hasta ${c.max_fotos} fotos a la vez · ${c.max_mb} MB cada una</p>
      </label>
      ${bloqueSubida()}
      <div class="aviso truco">${ico('clip', 22)}<div><b>Pide la foto como Documento.</b> En WhatsApp: clip → Documento. Llega sin recomprimir y trae de 5 a 10 veces más información real.</div></div>
      ${S.fotos.length ? `<p style="margin-top:16px"><a class="btn" href="#/mejorar">Seguir con las ${S.fotos.length} foto(s) ya subidas →</a></p>` : ''}
    </div>
    <aside class="tarjeta garantia">
      <h2>Cada cara se verifica una por una</h2>
      <p>La mejora de caras se compara con la original. Si la persona cambia demasiado, esa cara no se toca.</p>
      <ul class="regla">
        <li>${ico('escudo', 22, 'ok')}<div><b>Caras de 64 px o más:</b> se restauran y se verifican. Verás el puntaje de parecido de cada una.</div></li>
        <li>${ico('ojo', 22, 'am')}<div><b>Caras más pequeñas:</b> no tienen información real suficiente. Quedan con la versión fiel, sin inventar.</div></li>
      </ul>
      <p class="peq" style="margin:16px 0 0">${esc(c.almacenamiento || '')}</p>
    </aside>
  </section>
  <ol class="pasos">
    <li><b>1</b><h3>Sube tus fotos</h3><p>JPG, PNG, WebP o HEIC.</p></li>
    <li><b>2</b><h3>Elige cuánto y qué mejorar</h3><p>Un nivel y cuatro tipos de mejora.</p></li>
    <li><b>3</b><h3>Compara y descarga</h3><p>En JPG o PNG, con versión para web.</p></li>
  </ol>`;
  const drop = $('#drop'), inp = $('#archivo');
  inp.onchange = () => { subir(inp.files); inp.value = ''; };
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('encima'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, () => drop.classList.remove('encima')));
}

/* Cajas de caras sobre la vista previa */
function clasificar(c) { return c.accion.startsWith('restaurada') ? 'rest' : c.accion.startsWith('DESCARTADA') ? 'desc' : 'sin'; }
function cajasHTML(f) {
  if (!f.resultado || S.zoom !== 'fit' || !S.mostrarCaras) return '';
  const { ancho: W, alto: H, caras } = f.resultado;
  return caras.map(c => {
    const [x, y, w, h] = c.caja, k = clasificar(c);
    const txt = k === 'sin' ? 'Sin tocar' : Math.round(c.similitud * 100) + ' %';
    const rotulo = w / W > 0.05 ? `<span>${txt}</span>` : '';
    return `<div class="caja ${k}" title="Cara ${c.cara} · ${txt}" style="left:${x / W * 100}%;top:${y / H * 100}%;width:${w / W * 100}%;height:${h / H * 100}%">${rotulo}</div>`;
  }).join('');
}

function marcoHTML(f) {
  const r = f.resultado, activa = ['en_cola', 'procesando'].includes(f.estado);
  const ratio = (r ? r.ancho / r.alto : f.ancho / f.alto).toFixed(4);
  if (!r) {
    let capa = '';
    if (activa) {
      const j = f.jobInfo || {};
      const t = f.estado === 'en_cola' ? `En cola${j.posicion > 1 ? ` · lugar ${j.posicion}` : ''}…` : `Procesando… ${j.transcurrido != null ? Math.round(j.transcurrido) + ' s' : ''}`;
      capa = `<div class="proceso" role="status"><p><b>${f.cancelando ? 'Cancelando…' : t}</b></p><div class="barra indef"><i></i></div><button class="btn chico" id="cancelar" ${f.cancelando ? 'disabled' : ''}>Cancelar</button><p class="peq">Se mantiene la vista del original.</p></div>`;
    }
    return `<div class="marco" style="--r:${ratio}"><div class="lienzo"><img class="capa" src="${API}/fotos/${f.id}/original" alt="Foto original ${esc(f.nombre)}"></div>${capa}</div>`;
  }
  const v = S.vista, z = S.zoom === 'fit' ? 1 : S.zoom, q = `?j=${r.job}`;
  return `<div class="marco" id="marco" style="--r:${ratio}">
    <div class="lienzo" id="lienzo" style="transform:scale(${z});transform-origin:${v}% 50%">
      <img class="capa" src="${API}/fotos/${f.id}/antes${q}" alt="Antes: versión fiel">
      <img class="capa" id="capa-d" src="${API}/fotos/${f.id}/despues${q}" alt="Después: versión mejorada" style="clip-path:inset(0 0 0 ${v}%)">
      ${cajasHTML(f)}
    </div>
    <div class="divisor" id="divisor" style="left:${v}%"><span class="perilla">${ico('flechas', 22)}</span></div>
    <span class="et a">ANTES</span><span class="et d">DESPUÉS</span>
    <input class="deslizador" id="deslizador" type="range" min="0" max="100" step="0.5" value="${v}" aria-label="Deslizar para comparar antes y después">
  </div>`;
}

function listaCarasHTML(f) {
  if (!f.resultado) return '<p class="ayuda">Aplica la mejora para ver las caras detectadas.</p>';
  if (f.resultado.metodo && f.resultado.metodo !== 'ia') return '<p class="ayuda">El resultado actual es 100 % matemático: no se buscaron caras.</p>';
  const caras = f.resultado.caras;
  if (!caras.length) return '<p class="ayuda">No se detectaron caras.</p>';
  const filas = caras.map(c => {
    const k = clasificar(c);
    if (k === 'rest') return `<li>Cara ${c.cara} · ${c.ancho_px} px — <span class="ok">Restaurada · ${c.similitud.toFixed(2)}</span></li>`;
    if (k === 'desc') return `<li class="desc">Cara ${c.cara} · ${c.ancho_px} px — <b>DESCARTADA</b> (similitud ${c.similitud.toFixed(2)}) → queda la versión fiel. Prueba un nivel más suave.</li>`;
    return `<li>Cara ${c.cara} · ${c.ancho_px} px — Sin tocar</li>`;
  }).join('');
  const rest = caras.filter(c => clasificar(c) === 'rest').length;
  return `<p class="ayuda">${caras.length} detectada(s) · ${rest} restaurada(s)</p><ul class="caras-lista">${filas}</ul>
    <p class="ayuda">Debajo de 64 px no hay información real suficiente para restaurar una cara.</p>`;
}

/* Aviso previo: cuándo el modo matemático puede usar la variación total */
function notaMate(f) {
  if (f.calidad_jpeg == null) return '<div class="aviso" style="margin-top:10px">Esta foto no es JPEG: solo se ampliará con bicúbica + enfoque.</div>';
  if (f.ancho > 1200) return '<div class="aviso" style="margin-top:10px">Foto de más de 1200 px de ancho: no se puede ampliar al doble, así que solo se usará bicúbica + enfoque.</div>';
  return `<p class="ayuda">Saldrá a ${Math.max(1024, f.ancho * 2)} px de ancho. Reduce grano y artefactos del JPEG; puede alisar texturas finas como el encaje.</p>`;
}

function vMejorar() {
  const f = foto(), a = ajustesDe(f), r = f.resultado;
  const activa = ['en_cola', 'procesando'].includes(f.estado);
  const desact = r && JSON.stringify(a) !== JSON.stringify(f.ajustes_aplicados);
  const cpu = S.cfg && S.cfg.dispositivo === 'cpu';
  const items = S.fotos.map(p => {
    const [t, c] = ESTADOS[p.estado] || ESTADOS.subida;
    return `<li><button class="foto" data-sel="${p.id}" ${p.id === S.sel ? 'aria-current="true"' : ''}>
      <img src="${API}/fotos/${p.id}/miniatura" alt=""><span style="min-width:0"><span class="nombre">${esc(p.nombre)}</span><span class="est ${c}">${t}</span></span></button>
      <button class="x" data-quitar="${p.id}" aria-label="Quitar ${esc(p.nombre)}">×</button></li>`;
  }).join('');
  const v = S.vista;
  $('#app').innerHTML = `
  <div class="mejorar">
    <aside class="col" aria-label="Fotos">
      <h2>Fotos <span>${S.fotos.length}</span></h2>
      <ul class="lista-fotos">${items}</ul>
      <label class="btn tenue" style="width:100%">+ Añadir fotos<input class="sr" id="mas" type="file" multiple accept=".jpg,.jpeg,.png,.webp,.heic,.heif,image/*"></label>
      ${bloqueSubida()}
    </aside>

    <section class="col" aria-label="Vista previa">
      <div class="barra-vista">
        <div class="seg" role="group" aria-label="Vista">
          ${[['Antes', 100], ['Dividido', 50], ['Después', 0]].map(([n, x]) => `<button data-vista="${x}" aria-pressed="${v === x}" ${r ? '' : 'disabled'}>${n}</button>`).join('')}
        </div>
        <div class="seg" role="group" aria-label="Zoom">
          ${[['Ajustar', 'fit'], ['2×', 2], ['4×', 4]].map(([n, x]) => `<button data-zoom="${x}" aria-pressed="${String(S.zoom) === String(x)}" ${r ? '' : 'disabled'}>${n}</button>`).join('')}
        </div>
      </div>
      ${marcoHTML(f)}
      <div class="medidas">
        <span>Original <b>${f.ancho} × ${f.alto} px</b> · ${kb(f.bytes)}</span>
        ${r ? `<span>Resultado <b>${r.ancho} × ${r.alto} px</b> · ${r.segundos} s</span><span>Nivel: <b>${NIVELES[f.ajustes_aplicados.nivel][0]}</b></span>${METODOS[r.metodo] ? `<span>Método: <b>${METODOS[r.metodo]}</b> · sin IA</span>` : ''}` : ''}
        ${desact ? '<span class="insignia">Resultado desactualizado: vuelve a aplicar</span>' : ''}
      </div>
      ${r && r.nota ? `<div class="aviso" style="margin-top:12px">${esc(r.nota)}</div>` : ''}
      ${f.estado === 'error' ? `<div class="aviso" style="margin-top:12px"><b>No se pudo procesar esta foto.</b> ${esc(f.error || '')} <button class="btn chico" id="reintentar" style="margin-left:8px">Reintentar</button></div>` : ''}
      ${cpu ? '<div class="aviso" style="margin-top:12px"><b>Este equipo procesa con CPU.</b> Cada foto puede tardar unos 2 minutos.</div>' : ''}
    </section>

    <aside class="ajustes" aria-label="Ajustes">
      <div>
        <div class="fila-sw"><div><b>Modo 100 % matemático</b><p>Sin inteligencia artificial: solo cálculo sobre los datos de tu foto.</p></div>
          <button class="sw" role="switch" aria-checked="${!!a.solo_matematica}" aria-label="Modo 100 % matemático" data-sw="solo_matematica"><i></i></button></div>
        ${a.solo_matematica ? notaMate(f) : ''}
        ${a.solo_matematica ? `<div class="fila-sw" style="margin-top:12px"><div><b>Suavizar bordes</b><p>Menos dientes en bordes marcados. El cambio es sutil y puede ondular un poco encajes o tramas.</p></div>
          <button class="sw" role="switch" aria-checked="${!!a.suavizar_bordes}" aria-label="Suavizar bordes" data-sw="suavizar_bordes"><i></i></button></div>` : ''}
      </div>
      <div>
        <h3>Nivel de mejora</h3>
        <div class="seg" role="group" aria-label="Nivel de mejora">
          ${Object.entries(NIVELES).map(([k, [n]]) => `<button data-nivel="${k}" aria-pressed="${a.nivel === k}">${n}</button>`).join('')}
        </div>
        <p class="ayuda">${a.solo_matematica ? 'En modo matemático el nivel solo cambia cuánto se enfoca.' : NIVELES[a.nivel][1]}</p>
        ${a.nivel === 'intenso' && !a.solo_matematica ? '<div class="aviso" style="margin-top:10px"><b>Con fotos muy pequeñas o muy comprimidas,</b> este nivel agrega detalle que no estaba en el original.</div>' : ''}
      </div>
      <div>
        <h3>Qué quieres mejorar</h3>
        <div class="rejilla">
          ${TIPOS.filter(([k]) => !(a.solo_matematica && k === 'pixelado')).map(([k, t, d, i]) => `<button class="tog" data-tipo="${k}" aria-pressed="${a[k]}">${ico(i, 22, 'ic')}<b>${t}</b><small>${d}</small><span class="chk">${ico('check', 12)}</span></button>`).join('')}
        </div>
        ${a.pixelado && !a.solo_matematica ? '<p class="ayuda" style="color:var(--ambar)">Pixelado usa Real-ESRGAN: en fotos ya comprimidas por WhatsApp puede dar un aspecto pintado en el fondo. Revisa el resultado.</p>' : ''}
        ${a.iluminacion ? '<p class="ayuda" style="color:var(--ambar)">Iluminación es experimental y todavía no está medida.</p>' : ''}
      </div>
      ${a.solo_matematica ? '' : `
      <div>
        <h3>Caras</h3>
        <div class="fila-sw"><div><b>Proteger la identidad</b><p>Si la IA cambia demasiado una cara, se conserva la versión fiel.</p></div>
          <button class="sw" role="switch" aria-checked="${a.proteger_caras}" aria-label="Proteger la identidad" data-sw="proteger_caras"><i></i></button></div>
        ${a.proteger_caras ? '' : '<div class="aviso" style="margin:8px 0"><b>Sin verificar:</b> la restauración puede cambiar la cara de la persona.</div>'}
        <div class="fila-sw"><div><b>Mostrar caras detectadas</b></div>
          <button class="sw" role="switch" aria-checked="${S.mostrarCaras}" aria-label="Mostrar caras detectadas" data-sw="mostrar"><i></i></button></div>
        ${listaCarasHTML(f)}
      </div>`}
      <div class="pie-ajustes">
        <p class="peq">No hay vista previa en vivo: «Aplicar mejora» genera la versión final${a.solo_matematica ? '' : ' y verifica las caras'}.</p>
        <button class="btn primario" id="aplicar" ${activa ? 'disabled' : ''}>${activa ? 'Procesando…' : r ? (desact ? 'Aplicar mejora de nuevo' : 'Aplicar mejora otra vez') : 'Aplicar mejora'}</button>
        <a class="btn" href="#/exportar" ${listas().length ? '' : 'aria-disabled="true"'} id="ir-exportar">Continuar a exportar</a>
      </div>
    </aside>
  </div>
  <div class="barra-movil"><button class="btn primario" id="aplicar-m" ${activa ? 'disabled' : ''}>${activa ? 'Procesando…' : 'Aplicar'}</button><a class="btn" href="#/exportar" ${listas().length ? '' : 'aria-disabled="true"'}>Exportar</a></div>`;
  enlazarMejorar();
}

function enlazarMejorar() {
  const f = foto(), a = ajustesDe(f);
  $('#mas').onchange = e => { subir(e.target.files); e.target.value = ''; };
  document.querySelectorAll('[data-sel]').forEach(b => b.onclick = () => { S.sel = b.dataset.sel; S.exp.archivos = null; render(); });
  document.querySelectorAll('[data-quitar]').forEach(b => b.onclick = async () => {
    const id = b.dataset.quitar;
    try { await api(`/fotos/${id}`, { method: 'DELETE' }); } catch (e) { aviso(e.message, true); return; }
    S.fotos = S.fotos.filter(p => p.id !== id); delete S.ajustes[id];
    if (S.sel === id) S.sel = S.fotos[0] && S.fotos[0].id;
    render();
  });
  document.querySelectorAll('[data-vista]').forEach(b => b.onclick = () => { S.vista = Number(b.dataset.vista); render(); });
  document.querySelectorAll('[data-zoom]').forEach(b => b.onclick = () => { S.zoom = b.dataset.zoom === 'fit' ? 'fit' : Number(b.dataset.zoom); render(); });
  document.querySelectorAll('[data-nivel]').forEach(b => b.onclick = () => { a.nivel = b.dataset.nivel; render(); });
  document.querySelectorAll('[data-tipo]').forEach(b => b.onclick = () => { a[b.dataset.tipo] = !a[b.dataset.tipo]; render(); });
  document.querySelectorAll('[data-sw]').forEach(b => b.onclick = () => {
    if (b.dataset.sw === 'mostrar') S.mostrarCaras = !S.mostrarCaras; else a[b.dataset.sw] = !a[b.dataset.sw];
    render();
  });
  ['#aplicar', '#aplicar-m'].forEach(s => { const b = $(s); if (b) b.onclick = aplicar; });
  const rr = $('#reintentar'); if (rr) rr.onclick = aplicar;
  const cc = $('#cancelar'); if (cc) cc.onclick = cancelar;
  document.querySelectorAll('[aria-disabled="true"]').forEach(l => l.addEventListener('click', e => e.preventDefault()));
  const d = $('#deslizador');
  if (d) d.oninput = () => {   // mover el divisor no vuelve a pintar la pantalla
    S.vista = Number(d.value);
    $('#capa-d').style.clipPath = `inset(0 0 0 ${S.vista}%)`;
    $('#divisor').style.left = S.vista + '%';
    $('#lienzo').style.transformOrigin = `${S.vista}% 50%`;
    document.querySelectorAll('[data-vista]').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.vista) === S.vista)));
  };
  if (['en_cola', 'procesando'].includes(f.estado)) empezarSondeo();
}

function vExportar() {
  const ls = listas(), f = ls.find(p => p.id === S.sel) || ls[0];
  if (!f) {
    $('#app').innerHTML = `<div class="vacio"><h2>Todavía no hay fotos mejoradas</h2><p>Aplica la mejora a una foto para poder exportarla.</p><a class="btn primario" href="#/mejorar">Volver a Mejorar</a></div>`;
    return;
  }
  S.sel = f.id;
  const e = S.exp, r = f.resultado;
  if (!e.ancho) e.ancho = r.ancho;
  const alto = Math.round(r.alto * e.ancho / r.ancho);
  const chips = [...new Set([800, 1024, 1600, 2048, r.ancho])].sort((x, y) => x - y);
  const est = estimar(e.ancho, alto, e);
  const real = e.archivos;
  const stem = f.nombre.replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'foto';
  const base = `${stem}_mejorada${e.web ? '_web' : ''}`;
  const archivos = [{ n: `${base}.${e.formato}`, b: e.formato === 'jpg' ? est.jpg : est.png }];
  if (e.web && e.webp) archivos.push({ n: `${base}.webp`, b: est.webp });
  const principal = real ? real[0].bytes : archivos[0].b;
  $('#app').innerHTML = `
  <div class="exportar">
    <section aria-label="Resultado">
      <div class="marco" style="--r:${(r.ancho / r.alto).toFixed(4)}"><img class="capa" src="${API}/fotos/${f.id}/despues?j=${r.job}" alt="Resultado mejorado de ${esc(f.nombre)}"><span class="et d">RESULTADO</span></div>
      <div class="medidas"><span>Resultado <b>${r.ancho} × ${r.alto} px</b></span><span>Original <b>${f.ancho} × ${f.alto} px</b></span>
        ${ls.length > 1 ? `<span><label>Foto: <select id="otra">${ls.map(p => `<option value="${p.id}" ${p.id === f.id ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}</select></label></span>` : ''}</div>
    </section>
    <section aria-label="Opciones de exportación">
      <div class="bloque"><h3>Formato</h3>
        <div class="formatos">
          <button class="tog" data-fmt="jpg" aria-pressed="${e.formato === 'jpg'}"><b>JPG</b><small>Más liviano. Ideal para fotos.</small><span class="chk">${ico('check', 12)}</span></button>
          <button class="tog" data-fmt="png" aria-pressed="${e.formato === 'png'}"><b>PNG</b><small>Sin pérdida. Pesa más.</small><span class="chk">${ico('check', 12)}</span></button>
        </div>
        ${e.formato === 'jpg' && !e.web ? `<label for="cal"><b>Calidad JPG</b> · <span id="cal-v">${e.calidad}</span></label><input class="q" id="cal" type="range" min="60" max="100" value="${e.calidad}"><p class="ayuda" style="margin:0">85–90 suele verse igual que 100.</p>` : ''}
        ${e.formato === 'jpg' && e.web ? '<p class="ayuda" style="margin:0">Calidad automática 80.</p>' : ''}
        ${e.formato === 'png' ? '<p class="ayuda" style="margin:0">PNG no pierde calidad al guardarse. Úsalo si vas a seguir editando o imprimir.</p>' : ''}
      </div>
      <div class="bloque"><h3>Tamaño (ancho)</h3>
        <div class="chips" role="group" aria-label="Ancho">${chips.map(c => `<button class="chip" data-ancho="${c}" aria-pressed="${e.ancho === c}">${c}${c === r.ancho ? ' (resultado)' : ''}</button>`).join('')}</div>
        ${e.ancho > 2 * f.ancho ? `<div class="aviso">La foto original mide <b>${f.ancho} px</b> de ancho. Ampliar mucho más no agrega detalle real, solo más píxeles.</div>` : ''}
      </div>
      <div class="bloque"><h3>Optimizada para web</h3>
        <div class="fila-sw"><div><b>Optimizada para web</b><p>Quita metadatos (GPS y datos de cámara), JPG progresivo y calidad ajustada automáticamente.</p></div>
          <button class="sw" role="switch" aria-checked="${e.web}" aria-label="Optimizada para web" data-esw="web"><i></i></button></div>
        ${e.web ? `<div class="fila-sw"><div><b>Crear también versión WebP</b></div><button class="sw" role="switch" aria-checked="${e.webp}" aria-label="Crear también versión WebP" data-esw="webp"><i></i></button></div>` : ''}
      </div>
      <div class="bloque"><h3>Archivos que vas a descargar</h3>
        <ul class="archivos">${(real || archivos.map(a => ({ nombre: a.n, bytes: a.b, estim: true, ancho: e.ancho, alto }))).map(a => `<li><span class="n">${esc(a.nombre || a.n)}</span><span class="m">${a.ancho} × ${a.alto} · ${a.estim ? '≈ ' : ''}${kb(a.bytes)}</span></li>`).join('')}</ul>
        <p class="peq" style="margin:0">${real ? 'Pesos reales de los archivos generados.' : 'Pesos estimados; el valor final se muestra al generar.'}</p>
        ${real && real.length > 1 ? `<a class="btn chico" href="${real[1].url}" download>Descargar ${esc(real[1].nombre.split('.').pop().toUpperCase())}</a>` : ''}
      </div>
      <div class="acciones">
        <button class="btn primario" id="descargar" ${e.generando ? 'disabled' : ''}>${e.generando ? 'Generando…' : `Descargar ${e.formato.toUpperCase()} · ${real ? '' : '≈ '}${kb(principal)}`}</button>
        ${ls.length > 1 ? `<button class="btn" id="zip" ${e.generando ? 'disabled' : ''}>Descargar las ${ls.length} fotos (.zip)</button>` : ''}
        <a class="btn tenue" href="#/mejorar">← Volver a Mejorar (se conservan los ajustes)</a>
      </div>
    </section>
  </div>`;
  const reset = () => { e.archivos = null; render(); };
  document.querySelectorAll('[data-fmt]').forEach(b => b.onclick = () => { e.formato = b.dataset.fmt; reset(); });
  document.querySelectorAll('[data-ancho]').forEach(b => b.onclick = () => { e.ancho = Number(b.dataset.ancho); reset(); });
  document.querySelectorAll('[data-esw]').forEach(b => b.onclick = () => { e[b.dataset.esw] = !e[b.dataset.esw]; reset(); });
  const cal = $('#cal'); if (cal) { cal.oninput = () => { e.calidad = Number(cal.value); $('#cal-v').textContent = cal.value; }; cal.onchange = reset; }
  const otra = $('#otra'); if (otra) otra.onchange = () => { S.sel = otra.value; e.ancho = null; e.archivos = null; render(); };
  const opciones = () => ({ formato: e.formato, calidad: e.calidad, ancho: e.ancho, web: e.web, webp: e.web && e.webp });
  $('#descargar').onclick = async () => {
    e.generando = true; render();
    try {
      const { archivos: out } = await json(`/fotos/${f.id}/exportar`, opciones());
      e.archivos = out;
      const a = document.createElement('a'); a.href = out[0].url; a.download = out[0].nombre; document.body.append(a); a.click(); a.remove();
      aviso(`Listo: ${out[0].nombre} · ${kb(out[0].bytes)}`);
    } catch (err) { aviso(err.message, true); }
    e.generando = false; render();
  };
  const z = $('#zip');
  if (z) z.onclick = async () => {
    e.generando = true; render();
    try {
      const r2 = await api('/exportar-zip', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...opciones(), ids: ls.map(p => p.id) }) });
      const url = URL.createObjectURL(await r2.blob());
      const a = document.createElement('a'); a.href = url; a.download = 'nucleo-cero_fotos.zip'; document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      aviso(`Listo: ${ls.length} fotos en un .zip`);
    } catch (err) { aviso(err.message, true); }
    e.generando = false; render();
  };
}

/* ─── Arranque ──────────────────────────────────────────────────── */
// Soltar archivos en cualquier parte de la página los sube.
window.addEventListener('dragover', ev => ev.preventDefault());
window.addEventListener('drop', ev => { ev.preventDefault(); if (ev.dataTransfer && ev.dataTransfer.files.length) subir(ev.dataTransfer.files); });
window.addEventListener('hashchange', () => { render(); $('#app').focus({ preventScroll: true }); });

(async () => {
  try { S.cfg = await api('/config').then(r => r.json()); } catch (_) {}
  try {
    S.fotos = await api('/fotos').then(r => r.json());   // recupera la cola si se recarga la página
    if (S.fotos.length) S.sel = S.fotos[0].id;
    if (S.fotos.some(f => ['en_cola', 'procesando'].includes(f.estado))) empezarSondeo();
  } catch (_) {}
  render();
})();
