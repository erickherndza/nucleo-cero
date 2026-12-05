"""Ampliación ×2 dirigida por bordes: DCCI (PROTOTIPO, sin IA).

Zhou, Shen y Dong (2012), «direct cubic convolution interpolation». En cada píxel nuevo se
compara cuánto varía la imagen en dos direcciones y se interpola (cúbica) A LO LARGO del
borde, no a través. Si ninguna domina, se mezclan las dos. Se aplica a la luminancia.
"""
import cv2
import numpy as np

_CUBICA = np.array([-1, 9, 9, -1], np.float32) / 16
_UMBRAL, _K = 1.15, 5


def _suma(mapa, nucleo):
    return cv2.filter2D(mapa, -1, nucleo.astype(np.float32), borderType=cv2.BORDER_REFLECT)


def _decidir(d1, d2, a1, a2):
    """d1/d2: variación a lo largo de las direcciones 1 y 2; a1/a2: valor interpolado en cada una."""
    r1, r2 = (1 + d1.astype(np.float64)), (1 + d2.astype(np.float64))
    w1, w2 = 1 / (1 + d1.astype(np.float64) ** _K), 1 / (1 + d2.astype(np.float64) ** _K)
    suave = (w1 * a1 + w2 * a2) / (w1 + w2 + 1e-300)
    return np.where(r1 / r2 > _UMBRAL, a2, np.where(r2 / r1 > _UMBRAL, a1, suave)).astype(np.float32)


def _en_direccion(u, pasos):
    """Cúbica usando los 4 píxeles u[p + paso] para los pasos dados."""
    k = np.zeros((7, 7), np.float32)
    for (dy, dx), c in zip(pasos, _CUBICA):
        k[3 + dy, 3 + dx] = c
    return _suma(u, k)


def ampliar_x2(y):
    """y: canal float32 en 0-255. Devuelve 2H×2W alineado como cv2.resize (centros de píxel)."""
    y = np.pad(y.astype(np.float32), 4, mode='reflect')
    H, W = y.shape[0] * 2, y.shape[1] * 2
    u = np.zeros((H, W), np.float32)
    u[::2, ::2] = y

    # 1) píxeles (impar, impar): diagonales. Vecinos conocidos en desplazamientos impares.
    d_baja, d_sube = np.zeros((H, W), np.float32), np.zeros((H, W), np.float32)
    for dy in (-2, 0, 2):
        for dx in (-2, 0, 2):
            def v(a, b):
                return np.roll(u, (-(dy + a), -(dx + b)), (0, 1))
            d_baja += np.abs(v(1, 1) - v(-1, -1))     # dirección ↘
            d_sube += np.abs(v(-1, 1) - v(1, -1))     # dirección ↗
    a_baja = _en_direccion(u, [(-3, -3), (-1, -1), (1, 1), (3, 3)])
    a_sube = _en_direccion(u, [(3, -3), (1, -1), (-1, 1), (-3, 3)])
    u[1::2, 1::2] = _decidir(d_baja, d_sube, a_baja, a_sube)[1::2, 1::2]

    # 2) resto: ya se conocen los píxeles con (i+j) par → horizontal frente a vertical.
    dh = np.abs(np.roll(u, -1, 1) - np.roll(u, 1, 1))
    dv = np.abs(np.roll(u, -1, 0) - np.roll(u, 1, 0))
    i, j = np.mgrid[-2:3, -2:3]
    ventana = ((i + j) % 2 == 0).astype(np.float32)   # solo posiciones de la misma paridad
    d_h, d_v = _suma(dh, ventana), _suma(dv, ventana)
    a_h = _en_direccion(u, [(0, -3), (0, -1), (0, 1), (0, 3)])
    a_v = _en_direccion(u, [(-3, 0), (-1, 0), (1, 0), (3, 0)])
    nuevo = _decidir(d_h, d_v, a_h, a_v)
    u[0::2, 1::2] = nuevo[0::2, 1::2]
    u[1::2, 0::2] = nuevo[1::2, 0::2]

    # DCCI deja el píxel original k en 2k; cv2.resize lo centra en 2k+0.5
    u = cv2.warpAffine(u, np.float32([[1, 0, 0.5], [0, 1, 0.5]]), (W, H),
                       flags=cv2.INTER_LANCZOS4, borderMode=cv2.BORDER_REFLECT)
    return np.clip(u[8:-8, 8:-8], 0, 255)


def ampliar(img_bgr, ancho, alto):
    """Luminancia con DCCI ×2 (y bicúbica hasta el tamaño pedido); color con bicúbica."""
    ycc = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2YCrCb)
    y = ampliar_x2(ycc[:, :, 0])
    if (y.shape[1], y.shape[0]) != (ancho, alto):
        y = cv2.resize(y, (ancho, alto), interpolation=cv2.INTER_CUBIC)
    out = cv2.resize(ycc, (ancho, alto), interpolation=cv2.INTER_CUBIC)
    out[:, :, 0] = np.clip(y, 0, 255).round()
    return cv2.cvtColor(out, cv2.COLOR_YCrCb2BGR)


def _rampa(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mascara_bordes(y, sigma=1.5, coherencia=(0.3, 0.6), fuerza=(4, 12)):
    """0-1 por píxel de la original: borde marcado Y de una sola dirección (tensor de estructura).
    En texturas (direcciones mezcladas) y zonas planas vale ~0."""
    s = cv2.GaussianBlur(y.astype(np.float32), (0, 0), 0.7)
    gx, gy = cv2.Sobel(s, cv2.CV_32F, 1, 0) / 8, cv2.Sobel(s, cv2.CV_32F, 0, 1) / 8
    a, b, c = (cv2.GaussianBlur(v, (0, 0), sigma) for v in (gx * gx, gy * gy, gx * gy))
    coh = np.sqrt((a - b) ** 2 + 4 * c * c) / (a + b + 1e-6)
    return (_rampa(coh, *coherencia) * _rampa(np.sqrt(a + b), *fuerza)).astype(np.float32)


def ampliar_selectiva(img_bgr, ancho, alto):
    """DCCI solo en los bordes de `mascara_bordes`; el resto, bicúbica."""
    ycc = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2YCrCb)
    m = cv2.resize(mascara_bordes(ycc[:, :, 0]), (ancho, alto), interpolation=cv2.INTER_LINEAR)
    out = cv2.resize(ycc, (ancho, alto), interpolation=cv2.INTER_CUBIC)
    dirigida = cv2.cvtColor(ampliar(img_bgr, ancho, alto), cv2.COLOR_BGR2YCrCb)[:, :, 0]
    out[:, :, 0] = np.clip(m * dirigida + (1 - m) * out[:, :, 0], 0, 255).round()
    return cv2.cvtColor(out, cv2.COLOR_YCrCb2BGR)
