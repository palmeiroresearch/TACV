"""Comprobar los árboles en Node sin serializar imágenes en el repositorio."""
from pathlib import Path
import json,sys,subprocess
import numpy as np
root=Path(sys.argv[1])
spec=json.loads((root/'regional.json').read_text())
js="'use strict';\n// Proyecciones de atlas AISD. Sin puntuaciones clínicas de referencia.\nglobalThis.AspectsModel="+json.dumps(spec,separators=(',',':'),allow_nan=False)+';\n'
check=js+"""
const xs=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
console.log(JSON.stringify(xs.map(x=>{
    let total=AspectsModel.bias;
    for(const tree of AspectsModel.trees) {
        let rule=tree[0];
        while(rule.length>1)rule=tree[x[rule[0]]<=rule[1]?rule[2]:rule[3]];
        total+=rule[0];
    }
    return 1/(1+Math.exp(-total));
})));
"""
for split in ['validacion','prueba']:
    with np.load(root/(split+'.npz')) as f:
        p=json.loads(subprocess.check_output(['node','-e',check],input=json.dumps(f['x'].tolist()).encode()))
        np.testing.assert_allclose(p,f['prob'],rtol=0,atol=1e-12)
Path(sys.argv[2]).write_text(js)
