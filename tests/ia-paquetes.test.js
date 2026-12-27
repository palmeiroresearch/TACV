'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {createHash}=require('node:crypto');
const root=path.join(__dirname,'..');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');
const specs=vm.runInNewContext(read('js/ia-runtime.js')+'\n'+read('js/ia-modelos.js')+
    '\n({motor:IARuntime,...IAModels})');
for(const [name,s] of Object.entries(specs)) {
    test('Integridad del paquete opcional '+name,()=>{
        const complete=createHash('sha256');
        const hashes=s.blocks??[s.sha];
        assert.equal(hashes.length,Math.ceil(s.size/s.part));
        hashes.forEach((expected,i)=>{
            const part=fs.readFileSync(path.join(root,'models/web',s.base+'.'+i+'.part'));
            assert.equal(part.length,Math.min(s.part,s.size-i*s.part));
            assert.equal(createHash('sha256').update(part).digest('hex'),expected);
            complete.update(part);
        });
        assert.equal(complete.digest('hex'),s.sha);
    });
}
