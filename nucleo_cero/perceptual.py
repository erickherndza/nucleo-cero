"""Métrica perceptual LPIPS (AlexNet): 0 = idénticas a la vista, más alto = más distintas.

PSNR/SSIM no ven nitidez ni limpieza percibidas; LPIPS sí. Se usa SIEMPRE contra una
referencia real (la foto buena antes de degradarla), nunca entre dos salidas.
La 1.ª llamada descarga los pesos de AlexNet (~230 MB) a la caché de torch.
"""
import cv2
import torch
import lpips

from .config import DEVICE

_RED = {}


def _red():
    if 'lpips' not in _RED:
        _RED['lpips'] = lpips.LPIPS(net='alex', verbose=False).to(DEVICE).eval()
    return _RED['lpips']


def _a_tensor(img_bgr):
    t = torch.from_numpy(cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB)).permute(2, 0, 1).float()
    return (t / 127.5 - 1).unsqueeze(0).to(DEVICE)   # LPIPS espera [-1, 1]


@torch.no_grad()
def lpips_entre(ref_bgr, img_bgr):
    """LPIPS entre la referencia y la imagen (mismo tamaño)."""
    return float(_red()(_a_tensor(ref_bgr), _a_tensor(img_bgr)).item())
