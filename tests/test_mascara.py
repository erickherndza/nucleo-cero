"""La máscara de pegado de caras debe llegar a 0 en los bordes del recorte; si no, deja una costura.
Ejecutar: .venv/bin/python -m tests.test_mascara"""
import numpy as np

from nucleo_cero.motor import mascara_cara


def test_mascara_sin_bordes_duros():
    m = mascara_cara()
    borde = np.concatenate([m[0], m[-1], m[:, 0], m[:, -1]])
    assert borde.max() < 1e-6, f'la máscara no llega a 0 en el borde ({borde.max():.2f})'
    salto = max(np.abs(np.diff(m, axis=0)).max(), np.abs(np.diff(m, axis=1)).max())
    assert salto < 0.05, f'escalón brusco dentro de la máscara ({salto:.3f})'
    assert m[290, 256] > 0.99, 'el centro de la cara debe pegarse completo'


if __name__ == '__main__':
    test_mascara_sin_bordes_duros()
    print('OK')
