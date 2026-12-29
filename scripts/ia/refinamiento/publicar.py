"""Empaquetar solo modelos aprobados en validación y prueba. No incluye imágenes."""
from pathlib import Path
import json
import sys

LAYERS={'sangre':(192,64),'agudo':(320,128)}


def bundle(root,tasks):
    models=[]
    for task in tasks:
        side,bit=LAYERS[task]
        reports=[json.loads((root/(task+'-'+group+'.json')).read_text()) for group in ('val','test')]
        if not all(r['cumple'] for r in reports):
            raise ValueError('Candidato no admisible: '+task)
        weights=json.loads((root/(task+'.json')).read_text())
        for key in ('threshold','gate','minimum'):
            assert reports[0][key]==reports[1][key]
            weights[key]=reports[0][key]
        models.append(dict(task=task,side=side,bit=bit,**weights))
    return "'use strict';\n// Generado con scripts/ia/refinamiento/publicar.py. Uso exclusivo de investigación.\nglobalThis.IARefiners="+json.dumps(models,separators=(',',':'))+';\n'


if __name__=='__main__':
    print(bundle(Path(sys.argv[1]),sys.argv[2:]),end='')
