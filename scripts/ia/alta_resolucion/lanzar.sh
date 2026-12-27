#!/usr/bin/env bash
# Ejecutar desde la carpeta privada con las fuentes AISD y el checkpoint.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:?Indicar directorio de trabajo}"
mkdir -p "$out"
exec 9>"$out/tarea.lock"
flock -n 9 || exit 1
export OMP_NUM_THREADS=4 OMP_WAIT_POLICY=PASSIVE OPENBLAS_NUM_THREADS=1
echo "Inicio $(date -u)"
python3 -u "$here/datos.py" "$out/datos" images.zip 1d08fFpEvK4D6YTKfRlNuv_OlIxigZxl6.zip
python3 -u "$here/entrenar320.py" "$out"
python3 -u "$here/exportar320.py" "$out"
echo "Terminado $(date -u)"
