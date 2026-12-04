"""Garantía de jpeg_tv: el resultado nunca se sale de los intervalos de cuantización.
Ejecutar: .venv/bin/python -m tests.test_jpeg_tv"""
import cv2
import numpy as np

from nucleo_cero.jpeg_tv import _dct, suavizar_luminancia


def test_respeta_intervalos_y_suaviza():
    rng = np.random.default_rng(0)
    img = cv2.GaussianBlur(rng.integers(40, 215, (64, 80)).astype(np.float32), (0, 0), 2)
    q = np.full((8, 8), 24.0)
    # "JPEG" sintético: cuantizar y decodificar bloque a bloque
    y = np.zeros_like(img)
    for i in range(0, 64, 8):
        for j in range(0, 80, 8):
            c = np.round(cv2.dct(img[i:i + 8, j:j + 8] - 128) / q)
            y[i:i + 8, j:j + 8] = cv2.idct((c * q).astype(np.float32)) + 128
    y = np.clip(y, 0, 255).round().astype(np.uint8)
    v = np.round(_dct(y.astype(float) - 128) / q)
    for costo in ('tv', 'dirichlet'):
        sal, _ = suavizar_luminancia(y, q, iteraciones=300, costo=costo)
        desvio = np.abs(_dct(sal - 128) / q - v).max()
        assert desvio <= 0.5 + 1e-6, f'{costo}: coeficiente fuera de su intervalo ({desvio:.3f})'
        assert not np.allclose(sal, y), f'{costo}: no cambió nada'


if __name__ == '__main__':
    test_respeta_intervalos_y_suaviza()
    print('OK')
