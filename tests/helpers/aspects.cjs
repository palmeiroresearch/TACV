'use strict';
const assert=require('node:assert/strict');
// Prueba de interacción sobre una serie pública real. Los clics de control no son lecturas.
module.exports=async function aspects({ev,until,shot,c,high}) {
    await until('!openAspects.disabled');
    await ev('openAspects.click();aspConsent.click();asp.querySelector("[data-side=L]").click()');
    await until('!aspWorkspace.hidden || aspIntroMsg.innerText.includes("No se")');
    assert.equal(await ev('aspWorkspace.hidden'),false);
    await ev('aspConfirm.click()');
    await shot('aspects');
    const measured=await ev(`(()=>{
        const rect=aspCanvas.getBoundingClientRect();
        const data=aspCanvas.getContext('2d').getImageData(0,0,512,512).data;
        const green=[];
        for(let i=0;i<data.length;i+=4) if(data[i+1]-data[i]>55) green.push(i/4);
        for(const i of green.filter((_,j)=>j%17===0)){
            aspCanvas.dispatchEvent(new MouseEvent('click',{clientX:rect.left+rect.width*(i%512+.5)/512,
                clientY:rect.top+rect.height*(Math.floor(i/512)+.5)/512}));
            if(aspMeasure.textContent.includes('Δ')) return true;
        }
        return false;
    })()`);
    assert.ok(measured,'Sonda sobre el atlas y espejo');
    assert.equal(await ev('aspSwitch.disabled'),false);
    assert.equal(await ev('aspScore.textContent.includes("Pendiente")'),true);
    const vote=async(i,v)=>ev('aspRegions.children['+i+'].click();aspVotes.children['+v+'].click()');
    await vote(0,1);
    await ev('aspNextSlice.click()');
    assert.equal(await ev('aspVotes.children[0].disabled'),true);
    await ev('aspHome.click();aspSwitch.click()');
    assert.equal(await ev('aspCount.innerText.startsWith("0/")'),true);
    await ev('aspSwitch.click()');
    for(let i=1;i<7;i++) await vote(i,0);
    await ev('aspRegions.children[7].click();aspConfirm.click()');
    await vote(7,1);await vote(8,0);await vote(9,2);
    assert.equal(await ev('aspScore.innerText.includes("Pendiente")'),true);
    await vote(9,3);
    assert.equal(await ev('aspScore.innerText.includes("Pendiente")'),true);
    await vote(9,0);
    assert.equal(await ev('aspScore.innerText.endsWith("8/10")'),true);
    await ev('aspSummary.click()');
    assert.equal(await ev('aspRows.rows.length'),10);
    assert.equal(await ev('aspRows.rows[0].cells[2].innerText'),'—');
    await ev('aspAI.click()');
    await until('aspAI.innerText!=="Cancelar"');
    console.log(await ev('aspMessage.innerText'));
    if(high) {
        assert.equal(await ev('aspAI.innerText'),'IA visible');
        assert.equal(await ev('aspRows.innerText.includes("señal")||aspRows.innerText.includes("Señal")'),true);
    } else assert.equal(await ev('aspMessage.innerText.includes("Instala")'),true);
    assert.equal(await ev('aspScore.innerText.endsWith("8/10")'),true);
    const csv=await ev(`(async()=>{
        let file;
        const create=URL.createObjectURL,click=HTMLAnchorElement.prototype.click;
        try {
            URL.createObjectURL=blob=>{file=blob;return 'blob:test'};
            HTMLAnchorElement.prototype.click=()=>{};
            aspSave.click();
            return (await file.text()).split('\\r\\n').map(line=>line.split(';'));
        } finally {URL.createObjectURL=create;HTMLAnchorElement.prototype.click=click;}
    })()`);
    assert.equal(csv.length,11);
    assert.equal(csv[1][2],'Izquierdo');
    assert.equal(csv[1].at(-1),'8');
    assert.equal(csv[1][6],'no');
    await ev('window.confirm=()=>true;aspRegions.children[1].click();aspSummary.click();aspConfirm.click()');
    assert.equal(await ev('aspScore.innerText.includes("Pendiente")'),true);
    await c.enviar('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await ev('asp.scrollTop=0');
    await shot('aspects-mobile');
    assert.equal(await ev('asp.scrollWidth<=asp.clientWidth+1'),true);
    await ev('window.dispatchEvent(new CustomEvent("tacv:researchModeChanged",{detail:{active:true}}))');
    assert.equal(await ev('asp.open'),false);
    assert.deepEqual(c.errores,[]);
    console.log('ASPECTS offline OK');
};
