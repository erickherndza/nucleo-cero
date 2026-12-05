# CLAUDE.md — nucleo-cero (mejora de fotos de WhatsApp sin inventar caras)

## Qué es esto ahora (actualizado 2026-09-24)

nucleo-cero pasó de ser el "Método de Recuperación Certificada" (capas 0-3,
sin priors generativos) a ser un pipeline de mejora de fotos que **sí** usa
modelos generativos preentrenados: Real-ESRGAN para el fondo y GFPGAN /
CodeFormer para caras, con verificación de identidad SFace para descartar
restauraciones que cambiaron demasiado a la persona.

El proyecto anterior (experimentos E0-E3, `METODO.md`, los avances 1.0-1.12,
`nucleo_cero.ipynb` original de 16MB) quedó archivado sin borrar en `old/`
— sigue ahí por si hace falta consultarlo, pero ya no es el método activo
ni las puertas E0-E3 aplican a lo que hay en la raíz.

## Archivos clave

- `nucleo_cero.ipynb` — notebook para **Google Colab** (Entorno de
  ejecución → Cambiar tipo → **GPU T4**). Es el pipeline en sí.
- `nucleo_cero_v2.ipynb` — última versión guardada desde Colab (2026-10-25). Solo
  difiere de `nucleo_cero.ipynb` en una línea: `proteger_caras` también aplica
  con `fondo_clasico`.
- `nucleo_cero/` — **versión local** (Mac M1) del mismo motor, ver sección
  "Versión local y API" más abajo.
- `upscale.md` — misma fuente que el notebook, en Markdown con explicación
  de cada celda, tabla de resultados medidos, comparación con Krea 2
  Identity Edit y referencia completa de parámetros. Si el notebook y este
  archivo alguna vez difieren, `upscale.md` es más fácil de diffear/leer.
- `imagenes mejoradas/`, `imagenes-demo/` — fotos de prueba usadas para
  medir el pipeline (PSNR/SSIM/similitud de identidad).
- `old/` — proyecto clásico archivado (no activo).

## Cómo funciona el pipeline

```
foto WhatsApp ─┬─► Real-ESRGAN ×4 → reducir a tamaño final ─► FONDO (limpio, si usar_esrgan=True)
               ├─► bicúbica + enfoque ────────────────────► bajo cada CARA (fiel)
               └─► YuNet detecta caras ─► alinear 512×512 desde la original
                        └─► GFPGAN restaura ─► mezcla 50 % ─► ¿SFace ≥ 0.80?
                                                  sí → se pega · no → queda la fiel
```

Las caras se alinean y recortan siempre desde la foto **original**, nunca
desde la versión ya ampliada por ESRGAN (evita restaurar sobre información
ya inventada). Caras < 64 px no se restauran (muy poca información real
para verificar nada): quedan con la versión fiel bicúbica.

Existe además una alternativa **100% clásica** (sin IA, sin pesos
preentrenados): `deconvolucion_clasica()` en `nucleo.py` — bicúbica +
deconvolución Richardson-Lucy + unsharp mask. Se usa en la CELDA 4
("Reforzar") del notebook, sobre las mismas fotos ya subidas en la CELDA 3,
como alternativa de comparación cuando el resultado con IA no convence.

## Estructura del notebook (5 celdas, actualizada 2026-09-24)

1. **CELDA 1** — instala `spandrel`/`spandrel_extra_arches`, descarga los
   pesos (~450MB).
2. **CELDA 2** — escribe `nucleo.py` (`%%writefile`): todas las funciones,
   incluida `mejorar_foto()` (IA) y `deconvolucion_clasica()` (clásica).
3. **CELDA 3** — `files.upload()` → procesa con `mejorar_foto()` → guarda en
   `salidas_sueltas/`.
4. **CELDA 4** — reforzar: corre `deconvolucion_clasica()` sobre las mismas
   fotos de la Celda 3 (variable `subidas`), sin volver a subir nada.
5. **CELDA 5** — zip de `salidas_sueltas/` (versión IA + clásica) + descarga.

Las celdas viejas (lote desde carpeta de Drive, celda de auditoría con foto
de referencia, celda de limpieza de fotos demo) se eliminaron — ya no son
parte del flujo activo. Quedan como documentación de referencia después de
la Celda 2 las secciones "Referencia de parámetros", "Cómo leer el reporte
por cara", "Problemas comunes" y "Licencias".

## Versión local y API (añadido 2026-10-25)

Objetivo del proyecto: pasar de notebook de Colab a algoritmo local y luego a
web app (plan completo en `documentaci_n_del_proyecto_n_cleo_cero.md`, sin
versionar). Hecho hasta ahora:

- `nucleo_cero/motor.py` — mismo pipeline que la CELDA 2 (`mejorar_foto()`,
  `deconvolucion_clasica()`…). Solo cambian rutas y dispositivo.
- `nucleo_cero/config.py` — dispositivo `cuda` > `mps` (GPU del M1) > `cpu`;
  se fuerza con `NUCLEO_DEVICE=cpu`. Pesos en `weights/` (o `NUCLEO_PESOS`).
- `nucleo_cero/modelos.py` — descarga de pesos (CELDA 1).
- `nucleo_cero/benchmark.py` — tiempo por foto; la 1.ª foto (carga de modelos)
  se reporta aparte.
- `nucleo_cero/__main__.py` — CLI: `python -m nucleo_cero pesos|mejorar|benchmark`.
  Usa `CONFIG_SUELTA` de la Celda 3 (`usar_esrgan=False`, `fondo_clasico=True`).
- `nucleo_cero/api.py` — FastAPI (v1 síncrona + web app, ver sección «Web app local»): `POST /api/v1/procesar`
  (campo `foto`, `esrgan` opcional), `GET /api/v1/estado/{id}`,
  `/resultado/{id}`, `/metricas`. Arranque:
  `.venv/bin/uvicorn nucleo_cero.api:app --port 8011`.
  Trabajos en memoria (se pierden al reiniciar), un candado serializa el
  motor, límite 25 MB, nombre en disco = id propio (nunca el del cliente).
  Sin autenticación todavía.
- Entorno: `.venv/` (Python 3.12) con `requirements.txt`. `weights/`, `.venv/`
  y `data/` están en `.gitignore`.

Medido en MacBook Pro M1 Pro (MPS), foto demo 960×1280, config suelta:
3 caras restauradas, sim 0.984 / 0.989 / 0.963; benchmark con 4 copias de la
misma foto: ~1.5 s/foto (~2350/hora), 3.7 s la primera por carga de modelos;
vía API la primera petición tardó 4.1 s. **No medido:** fotos reales variadas,
`usar_esrgan=True` en MPS, peticiones concurrentes, calidad visual de la salida
frente a Colab (solo se comprobó que corre y el reporte de identidad).

## Web app local (añadida 2026-10-25, spec en `~/Desktop/uxabilidad.md`)

HTML/CSS/JS sin dependencias en `nucleo_cero/static/` (`index.html`, `app.css`,
`app.js`), servida por la propia API en `/`. Tres pantallas por hash
(`#/` Cargar · `#/mejorar` · `#/exportar`), tema oscuro con los tokens del
documento. **Arranque:** `.venv/bin/uvicorn nucleo_cero.api:app --port 8011`
(8000 y 8010 ocupados por otros procesos de Erick).

API de la web app (además de la v1 síncrona, que se conserva): `POST /api/v1/fotos`
(varias; errores por archivo sin bloquear), `GET/DELETE /fotos/{id}`,
`/fotos/{id}/{miniatura,original,antes,despues}`, `POST /fotos/{id}/mejorar`
(ajustes → `job_id`, cola de UN trabajador), `GET/DELETE /jobs/{id}` (estado,
cancelar), `POST /fotos/{id}/exportar` (JPG/PNG/WebP con peso real), `POST /exportar-zip`,
`GET /config`. Fotos en `data/fotos/{id}/` (nombre en disco = id, nunca el del
cliente; solo se sirven nombres de export generados por el servidor). HEIC vía
`pillow-heif` (en `requirements.txt`).

Traducción UI → motor (`NIVELES`/`params_motor` en `api.py`): Sutil/Equilibrado/
Intenso = `mezcla` .3/.5/.7 · umbral .85/.80/.75 · iteraciones RL 8/20/30.
**Solo Equilibrado está medido/elegido**; Sutil e Intenso son la propuesta del
documento SIN calibrar. Apariencia → `reduccion_ruido='auto'`; Estructura → RL;
Iluminación → CLAHE (experimental, sin medir); Proteger identidad apagado →
`umbral_identidad=0` (restaura sin verificar, con aviso en la UI).

**Desviaciones deliberadas del documento de UX:**
- **Pixelado va APAGADO por defecto** (el documento lo pone activo): Real-ESRGAN
  posteriza el fondo de fotos de WhatsApp (invariante medido arriba). La UI avisa
  si se activa.
- **Sin vista previa rápida en vivo**: una aproximación del lado del cliente no se
  parecería al resultado real y engañaría; solo «Aplicar mejora» genera y verifica.
  Pendiente: miniatura procesada en servidor con debounce.
- **Sin foto de ejemplo en Cargar** (sería una afirmación inventada); en su lugar,
  tarjeta que explica la verificación de caras.
- Ancho de proceso: 1024 si la foto ≤1024; si no ×2 con tope 2400 (`ancho_proceso`).
  Las fotos de cámara de 8 MP ya no salen a 32 MP.
- Progreso por foto = barra indeterminada + segundos transcurridos (el motor no
  emite progreso real). Cancelar descarta el resultado; si ya está en marcha no
  interrumpe el motor.
- La estimación de peso de la especificación se queda corta: foto de 2400×3200
  JPG web estimó ≈656 KB y pesó 834 KB (+27 %); WebP estimó 327 KB y pesó 399 KB.
  Se sustituye por el peso real al generar.

**Probado en Chrome real (2026-10-25):** subir 2 fotos, cola y sondeo, aplicar,
deslizador con ratón y teclado (flechas), zoom 2×/4× con la perilla a 44 px,
cajas de caras con puntaje, «desactualizado» al cambiar ajustes, exportar
JPG/PNG/WebP con pesos reales, ZIP, diseño apilado con el ancho mínimo de ventana
que permite Chrome (~500 px; 390 px exactos NO probados), objetivos táctiles ≥44 px.
**No probado:** HEIC real, Real-ESRGAN desde la UI, error de procesado en vivo,
archivos grandes (25 MB), lector de pantalla, recorrido completo solo con teclado.
Un caso sin reproducir: una vez el ancho de exportación apareció en 2048 sin que
nadie lo eligiera; repetida la misma secuencia dos veces no volvió a pasar.

## Estado y siguiente paso (2026-12-04)

Mejoras matemáticas **aplicadas y subidas**: modo 100 % matemático, variación total
antes del RL en el fondo del modo normal (JPEG, ampliando ≥1.15) y sin costura bajo
la barbilla. Detalle y mediciones en las dos secciones siguientes. Esto deja atrás lo
que dicen más abajo sobre el fondo clásico como «quita ruido h + deconvolución» en
esos casos. El puerto 8010 lo ocupa Docker: arrancar la app en **8011**
(`.venv/bin/uvicorn nucleo_cero.api:app --port 8011`, sin `--reload`: reiniciar tras
cambiar el motor).

**Bordes (pedido por Erick): primer avance integrado, ver «DCCI para bordes».**
Sigue abierto el filo claro del contorno. Punto de partida original, observado en `DSC_0133` (cuello y camisa sobre pared clara), sin medir aún:
- Sin Pixelado: sin filo claro, pero bordes diagonales algo dentados (se ve al
  estirar a 2048) y letras del cartel más suaves.
- Con Pixelado (Real-ESRGAN): bordes y letras limpios, pero filo claro alrededor de
  la camisa y aspecto pintado en piel y tela.
- Imágenes de comparación en `salidas/DSC_0133/` (ignorada por git); original en
  `~/Desktop/DSC_0133.JPG` (512×570, q85).
- Ideas sin probar: ampliación dirigida por bordes en vez de bicúbica antes del RL;
  revisar halos/dentado según iteraciones RL y σ del PSF; usar Real-ESRGAN solo en
  letras y bordes, sin tocar personas (esto último ya no sería matemático).
- Medir en zonas de borde (recorte + LPIPS y vista a escala real), no solo con la
  media de la foto.

Propuesto y sin respuesta: renombrar «Pixelado» a «Nitidez con IA» (Erick lo activó
dos veces en una foto donde empeora el resultado).

Pendiente de antes: LPIPS sobre el recorte de cada cara; filtrar maniquíes; calibrar
Sutil/Intenso; llevar `mascara_cara()` al notebook y `upscale.md`; CI para `tests/`;
después cola persistente + autenticación, `Dockerfile` (en Linux sin `mps` el
pipeline cae a CPU, ~2 min/foto: condiciona el hosting) y política de retención de
fotos (hoy se quedan en `data/` sin límite).

## DCCI para bordes (2026-12-04)

`nucleo_cero/dcci.py` (`ampliar`, `ampliar_x2`), Zhou et al. 2012, luminancia, entre
`jpeg_tv` y el RL (en vez de bicúbica). Prueba: `.venv/bin/python -m tests.test_dcci`.
Medido: 4 fotos con referencia, ×2 y ×3, con y sin desenfoque 0.8, q50/71/85/92,
frente al actual TV+bicúbica+RL:
- LPIPS en recortes de borde (6 losetas de 128 px): 10-30 % mejor, 4/4 fotos salvo
  ×2 q92 sin desenfoque (3/4). LPIPS de foto completa mejor en las 16 condiciones.
- PSNR/SSIM: ×2 sube 0.1-0.3 dB sin desenfoque; en ×3 prácticamente iguales.
- A escala real: diagonales algo menos dentadas (cuello en `DSC_0133`), sin halos
  nuevos; la mejora visible es modesta. **En texturas finas (encaje de `CYMERA`,
  ×3) crea remolinos con aspecto de óleo**, que LPIPS no penalizó.
- Comparaciones en `salidas/prueba_dcci/` (`*_3.png`).

**DCCI selectivo** (`dcci.ampliar_selectiva`: DCCI solo donde `mascara_bordes` ve un
borde de una sola dirección; σ=1.5, coherencia .3-.6). **Integrado** como «Suavizar
bordes» (`suavizar_bordes`, apagado por defecto), solo en el modo matemático y solo
cuando hay TV (JPEG, ×2 o más). Probado en Chrome con `CYMERA` (0.6 s).
DCCI en todo sigue sin integrar.
LPIPS en recortes de borde, q71/85, con y sin desenfoque:

| fotos | actual | DCCI en todo | selectivo |
|---|---|---|---|
| 4 de cámara (usadas para elegir) ×2 | .1196 | .1037 | .1052 |
| 4 de cámara ×3 | .2131 | .1637 | .1716 |
| 3 apartadas ×2 | .1185 | **.1307** | .1171 |
| 3 apartadas ×3 | .2251 | .2213 | .2082 |

- En las apartadas DCCI en todo empeora o apenas cambia (LPIPS completo peor en ×2
  y ×3); el selectivo no empeora en ninguna fila y conserva 84-90 % de la ganancia
  en las de cámara. Las apartadas son fotos ya comprimidas: referencia floja.
- Visual: en el encaje de `CYMERA` los remolinos bajan mucho pero no desaparecen
  (el encaje tiene tramos localmente de una dirección). Mejora visible modesta.

## Modo 100 % matemático: variación total + RL (2026-12-04, sin IA)

`nucleo_cero/jpeg_tv.py` (`decodificar_jpeg(ruta)`), según IPOL 2026
doi:10.5201/ipol.2026.646: TV minimizada dentro de los intervalos de cuantización,
solo luminancia, 5 iteraciones. Coeficientes recuperados desde la Y decodificada
(sin dependencias nuevas; fiabilidad medida 0.988-0.9996). Prueba:
`.venv/bin/python -m tests.test_jpeg_tv` (sin CI todavía).

**Integrado**: `motor.mejorar_matematica()`, ajuste `solo_matematica` en la API
(apagado por defecto) e interruptor en la web app. No carga ninguna red, ni YuNet
(lo comprueba la prueba). Sale a `max(1024, 2×ancho)` con tope 2400; usa TV+RL solo
si es JPEG y se amplía ≥×2 (ancho ≤1200). Si no, bicúbica+enfoque y una nota con el
motivo. Probado en Chrome: foto 336×394 (TV+RL, 0.6 s), PNG (nota), modo normal.

Por factor de ampliación (misma prueba, sin desenfoque):
- ×1.17 y ×1.5: bicúbica+enfoque gana a TV+RL en PSNR, SSIM y LPIPS → no usar TV+RL.
- ×3: TV+RL tiene el mejor LPIPS (q50 en 3/4, resto 4/4).

Medido con referencia, 4 fotos de cámara reducidas a lado largo 1024, q50/71/85/92:
- **Ampliando ×2**, TV → `deconvolucion_clasica(reduccion_ruido=0)` supera a la actual
  en PSNR (+0.3 a +1.2 dB según degradación y q), SSIM y LPIPS (4/4 fotos en cada q),
  con y sin desenfoque previo 0.8.
- TV → bicúbica+enfoque da el mejor PSNR/SSIM sin desenfoque previo.
- **Al mismo tamaño NO sirve a la vista**: PSNR +0.3 (q50) / +0.16 (q71), peor en
  q85/92, y LPIPS peor en todos. Dirichlet apenas cambia nada. Usar TV solo como
  paso previo a ampliar.
- Sin desenfoque previo, el RL actual queda 1.5-3.5 dB bajo la bicúbica+enfoque y no
  gana en LPIPS a q71-92: la ventaja de RL20 medida en 2026-10-25 depende de que la
  foto venga desenfocada.
- Foto real 336×394 q87 (×3.05, sin referencia): TV+RL se ve con menos grano; en
  encaje/tela alisa textura. No recupera detalle nuevo. Sus caras (54 y 62 px) quedan
  bajo `cara_minima`, así que la app actual no les aplica GFPGAN.

## Dos defectos corregidos con una foto real (2026-12-04, 512×570 q85)

- **Costura horizontal bajo la barbilla**: la elipse de pegado (290+235 > 512) valía 1.0
  en el borde inferior del recorte. `motor.mascara_cara()` la lleva a 0 (prueba
  `tests/test_mascara.py`). El notebook y `upscale.md` conservan la máscara anterior.
- **Punteado en bordes oscuros** en el modo normal: RL amplificando ruido JPEG. Ahora
  el fondo clásico pasa por `jpeg_tv` si es JPEG, «Apariencia» está activa y se amplía
  ≥1.15 (`AMPLIACION_MIN_FONDO_TV`).
- Con «Pixelado» (Real-ESRGAN) activo salen aspecto plástico y un borde claro alrededor
  de la camisa; sigue apagado por defecto.
- Exportar a 2048 una salida de 1024 solo interpola: no añade detalle.

## Invariantes verificados (no re-descubrir)

- **Verificación de identidad no es opcional**: cada cara restaurada se
  compara (SFace, similitud coseno) contra la cara original. Si la
  similitud cae bajo `umbral_identidad` (0.80 por defecto), se descarta la
  restauración y queda la versión fiel — no hay forma de que una cara
  "cambiada" pase sin que el reporte lo marque.
- El umbral de identidad es **binario** en la versión actual de
  `mejorar_foto()`: si `sim < umbral_identidad`, la restauración se
  descarta por completo (no existe una zona gris de mezcla parcial —
  `banda_transicion` que mencionaban avances previos ya no está en el
  código; no asumir que existe sin verificar primero).
- **`ancho` por defecto ahora es `None`, no `1024` fijo**: si la foto
  original ya supera 1024px de ancho, escala ×2 en vez de reducirla — antes
  del fix (2026-09-24) una foto de WhatsApp más grande de lo normal se
  reducía en vez de mejorarse. Ver `mejorar_foto()` en `nucleo.py`.
- **Real-ESRGAN puede posterizar/"pintar" el fondo** en fotos ya
  comprimidas por WhatsApp — confirmado en prueba real 2026-09-24 (ver
  hallazgo completo en `upscale.md`). Fix: `usar_esrgan=False` en
  `CONFIG_SUELTA` dentro de la Celda 3. No asumir que Real-ESRGAN siempre
  mejora el fondo sin verificar la imagen completa (el efecto no se nota
  en miniaturas, solo a resolución real).
- **`unsharp_mask` de scikit-image necesita `channel_axis=2`, no `-1`**: con
  eje negativo `slice_at_axis` corta filas en vez de canales y el resto del
  array queda sin inicializar → `deconvolucion_clasica()` devolvía una foto
  negra/basura (confirmado en skimage 0.25.2 y 0.26.0, fix 2026-09-25).
- **`deconvolucion_clasica()` v2 (2026-09-25)**: la versión anterior (RL 15
  iteraciones + unsharp 1.0 en RGB) distorsionaba: 24.31 dB contra 31.38 de
  una bicúbica pura (foto demo degradada ×1/1.6, JPEG q35). Tenía marco
  oscuro (RL sin relleno), halos y ruido JPEG amplificado. La v2 quita ruido
  (NL-means h=3) → bicúbica → RL 5 iteraciones con pad reflect + unsharp
  0.3, solo en luminancia: 31.53 dB / SSIM 0.8827, la única variante medida
  que supera a la bicúbica. Más iteraciones o más `amount` bajan el PSNR.
  `fondo_clasico=True` (en `CONFIG_SUELTA`) la usa como fondo de
  `mejorar_foto()` cuando `usar_esrgan=False`.
- **`salidas_sueltas/` se limpia al inicio de la Celda 3**
  (`shutil.rmtree` + `os.makedirs`) para que cada corrida nueva no
  acumule las fotos de pruebas anteriores en el zip de descarga — antes
  de este fix, subir una foto nueva y volver a correr 3→4→5 metía
  también las fotos de corridas previas en el mismo zip.
- **La salida de `deconvolucion_clasica()` (Celda 4) siempre se guarda
  como `.png`**, sin depender de la extensión del archivo subido — el
  nombre que `files.upload()` le da al archivo no siempre tiene una
  extensión que `cv2.imwrite` sepa escribir (daba
  `error: (-2:Unspecified error) could not find a writer for the
  specified extension`).
- **CodeFormer es NO comercial** (S-Lab License 1.0). El restaurador por
  defecto es GFPGAN (Apache 2.0) precisamente por esto — no cambiar el
  default a CodeFormer para clientes que pagan.
- Real-ESRGAN (BSD-3) y GFPGAN (Apache 2.0) sí permiten uso comercial;
  YuNet/SFace de OpenCV Zoo también (Apache 2.0 / MIT).
- Sin GPU el pipeline corre en CPU (~2 min/foto). Con GPU T4 de Colab
  (gratuita) debería bajar a segundos.
- **Lectura honesta de resultados** (medida, no asumida): en fidelidad de
  píxeles (PSNR) la bicúbica + enfoque sigue ganando casi siempre — la IA limpia
  ruido y artefactos, se ve mejor, pero no es más exacta. En caras pequeñas la
  IA cambia más la identidad: por eso existen `cara_minima` y
  `umbral_identidad`. Ver `upscale.md` para la tabla completa.
  **Corrección 2026-10-25** (la versión anterior decía que en caras grandes
  la identidad era "igual o mejor que Photoshop"; no se sostiene, ver abajo).
- **Prueba medida con referencia (2026-10-25)**: 2 fotos de cámara
  2448×3264 (3 caras, 92-290 px tras degradar), degradadas ×1/2 y recuperadas
  al tamaño original, config suelta. Muestra pequeña: indicios, no conclusión.
  - Con `mezcla=0.5`: la bicúbica gana en PSNR (4/4) e identidad (4/4);
    nucleo-cero queda 0.01-0.03 por debajo en identidad (0.945-0.963 frente a
    0.963-0.987), siempre muy sobre el umbral 0.80. Solo gana en SSIM con q35.
  - **`mezcla` baja recupera identidad**: con 0.15 la identidad queda a ≤0.004
    de la bicúbica en q35 (0.968/0.970 y 0.967/0.971) y el PSNR iguala o supera
    (38.03 = 38.03; 34.45 > 34.38). Con 0.3 es intermedio. 0.5 es lo más
    alejado. **Decisión de Erick (2026-10-25): se queda `mezcla=0.5`**: a ojo,
    sobre la foto real de WhatsApp (cara de 171 px), 0.5 se ve mejor que 0.3 y
    0.15 aunque midan menos identidad. No volver a proponer bajarla sin datos
    nuevos; la identidad con 0.5 sigue muy sobre el umbral (0.969 vs 0.80).
  - **El fondo clásico solo ayuda con compresión fuerte**: con q35 iguala o
    supera a la bicúbica, con q70 pierde ~0.9 dB / 0.4 dB aunque no se
    restauren caras (`restaurar_caras=False`: 39.09 vs 39.99 y 35.37 vs 35.80).
    Su NL-means h=3 quita detalle real cuando hay poco que limpiar.
  - **Arreglado 2026-10-25 en `nucleo_cero/motor.py`** (NO en el notebook ni
    `upscale.md`, que siguen con h=3 fijo): `mejorar_foto(reduccion_ruido='auto')`
    estima la calidad JPEG con `calidad_jpeg()` (tabla de cuantización; verificada
    exacta de q20 a q95; PNG/WebP → None → h=3) y elige h con `ruido_auto()`:
    h=3 si q<45, 2 si q<65, 0 si no. Un número fuerza el valor.
    Medido contra h=3 fijo (PSNR, nucleo-cero, 2 fotos): q70 +0.8/+0.3 dB,
    q85 +1.7/+0.7 dB, q35 idéntico. Con q85 la foto 1 iguala a la bicúbica
    (SSIM 0.9498 vs 0.9496) pero la foto 2 sigue 1.2 dB abajo.
  - **Ablación 2026-10-25 (q70/q85, 2 fotos, h=0)**: el hueco de la foto 2 NO
    es del fondo: pipeline sin caras 36.62 vs 36.72 de la base (−0.1 dB) y con
    caras 35.52 → **la restauración de caras cuesta ~1.1 dB** (foto 1: ~0.2 dB).
    Es el precio esperado de GFPGAN (más nítido, no más exacto), no un bug.
    Del fondo: la bicúbica *sola* supera a `base_photoshop` (enfoque 0.6) en PSNR
    por 0.2-0.5 dB; el mejor nº de iteraciones RL depende de la foto (RL1 gana
    en la foto 1, RL5 en la foto 2 más borrosa). Todo el fondo queda dentro de
    ±0.5 dB: **PSNR no sirve para seguir afinando el fondo**; hace falta una
    métrica perceptual. No tocar iteraciones/unsharp por PSNR.
  - **LPIPS listo (2026-10-25)**: `nucleo_cero/perceptual.py` (`lpips_entre(ref, img)`,
    AlexNet, ~230 MB de pesos en la caché de torch la 1.ª vez; `lpips` en
    `requirements.txt`). `prueba_con_referencia` ya imprime la columna LPIPS↓
    (más bajo = más parecido al original a la vista). Siempre contra referencia real.
  - **LPIPS contradice a PSNR en el enfoque** (2 fotos, q70/q85, h=0):
    bicúbica sola 0.27/0.23 · bicúbica+enfoque 0.6 **0.20/0.16** · nucleo-cero
    0.23/0.20 (foto 1; la foto 2 sigue el mismo orden). El enfoque SÍ ayuda a
    la vista aunque baje el PSNR, y el unsharp 0.3 del fondo clásico queda corto:
    nucleo-cero pierde frente a la bicúbica+enfoque en las 4 pruebas.
    Las caras casi no mueven LPIPS global (0.2278→0.2281; foto 2 +0.01) porque
    ocupan poca área: **para juzgar caras hace falta LPIPS sobre el recorte de la
    cara**, aún no implementado. Esto NO prueba que la restauración se vea peor
    (Erick la prefiere a ojo con `mezcla=0.5`); solo que la métrica global no la ve.
  - **Hallazgo clave (2026-10-25): el RL de skimage NO deconvoluciona con pocas
    iteraciones.** `richardson_lucy` arranca de una imagen plana de 0.5, así que
    con 1-5 iteraciones devuelve la foto *desenfocada* por el PSF, no
    deconvolucionada. Eso explica por qué `deconvolucion_clasica` v2 "ganaba" en
    PSNR (el desenfoque lo premia) y perdía en LPIPS. `iteraciones`/`sharpen_amount`
    del barrido anterior eran, en la práctica, un botón de desenfoque.
  - **RL propio inicializado desde la propia imagen** (**integrado en `motor.py` el
    2026-10-25**: `_rl_desde_imagen`, `iteraciones=20`, `sharpen_amount=0` por defecto): LPIPS baja de forma sostenida con las iteraciones, mejor que
    la base bicúbica+enfoque 0.6 y que la versión actual. Foto 1 q85: base 0.162,
    actual 0.206, RL n=15 0.145, n=30 **0.137**; foto 2 q85: 0.385 / 0.447 / 0.349
    / **0.307**. Coste: PSNR −0.7 a −1.4 dB y SSIM −0.01 a −0.02 frente a la base.
    Mejor SIN unsharp extra (con unsharp 0.3 LPIPS empeora a n≥15). A escala real
    (escudo y logo Hot Wheels, q85) RL30 se ve lo más cercano al original, sin
    halos visibles. Bordes de alto contraste revisados después en 1 foto (postes y
    barras negras sobre blanco/azul): limpios con RL20. Faltan más fotos.
    RL propio = `est *= conv(y / conv(est, psf), psf)` en luminancia, pad reflect,
    PSF gaussiana σ=1.2.
  - **Las fotos reales de WhatsApp de Erick son q≈71 y q≈92**, no q35: el
    benchmark q35 era más duro que la realidad. Medir en q70-q90.
  - `prueba_con_referencia` re-guarda la degradada a q100, así que le pasa la
    calidad simulada a `ruido_auto` (si no, el estimador leería q100).
  - Lo que PSNR/SSIM/SFace **no miden**: nitidez y limpieza percibidas. En una
    foto de WhatsApp real (1200×1600, cara de 171 px, sim 0.969) la cara
    restaurada se ve claramente más nítida a escala real, con piel algo lisa.
    Pendiente una métrica perceptual (p. ej. LPIPS).
- **YuNet detecta maniquíes de RCP como caras** (puntaje 0.84-0.94), visto en
  una foto de grupo de 32 detecciones con ≥4 maniquíes. Hoy no daña porque
  miden <64 px y no se restauran; uno grande sí se restauraría y SFace no
  tiene sentido sobre él.
- **Fotos ya grandes se amplían ×2 sin ganar detalle**: una foto de cámara de
  8-10 MP sale a 32-39 MP (PNG de 13-30 MB) y tarda 17-27 s en el M1, no
  1.5 s. Los ~1.5 s/foto de arriba valen solo para ~1 MP (960×1280).
- Sin Docker todavía. El pipeline corre en Colab o en local (`.venv/`, ver
  "Versión local y API"). El `.pytest_cache/` de la raíz es resto del proyecto
  clásico archivado en `old/`.

## Las dos métricas que ya NO aplican aquí (sí aplicaban en `old/`)

`old/CLAUDE.md` documentaba consistencia + τ como certificado obligatorio
de todo resultado. Este pipeline no las produce: su única señal de
confianza es la similitud SFace por cara, comparada contra un umbral fijo.
No presentar salidas de este pipeline como si tuvieran las garantías del
método certificado anterior.

## Convenciones

Código y comentarios en español.
