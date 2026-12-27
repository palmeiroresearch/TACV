# Cómo reproducir la comparación

En Linux con Python 3.12 y Node 24, usar las dependencias del
[entrenamiento anterior](../especialistas/requirements-training.txt).
El entorno de referencia utilizó PyTorch 2.8.0 CPU, torchvision 0.23.0,
NumPy 2.3.5, SciPy 1.17.0 y scikit-learn 1.8.0.

Desde una carpeta privada **fuera del repositorio**, con los directorios
prepared e ischemia, anatomia.pt e infarto.pt de la [fase anterior](../especialistas/README.md),
definir F con la ruta absoluta a este directorio. Empezar con una carpeta
fase2 nueva para evitar reutilizar predicciones de otra ejecución. Reservar
varios GB para predicciones temporales. Los comandos reutilizan los archivos
completos de la misma ejecución si el proceso se interrumpe. No distribuir
la caché ni subir imágenes o predicciones individuales al repositorio.

## Ajuste y validación

```bash
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=4
python3 "$F/predecir.py" infarto/val anatomia/val anatomia/train
python3 "$F/muestreo.py"
python3 "$F/desplazamiento.py" fit
python3 "$F/remoto.py" fit
for model in anatomia infarto
do
    python3 "$F/continuidad.py" "$model" val
    python3 "$F/paridad.py" "$model" val
done
```

## Prueba con los parámetros congelados

```bash
python3 "$F/predecir.py" anatomia/test infarto/test
python3 "$F/anatomia_contexto.py" fit
python3 "$F/anatomia_contexto.py" test
python3 "$F/desplazamiento.py" test
python3 "$F/remoto.py" test
for model in anatomia infarto
do
    python3 "$F/continuidad.py" "$model" test
    python3 "$F/paridad.py" "$model" test
done
python3 "$F/comprobar.py" fase2
```

Para verificar solo las tablas versionadas, ejecutar `python3 comprobar.py`
desde este directorio. Las comparaciones de JavaScript usan Node y los
tensores reales congelados de PyTorch. No vuelven a ejecutar el visor. Las
tablas, los coeficientes y los árboles son resultados experimentales y
no se pueden cargar con el importador .tacvweb de 1.12.0.
