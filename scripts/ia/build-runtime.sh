#!/bin/sh
set -eu
python3 -m ziglang cc --target=wasm32-freestanding -msimd128 -nostdlib -fno-builtin -O3 -Wl,--no-entry -Wl,--export-memory -Wl,--strip-all unet.c -o unet.wasm
