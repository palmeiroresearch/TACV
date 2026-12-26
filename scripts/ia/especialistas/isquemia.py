"""Investigación con PNG AISD originales. Adaptado de DROID-dev-bit (2026),
GATUNet, MIT, revisión 025b788fffd46981c465b2fb1a39b4446e85f07e. Ver LICENSE-GAT.txt.
Se conserva el preprocesamiento de eval_hybrid_clean_aisd10.py y su umbral.
"""
from hashlib import sha256
from pathlib import Path
from io import BytesIO
import numpy as np
import torch
from torch import nn
import torch.nn.functional as F
from scipy import ndimage
from scipy.spatial import cKDTree
from skimage.segmentation import slic
from skimage.measure import regionprops_table, block_reduce
from torch_geometric.nn import GATv2Conv
N_SEG, COMP, K_CONTRA = 300, 0.1, 2
class GATModel(nn.Module):
    def __init__(self, in_ch=6, hidden=64, heads=4, dropout=0.1):
        super().__init__()
        self.c1 = GATv2Conv(in_ch, hidden, heads=heads)
        self.c2 = GATv2Conv(hidden * heads, hidden, heads=1)
        self.head = nn.Linear(hidden, 1); self.dropout = dropout
    def forward(self, x, ei):
        x = F.elu(self.c1(x, ei)); x = F.dropout(x, self.dropout, self.training)
        x = F.elu(self.c2(x, ei)); return self.head(x).squeeze(-1)


class LightUNet(nn.Module):
    def __init__(self, cin=2, f=16):
        super().__init__()
        def blk(i, o): return nn.Sequential(nn.Conv2d(i, o, 3, padding=1), nn.BatchNorm2d(o), nn.ReLU(True),
                                             nn.Conv2d(o, o, 3, padding=1), nn.BatchNorm2d(o), nn.ReLU(True))
        self.e1 = blk(cin, f); self.e2 = blk(f, 2 * f); self.bott = blk(2 * f, 4 * f); self.pool = nn.MaxPool2d(2)
        self.up2 = nn.ConvTranspose2d(4 * f, 2 * f, 2, stride=2); self.d2 = blk(4 * f, 2 * f)
        self.up1 = nn.ConvTranspose2d(2 * f, f, 2, stride=2);     self.d1 = blk(2 * f, f); self.out = nn.Conv2d(f, 1, 1)
    def forward(self, x):
        e1 = self.e1(x); e2 = self.e2(self.pool(e1)); b = self.bott(self.pool(e2))
        d2 = self.d2(torch.cat([self.up2(b), e2], 1)); d1 = self.d1(torch.cat([self.up1(d2), e1], 1))
        return self.out(d1).squeeze(1)


def up2(a): return np.repeat(np.repeat(a, 2, axis=-2), 2, axis=-1)
def down_mean(a): return block_reduce(np.asarray(a, np.float32), (2, 2), np.mean)
def brain_mask(img01):
    m = img01 > 0.06
    m = ndimage.binary_fill_holes(m)
    lbl, n = ndimage.label(m)
    if n == 0: return m.astype(bool)
    sizes = ndimage.sum(np.ones_like(lbl), lbl, range(1, n + 1))
    big = lbl == (int(np.argmax(sizes)) + 1)
    return ndimage.binary_fill_holes(big).astype(bool)

def asym_signed_abs(img, brain):
    H, W = img.shape
    ys, xs = np.where(brain)
    mid = xs.mean() if len(xs) else W / 2.0
    xi = np.arange(W); mirrored_x = np.clip(np.round(2 * mid - xi).astype(int), 0, W - 1)
    flipped = img[:, mirrored_x]
    signed = (img - flipped) * brain
    return signed.astype(np.float32), np.abs(signed).astype(np.float32)

def build_nodes_edges(img, brain, a_abs, a_sig):
    H, W = img.shape
    if not brain.any(): return None
    seg = slic(img, n_segments=N_SEG, compactness=COMP, start_label=1, mask=brain, channel_axis=None)
    props = regionprops_table(seg, intensity_image=img, properties=('label', 'centroid', 'intensity_mean'))
    labels = props['label']; N = len(labels)
    if N == 0: return None
    cy = props['centroid-0']; cx = props['centroid-1']; mean_int = props['intensity_mean']
    x_raw = np.zeros((N, 6), dtype=np.float32); pos = np.zeros((N, 2), dtype=np.float32)
    for i, lab in enumerate(labels):
        m = seg == lab
        x_raw[i, 0] = mean_int[i]
        x_raw[i, 1] = float(a_abs[m].mean())
        x_raw[i, 2] = float(a_sig[m].mean())
        x_raw[i, 3] = cx[i] / W
        x_raw[i, 4] = cy[i] / H
        x_raw[i, 5] = float(img[m].std())
        pos[i] = (cx[i], cy[i])
    edges = set()
    ys_all, xs_all = np.where(seg > 0)
    for dy, dx in ((0, 1), (1, 0)):
        ny = np.clip(ys_all + dy, 0, H - 1); nx_ = np.clip(xs_all + dx, 0, W - 1)
        a = seg[ys_all, xs_all]; b = seg[ny, nx_]
        for la, lb in zip(a, b):
            if la != lb and la != 0 and lb != 0:
                lo, hi = sorted((int(la), int(lb))); edges.add((lo, hi))
    lab2idx = {int(l): i for i, l in enumerate(labels)}
    mid = float(pos[:, 0].mean())
    left = np.where(pos[:, 0] < mid)[0]; right = np.where(pos[:, 0] >= mid)[0]
    if len(left) and len(right):
        mirrored = pos[left].copy(); mirrored[:, 0] = 2 * mid - mirrored[:, 0]
        tree = cKDTree(pos[right]); k = min(K_CONTRA, len(right))
        _, nn = tree.query(mirrored, k=k); nn = np.atleast_2d(nn)
        if k == 1: nn = nn.reshape(-1, 1)
        for li, row in zip(left, nn):
            for rj in np.atleast_1d(row):
                lo, hi = sorted((int(labels[li]), int(labels[right[int(rj)]]))); edges.add((lo, hi))
    ei = []
    for a, b in edges:
        ia, ib = lab2idx[a], lab2idx[b]; ei.append((ia, ib)); ei.append((ib, ia))
    edge_index = np.array(ei, dtype=np.int64).T if ei else np.zeros((2, 0), dtype=np.int64)
    return x_raw, pos, edge_index, seg, labels

WEIGHTS = {
    'best_gat_holdout.pth': '7ac3706f20696e8f6c600df5e4069dedc59c207de175d9aaada88e5c277ceb55',
    'best_hybrid_clean.pth': '71a308368afcd9c4d2089aea75a0d30a25dbbcfc6194c612e254d5f1fa17e68b'
}


def load(directory):
    models = (GATModel(), LightUNet(2,16))
    for model, (filename, digest) in zip(models, WEIGHTS.items()):
        data = (Path(directory)/filename).read_bytes()
        if sha256(data).hexdigest() != digest:
            raise ValueError('Pesos incorrectos en '+filename)
        model.load_state_dict(torch.load(BytesIO(data),map_location='cpu',weights_only=True))
        model.eval()
    return models


@torch.inference_mode()
def predict(pixels, models):
    if pixels.shape != (512,512) or pixels.dtype != np.uint8:
        raise ValueError('Se requiere el corte original de AISD de 512 × 512.')
    gat, hyb = models
    img = pixels.astype(np.float32)/255.
    br = brain_mask(img)
    a_sig, a_abs = asym_signed_abs(img,br)
    out = build_nodes_edges(img,br,a_abs,a_sig)
    if out is None:
        return None
    x_raw, pos, ei, seg, labels = out
    x = x_raw.copy(); x[:,5] = (x[:,5]-x[:,5].mean())/(x[:,5].std()+1e-8)
    with torch.no_grad():
        prob = torch.sigmoid(gat(torch.from_numpy(x).float(), torch.from_numpy(ei))).numpy()
    prior = np.zeros_like(img, np.float32)
    for lab, pv in zip(labels, prob): prior[seg==lab]=pv
    ct256 = down_mean((img*br).astype(np.float32)); gp256 = down_mean(prior)
    X = torch.from_numpy(np.stack([ct256, gp256])[None].astype(np.float32))
    with torch.no_grad():
        p256 = torch.sigmoid(hyb(X)).numpy()[0]
    p512 = up2(p256); pred = p512 > 0.9
    return pred
