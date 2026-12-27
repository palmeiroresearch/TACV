"""Control de regresión de las tablas agregadas. No se requieren estudios ni pesos."""
import hashlib
import json
from pathlib import Path
import sys

HERE=Path(__file__).resolve().parent
BASE=HERE.parent/'especialistas'


def read(path):
    return json.loads(path.read_text())


def verify(root):
    blood=read(BASE/'anatomia-resultados.json')['test']
    stroke=read(BASE/'infarto-resultados.json')['test']
    context=read(root/'contexto-test.json')
    assert context['sangre']['anterior']==blood['sangre']
    assert context['desviacion']['anterior']==blood['desviacion']
    assert sum(context['desviacion']['candidato'].values())==39
    assert read(root/'contexto.json')['threshold']==context['threshold']
    shift=read(root/'shift-test.json')
    continuity=read(root/'continuidad-anatomia-test.json')
    remote=read(root/'remoto-test.json')
    # La comparación solo es válida si se reproduce el mismo basal completo.
    assert shift['anterior']==blood['desviacion']
    assert continuity['anterior']==blood['sangre']
    assert remote['remoto']['anterior']==stroke['remoto']
    assert remote['union_opcional']['anterior']==stroke['infarto_visible']
    assert sum(shift['candidato'].values())==39
    assert read(root/'continuidad-infarto.json')['candidato'] is None
    for study in (context['sangre'],continuity,remote['remoto'],remote['union_opcional']):
        new,old=study['candidato'],study['anterior']
        for key in ('series','positivas','cortes','cortes_positivos'):
            assert new[key]==old[key],key
        for metric in ('dice_global','dice_medio_positivos'):
            lo,hi=study['ic95']['delta_'+metric]
            assert -1<=lo<=hi<=1
    pairs=continuity['cortes']
    a,b=continuity['anterior'],continuity['candidato']
    assert b['cortes_localizados']-a['cortes_localizados']==pairs['positivos_recuperados']-pairs['positivos_perdidos']
    assert b['cortes_negativos_alertados']-a['cortes_negativos_alertados']==pairs['negativos_nuevos']-pairs['negativos_corregidos']
    val=read(root/'remoto-val.json')['remoto']
    for key in ['negativas_alertadas','cortes_negativos_alertados']:
        assert val['candidato'][key]<=val['anterior'][key]
    for file in ('shift.json','remoto.json'):
        print(file,hashlib.sha256((root/file).read_bytes()).hexdigest())
    print('Verificados los basales de 1.12.0, los denominadores y los conteos emparejados.')


if __name__=='__main__':
    verify(Path(sys.argv[1]) if len(sys.argv)>1 else HERE/'resultados')
