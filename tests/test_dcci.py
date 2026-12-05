"""DCCI debe quedar alineado como cv2.resize (si no, se desplaza medio píxel) y seguir los bordes.
Ejecutar: .venv/bin/python -m tests.test_dcci"""
import cv2
import numpy as np

from nucleo_cero.dcci import ampliar_x2, mascara_bordes


def test_alineado_y_tamano():
    y, x = np.mgrid[0:40, 0:50]
    img = (3 * x + 2 * y).astype(np.float32)
    a = ampliar_x2(img)
    b = cv2.resize(img, (100, 80), interpolation=cv2.INTER_LINEAR)
    assert a.shape == (80, 100), a.shape
    dif = np.abs(a - b)[8:-8, 8:-8].max()
    assert dif < 0.05, f'desalineado respecto a cv2.resize ({dif:.2f})'


def test_diagonal_mejor_que_bicubica():
    y, x = np.mgrid[0:128, 0:128]
    hr = cv2.GaussianBlur(np.where(x + y < 128, 40.0, 210.0).astype(np.float32), (0, 0), 0.7)
    lr = cv2.resize(hr, (64, 64), interpolation=cv2.INTER_AREA)
    error = lambda im: float(np.abs(im - hr)[16:-16, 16:-16].mean())
    d, c = error(ampliar_x2(lr)), error(cv2.resize(lr, (128, 128), interpolation=cv2.INTER_CUBIC))
    assert d < c, f'en una diagonal DCCI ({d:.3f}) no mejora a la bicúbica ({c:.3f})'


def test_mascara_solo_en_bordes_de_una_direccion():
    y, x = np.mgrid[0:96, 0:96]
    borde = np.where(x + y < 96, 40.0, 210.0)
    cuadros = np.where(((x // 4) + (y // 4)) % 2 == 0, 40.0, 210.0)   # textura: direcciones mezcladas
    plano = np.full((96, 96), 128.0)
    dentro = lambda m: float(m[16:-16, 16:-16].mean())
    assert mascara_bordes(borde)[48, 47] > 0.95, 'no detecta un borde diagonal claro'
    assert dentro(mascara_bordes(cuadros)) < 0.15, f'marca la textura ({dentro(mascara_bordes(cuadros)):.2f})'
    assert dentro(mascara_bordes(plano)) < 1e-6, 'marca una zona plana'


if __name__ == '__main__':
    test_mascara_solo_en_bordes_de_una_direccion()
    test_alineado_y_tamano()
    test_diagonal_mejor_que_bicubica()
    print('OK')
