# Contexto local para TACV 1.14.0

Solo investigación no comercial. Las métricas son internas. No usar para
diagnóstico, descarte, triaje, tratamiento ni informes. Consultar el
[protocolo](PROTOCOLO.md), las [fuentes y licencias](../especialistas/README.md)
y las [tablas agregadas](resultados).

Se ajustaron tres clasificadores nuevos sobre las redes congeladas de 1.13.0.
No se modificó la desviación. Se usaron 139 series para sangre y 301 para
los dos patrones de infarto. Los 50 descriptores por píxel incluyen tres
escalas espaciales y los cortes adyacentes. Las muestras se extraen solo de
propuestas de cada red. Esta segunda etapa no localiza lesiones que no dejen
suficiente señal en la primera. El muestreo cambia la prevalencia.

| Objetivo | Dice global original y candidato | Cortes negativos marcados | Decisión |
|---|---:|---:|---|
| Sangre | 0,695 → 0,731 | 44 → 40 | Capa opcional |
| Agudo | 0,608 → 0,627 | 127 → 94 | Capa opcional |
| Antiguo | 0,149 → 0,239 | 16 → 29 | Excluido |
| Extensión de contorno antiguo | 0,149 → 0,225 | 16 → 19 | Excluida |

En la extensión de contornos antiguos no cambiaron los cortes con marcas
antes de excluir la etiqueta 5. Tras excluirla, en tres cortes negativos
apareció señal fuera de las áreas de edad desconocida. El análisis adicional
tampoco cumplió el límite en validación. El modelo de contexto agudo aumentó
la cobertura de la referencia borrosa y redujo la cobertura aguda global.
El de sangre mejoró la cobertura pero redujo la precisión por píxel. En el
caso de auditoría BHSD hubo intersección en 15 de 21 cortes frente a 16.
Los intervalos, conteos completos y límites figuran en los JSON.

## Reproducción

En el entorno de [fase 2](../fase2/REPRODUCIR.md) con Node 24 y ONNX Runtime
1.23.2, desde una carpeta privada con las cachés de esa fase y las de
[320](../alta_resolucion/README.md), definir P como este directorio, D como
la salida de alta resolución y B como una carpeta privada nueva. Conservar
las rutas de dependencias de Python y añadir los directorios hermanos.

```bash
export PYTHONPATH="$P/../alta_resolucion:$P/../fase2:$P/../especialistas:$PYTHONPATH"
python3 "$P/extra.py" "$B/extra"
python3 "$P/muestra320.py" "$D" "$B/muestra"
python3 "$P/entrenar_contexto.py" sangre "$B" "$D"
python3 "$P/entrenar_contexto.py" alta "$B" "$D"
for task in sangre agudo antiguo
do
    python3 "$P/evaluar_contexto.py" "$task" "$B" "$D"
done
python3 "$P/contorno.py" "$B" "$D"
python3 "$P/publicar.py" "$B" sangre agudo > "$B/ia-ajustes.js"
```

Para verificar la distribución exacta, usar los JSON versionados de resultados
con publicar.py y comparar con js/ia-ajustes.js. Para comprobar el worker
seguir la [prueba web](../web/README.md) con la serie pública AISD de 27 cortes.
En la creación de la referencia de 320 añadir `--guardar-hu "$B/alta.hu"`.
Generar las máscaras de contexto antes de cambiar al directorio del visor.

```bash
python3 "$P/auditoria.py" "$B"
python3 "$P/auditoria_agudo.py" "$B" "$D" "$B/alta.hu"
export IA_BHSD="$B" IA_ACUTE="$B/acute.bin"
cd "$TACV"
npm run build
IA_DIST=1 npm run test:ia-web
```

Los archivos por estudio, cachés, identificadores y DICOM permanecen fuera
del repositorio. El empaquetado admite solo las dos variantes seleccionadas.
