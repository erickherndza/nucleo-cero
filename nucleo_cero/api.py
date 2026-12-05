"""API REST. Arranque: uvicorn nucleo_cero.api:app --port 8010

Dos capas en el mismo servidor:
- v1 síncrona (`/api/v1/procesar`, `/estado`, `/resultado`, `/metricas`): una foto, una petición.
- Flujo de la web app (`/api/v1/fotos`, `/jobs`, `/exportar`…): subir → mejorar → exportar.

Trabajos en memoria (se pierden al reiniciar; las fotos quedan en `data/`). Un solo hilo de
proceso: el motor comparte modelos en memoria y no es thread-safe, así que un candado serializa todo.
"""
import io
import itertools
import os
import re
import shutil
import threading
import time
import uuid
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import List, Literal

import cv2
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from PIL import Image

from .__main__ import CONFIG
from .config import DEVICE

DATOS = Path(os.environ.get('NUCLEO_DATOS', 'data'))
ENTRADA, SALIDA, FOTOS = DATOS / 'input', DATOS / 'output', DATOS / 'fotos'
STATIC = Path(__file__).parent / 'static'
MAX_BYTES = 25 * 1024 * 1024
MAX_FOTOS = 20
EXTENSIONES = {'.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif'}
EXT_V1 = {'.jpg', '.jpeg', '.png', '.webp'}
NO_CACHE = {'Cache-Control': 'no-store'}

app = FastAPI(title='nucleo-cero', version='0.2')
_candado = threading.Lock()
_pool = ThreadPoolExecutor(max_workers=1)   # cola FIFO de un solo trabajador
_trabajos = {}   # v1: job_id -> dict
_tiempos = []
_fotos = {}      # id -> dict (estado de cada foto de la web app)
_jobs = {}       # job_id -> dict
_orden = itertools.count()


# ─── v1 síncrona ────────────────────────────────────────────────────
@app.post('/api/v1/procesar')
async def procesar(foto: UploadFile = File(...), esrgan: bool = False):
    ext = Path(foto.filename or '').suffix.lower()
    if ext not in EXT_V1:
        raise HTTPException(415, f'Formato no soportado ({ext or "sin extensión"}). Usa {sorted(EXT_V1)}')
    datos = await foto.read()
    if len(datos) > MAX_BYTES:
        raise HTTPException(413, 'La foto supera 25 MB')
    job_id = uuid.uuid4().hex[:12]   # nombre propio: nunca se usa el del cliente en disco
    ENTRADA.mkdir(parents=True, exist_ok=True)
    ruta = ENTRADA / f'{job_id}{ext}'
    ruta.write_bytes(datos)

    from . import motor   # import diferido: arranque rápido, modelos al primer uso
    t0 = time.perf_counter()
    try:
        with _candado:
            _, _, reporte, rutas = motor.mejorar_foto(
                str(ruta), carpeta_salida=str(SALIDA), verbose=False, **dict(CONFIG, usar_esrgan=esrgan))
    except Exception as e:
        _trabajos[job_id] = {'estado': 'error', 'error': str(e)}
        raise HTTPException(422, f'No se pudo procesar la imagen: {e}')
    dt = round(time.perf_counter() - t0, 2)
    _tiempos.append(dt)
    _trabajos[job_id] = {'estado': 'listo', 'segundos': dt, 'caras': reporte, 'resultado': rutas['resultado']}
    return {'job_id': job_id, **_trabajos[job_id], 'resultado': f'/api/v1/resultado/{job_id}'}


@app.get('/api/v1/estado/{job_id}')
def estado(job_id: str):
    if job_id not in _trabajos:
        raise HTTPException(404, 'job_id desconocido')
    return {k: v for k, v in _trabajos[job_id].items() if k != 'resultado'}


@app.get('/api/v1/resultado/{job_id}')
def resultado(job_id: str):
    t = _trabajos.get(job_id)
    if not t or t['estado'] != 'listo':
        raise HTTPException(404, 'resultado no disponible')
    return FileResponse(t['resultado'], media_type='image/png', filename=f'{job_id}_mejorada.png')


@app.get('/api/v1/metricas')
def metricas():
    n = len(_tiempos)
    return {'procesadas': n, 'promedio_s': round(sum(_tiempos) / n, 2) if n else None}


# ─── Web app: configuración y ajustes ───────────────────────────────
class Ajustes(BaseModel):
    nivel: Literal['sutil', 'equilibrado', 'intenso'] = 'equilibrado'
    apariencia: bool = True      # quita ruido y bloques de compresión
    iluminacion: bool = False    # CLAHE suave (experimental, sin medir)
    pixelado: bool = False       # Real-ESRGAN (puede posterizar el fondo: por defecto apagado, medido)
    estructura: bool = True      # Richardson-Lucy (define bordes y texturas)
    proteger_caras: bool = True  # verificar identidad; apagado = restaurar sin verificar
    solo_matematica: bool = False  # sin redes neuronales: TV + RL (ignora pixelado y caras)
    suavizar_bordes: bool = False  # solo en modo matemático: DCCI en bordes de una dirección


# PROPUESTA sin calibrar con fotos variadas (uxabilidad.md §7). Equilibrado = valores medidos/elegidos.
NIVELES = {
    'sutil':       dict(mezcla=0.3, umbral=0.85, iteraciones=8),
    'equilibrado': dict(mezcla=0.5, umbral=0.80, iteraciones=20),
    'intenso':     dict(mezcla=0.7, umbral=0.75, iteraciones=30),
}


def params_motor(a: Ajustes) -> dict:
    n = NIVELES[a.nivel]
    return dict(CONFIG, usar_esrgan=a.pixelado, fondo_clasico=True, mezcla=n['mezcla'],
                umbral_identidad=n['umbral'] if a.proteger_caras else 0.0,
                iteraciones=n['iteraciones'] if a.estructura else 0,
                reduccion_ruido='auto' if a.apariencia else 0, iluminacion=a.iluminacion)


def ancho_proceso(w0: int) -> int:
    """1024 para fotos pequeñas; ×2 para las grandes, con tope (ampliar más no agrega detalle)."""
    return 1024 if w0 <= 1024 else min(w0 * 2, 2400)


@app.get('/api/v1/config')
def config():
    return {'max_mb': MAX_BYTES // 2**20, 'max_fotos': MAX_FOTOS, 'dispositivo': DEVICE.type,
            'formatos': sorted(EXTENSIONES), 'niveles': NIVELES,
            'almacenamiento': 'Las fotos se guardan solo en este equipo (carpeta data/).'}


# ─── Web app: fotos ─────────────────────────────────────────────────
def _dir(fid: str) -> Path:
    if fid not in _fotos:
        raise HTTPException(404, 'foto desconocida')
    return FOTOS / fid


def _publica(f: dict) -> dict:
    return {k: v for k, v in f.items() if not k.startswith('_')}


def _guardar_jpg(ruta: Path, img, lado=None, q=90):
    if lado:
        h, w = img.shape[:2]
        s = lado / max(h, w)
        if s < 1:
            img = cv2.resize(img, (round(w * s), round(h * s)), interpolation=cv2.INTER_AREA)
    cv2.imwrite(str(ruta), img, [cv2.IMWRITE_JPEG_QUALITY, q])


@app.post('/api/v1/fotos')
async def subir(fotos: List[UploadFile] = File(...)):
    from . import motor
    if len(fotos) > MAX_FOTOS:
        raise HTTPException(413, f'Máximo {MAX_FOTOS} fotos a la vez')
    ok, errores = [], []
    for up in fotos:
        nombre = up.filename or 'foto'
        ext = Path(nombre).suffix.lower()
        if ext not in EXTENSIONES:
            errores.append({'nombre': nombre, 'error': f'Formato no soportado ({ext or "sin extensión"})'})
            continue
        datos = await up.read()
        if len(datos) > MAX_BYTES:
            errores.append({'nombre': nombre, 'error': f'Supera {MAX_BYTES // 2**20} MB'})
            continue
        fid = uuid.uuid4().hex[:12]   # nombre propio en disco: nunca el del cliente
        carpeta = FOTOS / fid
        carpeta.mkdir(parents=True, exist_ok=True)
        ruta = carpeta / f'original{ext}'
        ruta.write_bytes(datos)
        try:
            img = motor.leer_imagen(str(ruta))   # EXIF, HEIC, gris, PNG con transparencia
            _guardar_jpg(carpeta / 'vista.jpg', img, lado=1600)
            _guardar_jpg(carpeta / 'miniatura.jpg', img, lado=160, q=85)
        except Exception:
            shutil.rmtree(carpeta, ignore_errors=True)
            errores.append({'nombre': nombre, 'error': 'No se pudo leer la imagen (¿archivo dañado?)'})
            continue
        h, w = img.shape[:2]
        _fotos[fid] = {'id': fid, 'nombre': nombre, 'ancho': w, 'alto': h, 'bytes': len(datos),
                       'calidad_jpeg': motor.calidad_jpeg(str(ruta)), 'estado': 'subida', 'error': None,
                       'job': None, 'ajustes_aplicados': None, 'resultado': None, '_ruta': str(ruta)}
        ok.append(_publica(_fotos[fid]))
    return {'fotos': ok, 'errores': errores}


@app.get('/api/v1/fotos')
def listar():
    return [_publica(f) for f in _fotos.values()]


@app.get('/api/v1/fotos/{fid}')
def ver(fid: str):
    _dir(fid)
    return _publica(_fotos[fid])


@app.delete('/api/v1/fotos/{fid}')
def borrar(fid: str):
    _dir(fid)
    shutil.rmtree(FOTOS / fid, ignore_errors=True)
    _fotos.pop(fid, None)
    return {'ok': True}


def _archivo(fid: str, nombre: str):
    ruta = _dir(fid) / nombre
    if not ruta.exists():
        raise HTTPException(404, 'archivo no disponible')
    return FileResponse(ruta, media_type='image/jpeg', headers=NO_CACHE)


@app.get('/api/v1/fotos/{fid}/miniatura')
def miniatura(fid: str):
    return _archivo(fid, 'miniatura.jpg')


@app.get('/api/v1/fotos/{fid}/original')
def original(fid: str):
    return _archivo(fid, 'vista.jpg')


@app.get('/api/v1/fotos/{fid}/antes')
def antes(fid: str):
    return _archivo(fid, 'antes.jpg')


@app.get('/api/v1/fotos/{fid}/despues')
def despues(fid: str):
    return _archivo(fid, 'despues.jpg')


# ─── Web app: mejorar (cola de un trabajador) ───────────────────────
def _trabajo(job_id: str):
    from . import motor
    job = _jobs[job_id]
    f = _fotos.get(job['foto'])
    if f is None or job['estado'] == 'cancelado':
        return
    job['estado'] = f['estado'] = 'procesando'
    job['t0'] = time.perf_counter()
    try:
        metodo, nota = 'ia', None
        with _candado:
            if job['ajustes']['solo_matematica']:
                p = job['_params']
                salida, base, metodo, nota = motor.mejorar_matematica(
                    f['_ruta'], limpiar=job['ajustes']['apariencia'], iteraciones=p['iteraciones'],
                    iluminacion=p['iluminacion'], suavizar_bordes=job['ajustes']['suavizar_bordes'])
                reporte = []
            else:
                salida, base, reporte, _ = motor.mejorar_foto(
                    f['_ruta'], ancho=ancho_proceso(f['ancho']), guardar=False, verbose=False, **job['_params'])
        if job['cancelar'] or job['foto'] not in _fotos:
            job['estado'] = 'cancelado'
            f['estado'] = 'lista' if f['resultado'] else 'subida'
            return
        carpeta = FOTOS / f['id']
        cv2.imwrite(str(carpeta / 'despues.png'), salida, [cv2.IMWRITE_PNG_COMPRESSION, 3])
        _guardar_jpg(carpeta / 'despues.jpg', salida, q=92)
        _guardar_jpg(carpeta / 'antes.jpg', base, q=92)
        h, w = salida.shape[:2]
        dt = round(time.perf_counter() - job['t0'], 1)
        _tiempos.append(dt)
        job.update(estado='listo', segundos=dt, caras=reporte, ancho_final=w, alto_final=h, metodo=metodo, nota=nota)
        f.update(estado='lista', error=None, ajustes_aplicados=job['ajustes'],
                 resultado={'segundos': dt, 'caras': reporte, 'ancho': w, 'alto': h, 'job': job_id,
                            'metodo': metodo, 'nota': nota},
                 _exports={})
    except Exception as e:
        job.update(estado='error', error=str(e))
        f.update(estado='error', error=f'No se pudo procesar: {e}')


@app.post('/api/v1/fotos/{fid}/mejorar')
def mejorar(fid: str, ajustes: Ajustes):
    _dir(fid)
    f = _fotos[fid]
    if f['estado'] in ('en_cola', 'procesando'):
        raise HTTPException(409, 'Esta foto ya se está procesando')
    job_id = f'{fid}-{uuid.uuid4().hex[:6]}'
    _jobs[job_id] = {'id': job_id, 'foto': fid, 'estado': 'en_cola', 'error': None, 'cancelar': False,
                     'ajustes': ajustes.model_dump(), '_params': params_motor(ajustes), '_orden': next(_orden)}
    f.update(estado='en_cola', job=job_id, error=None)
    _jobs[job_id]['_futuro'] = _pool.submit(_trabajo, job_id)
    return {'job_id': job_id}


def _pub_job(j: dict) -> dict:
    d = {k: v for k, v in j.items() if not k.startswith('_') and k != 't0'}
    if j['estado'] == 'procesando':
        d['transcurrido'] = round(time.perf_counter() - j['t0'], 1)
    if j['estado'] == 'en_cola':
        d['posicion'] = 1 + sum(1 for x in _jobs.values() if x['estado'] == 'en_cola' and x['_orden'] < j['_orden'])
    return d


@app.get('/api/v1/jobs/{job_id}')
def ver_job(job_id: str):
    if job_id not in _jobs:
        raise HTTPException(404, 'job desconocido')
    return _pub_job(_jobs[job_id])


@app.delete('/api/v1/jobs/{job_id}')
def cancelar(job_id: str):
    j = _jobs.get(job_id)
    if not j:
        raise HTTPException(404, 'job desconocido')
    f = _fotos.get(j['foto'])
    j['cancelar'] = True
    if j['_futuro'].cancel():       # aún no empezó: se descarta sin gastar proceso
        j['estado'] = 'cancelado'
        if f:
            f['estado'] = 'lista' if f['resultado'] else 'subida'
    return _pub_job(j)


# ─── Web app: exportar ──────────────────────────────────────────────
class Exportacion(BaseModel):
    formato: Literal['jpg', 'png'] = 'jpg'
    calidad: int = Field(88, ge=60, le=100)
    ancho: int = Field(1024, ge=100, le=8000)
    web: bool = True
    webp: bool = False


def _stem(nombre: str) -> str:
    base = re.sub(r'[^\w\-]+', '_', Path(nombre).stem, flags=re.UNICODE).strip('_')
    return (base or 'foto')[:60]


def _exportar(f: dict, o: Exportacion) -> list:
    if f['estado'] != 'lista':
        raise HTTPException(409, 'Esta foto todavía no tiene una versión mejorada')
    carpeta = FOTOS / f['id'] / 'export'
    shutil.rmtree(carpeta, ignore_errors=True)
    carpeta.mkdir(parents=True)
    im = Image.open(FOTOS / f['id'] / 'despues.png').convert('RGB')
    if o.ancho != im.width:
        im = im.resize((o.ancho, round(im.height * o.ancho / im.width)), Image.LANCZOS)
    stem = _stem(f['nombre']) + '_mejorada' + ('_web' if o.web else '')
    salidas = []
    if o.formato == 'jpg':
        im.save(carpeta / f'{stem}.jpg', 'JPEG', quality=80 if o.web else o.calidad,
                optimize=True, progressive=o.web)   # sin EXIF: la imagen se reconstruye desde píxeles
        salidas.append(f'{stem}.jpg')
    else:
        im.save(carpeta / f'{stem}.png', 'PNG', optimize=True)
        salidas.append(f'{stem}.png')
    if o.web and o.webp:
        im.save(carpeta / f'{stem}.webp', 'WEBP', quality=80)
        salidas.append(f'{stem}.webp')
    f['_exports'] = {n: carpeta / n for n in salidas}
    return [{'nombre': n, 'ancho': im.width, 'alto': im.height, 'bytes': (carpeta / n).stat().st_size,
             'url': f'/api/v1/descargas/{f["id"]}/{n}'} for n in salidas]


@app.post('/api/v1/fotos/{fid}/exportar')
def exportar(fid: str, o: Exportacion):
    _dir(fid)
    return {'archivos': _exportar(_fotos[fid], o)}


@app.get('/api/v1/descargas/{fid}/{nombre}')
def descargar(fid: str, nombre: str):
    _dir(fid)
    ruta = _fotos[fid].get('_exports', {}).get(nombre)   # solo nombres generados por nosotros
    if not ruta or not Path(ruta).exists():
        raise HTTPException(404, 'archivo no generado')
    return FileResponse(ruta, filename=nombre)


class ExportacionZip(Exportacion):
    ids: List[str]


@app.post('/api/v1/exportar-zip')
def exportar_zip(o: ExportacionZip):
    buf, usados = io.BytesIO(), set()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_STORED) as z:   # las imágenes ya vienen comprimidas
        for fid in o.ids:
            _dir(fid)
            f = _fotos[fid]
            for a in _exportar(f, o):
                nombre = a['nombre']
                if nombre in usados:   # dos fotos con el mismo nombre de archivo
                    nombre = f'{Path(nombre).stem}_{fid[:4]}{Path(nombre).suffix}'
                usados.add(nombre)
                z.write(f['_exports'][a['nombre']], nombre)
    return Response(buf.getvalue(), media_type='application/zip',
                    headers={'Content-Disposition': 'attachment; filename="nucleo-cero_fotos.zip"'})


# ─── Interfaz ───────────────────────────────────────────────────────
@app.get('/', include_in_schema=False)
def inicio():
    return FileResponse(STATIC / 'index.html', headers=NO_CACHE)


app.mount('/static', StaticFiles(directory=STATIC), name='static')
