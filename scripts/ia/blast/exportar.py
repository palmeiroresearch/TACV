"""One-time export of the twelve BLAST-CT 2.1.0 checkpoints to plain float32."""
import argparse
import hashlib
import io
import json
from pathlib import Path
from urllib.request import urlopen
import numpy as np
import torch

HERE = Path(__file__).resolve().parent
REV = 'ccfa6efb6ee269b97d971a96658d78953381c08e'
BASE = f'https://raw.githubusercontent.com/biomedia-mira/blast-ct/{REV}/blast_ct/data/saved_models/'
NAME = 'BLAST-CT-12.npz'


def export(folder):
    entries = json.loads((HERE/'originales.json').read_text())
    arrays = {}
    for index, (name, expected) in enumerate(entries.items(), 1):
        if folder:
            data = (folder/name).read_bytes()
        else:
            with urlopen(BASE+name, timeout=120) as response:
                data = response.read(5000000)
        if hashlib.sha256(data).hexdigest() != expected:
            raise ValueError('Pesos incorrectos en '+name)
        state = torch.load(io.BytesIO(data), weights_only=True, map_location='cpu')
        for key, tensor in state.items():
            if key.endswith('num_batches_tracked'):
                continue
            arr = tensor.numpy()
            if arr.dtype != np.float32 or not np.isfinite(arr).all():
                raise ValueError(key)
            arrays[f'{index}/{key}'] = arr
        print(f'{index} / 12', flush=True)
    np.savez(NAME, **arrays)
    print(NAME, hashlib.sha256(Path(NAME).read_bytes()).hexdigest())


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--local', type=Path)
    export(parser.parse_args().local)
