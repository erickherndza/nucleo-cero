"""Decodificación JPEG por variación total (sin IA).

Basado en Li et al., IPOL 2026 (doi:10.5201/ipol.2026.646). El JPEG solo dice en qué
intervalo estaba cada coeficiente DCT; el decodificador normal toma el centro. Aquí se
busca, dentro de esos intervalos, la imagen con menor variación (menos bloques y halos):
descenso por gradiente + proyección al intervalo. Solo luminancia, como en el artículo.

Los coeficientes no se leen del archivo: se recuperan como round(DCT(Y)/q) a partir de la
luminancia decodificada. `fiabilidad` indica cuán cerca de un entero quedó esa división;
los píxeles saturados (0/255) y las tablas con q≈1 la empeoran.
"""
import cv2
import numpy as np
from PIL import Image, ImageOps
from scipy.fft import dctn, idctn


def _a_bloques(x):
    h, w = x.shape
    return x.reshape(h // 8, 8, w // 8, 8).swapaxes(1, 2)


def _de_bloques(b):
    nh, nw = b.shape[:2]
    return b.swapaxes(1, 2).reshape(nh * 8, nw * 8)


def _dct(x):
    return dctn(_a_bloques(x), axes=(2, 3), norm='ortho')


def _idct(c):
    return _de_bloques(idctn(c, axes=(2, 3), norm='ortho'))


def _costo_y_gradiente(u, costo, eps=1e-8):
    """J(u) y su (sub)gradiente. 'tv' = variación total; 'dirichlet' = suma de |∇u|²."""
    dx, dy = np.zeros_like(u), np.zeros_like(u)
    dx[:-1] = u[1:] - u[:-1]
    dy[:, :-1] = u[:, 1:] - u[:, :-1]
    n2 = dx * dx + dy * dy
    if costo == 'tv':
        n = np.sqrt(n2 + eps)
        J, px, py = n.sum(), dx / n, dy / n
    elif costo == 'dirichlet':
        J, px, py = n2.sum(), 2 * dx, 2 * dy
    else:
        raise ValueError(f'costo desconocido: {costo}')
    g = -(px + py)
    g[1:] += px[:-1]
    g[:, 1:] += py[:, :-1]
    return float(J), g


BETA = {'tv': 0.8, 'dirichlet': 0.01}   # paso inicial del artículo (tabla 3)


def suavizar_luminancia(y, q, iteraciones=5, costo='tv', beta=None):
    """y: luminancia decodificada (H×W, 0-255). q: tabla 8×8 en orden natural.
    Devuelve (luminancia float, fiabilidad 0-1). Los bordes que no completan un bloque
    de 8 se dejan como venían."""
    beta = BETA[costo] if beta is None else beta
    h, w = (s - s % 8 for s in y.shape)
    u = y[:h, :w].astype(np.float64) - 128
    c = _dct(u) / q
    v = np.round(c)
    fiabilidad = float(np.mean(np.abs(c - v) < 0.25))
    bajo, alto = (v - 0.5) * q, (v + 0.5) * q
    mejor, J_mejor = u, _costo_y_gradiente(u, costo)[0]
    for k in range(1, iteraciones + 1):
        _, g = _costo_y_gradiente(u, costo)
        u = _idct(np.clip(_dct(u - beta / k * g), bajo, alto))
        J = _costo_y_gradiente(u, costo)[0]
        if J < J_mejor:
            mejor, J_mejor = u, J
    salida = y.astype(np.float64).copy()
    salida[:h, :w] = mejor + 128
    return salida, fiabilidad


def decodificar_jpeg(ruta, iteraciones=5, costo='tv'):
    """Lee un JPEG y devuelve (BGR uint8 con rotación EXIF aplicada, fiabilidad)."""
    im = Image.open(ruta)
    if im.format != 'JPEG' or im.mode not in ('RGB', 'L'):
        raise ValueError('se necesita un JPEG en color o gris, tal como llegó')
    q = np.array(im.quantization[0], float).reshape(8, 8)   # Pillow ≥8.3: orden natural
    exif = im.getexif()
    gris = im.mode == 'L'
    im.draft('L' if gris else 'YCbCr', im.size)             # sin pasar por RGB
    if not gris and im.mode != 'YCbCr':
        raise ValueError('este JPEG no guarda la luminancia por separado')
    a = np.array(im)
    y = a if gris else a[:, :, 0]
    y2, fiabilidad = suavizar_luminancia(y, q, iteraciones, costo)
    y2 = np.clip(y2, 0, 255).round().astype(np.uint8)
    if gris:
        sal = Image.fromarray(y2)
    else:
        a = a.copy()
        a[:, :, 0] = y2
        sal = Image.fromarray(a, 'YCbCr')
    sal = sal.convert('RGB')
    if exif:
        sal.info['exif'] = exif.tobytes()
        sal = ImageOps.exif_transpose(sal)
    return cv2.cvtColor(np.array(sal), cv2.COLOR_RGB2BGR), fiabilidad
