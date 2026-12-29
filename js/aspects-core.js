'use strict';
// Coordenadas canónicas LPS. x crece hacia la izquierda del paciente.
globalThis.AspectsCore=(()=>{
    const N=320, area=N*N, W=115;
    const decode=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
    const templates=AspectsAtlas.map(({hu,regions})=>{
        const image=decode(hu), ids=decode(regions), sample=[];
        for(let y=8;y<108;y+=2) for(let x=14;x<102;x+=2) {
            const v=image[y*W+x];
            if(v>5) sample.push([x-57,y-57,v]);
        }
        return {ids,sample};
    });
    function plane(hu,z) {
        return hu.subarray(z*area,(z+1)*area);
    }
    // Mayor componente de tejido intracraneal, con comprobaciones de tamaño.
    function geometry(im) {
        const seen=new Uint8Array(area), queue=new Int32Array(area);
        let best=0, points;
        for(let i=0;i<area;i++) seen[i]=+(im[i]<-5 || im[i]>75);
        for(let i=0;i<N;i++) seen[i]=seen[area-i-1]=seen[i*N]=seen[(i+1)*N-1]=1;
        const add=k=>{ if(!seen[k]) {seen[k]=1;queue[n++]=k;} };
        let n;
        for(let j=N*50;j<area-N*50;j+=13) {
            if(seen[j]) continue;
            n=0;add(j);
            for(let t=0;t<n;t++) {
                const k=queue[t];add(k-1);add(k+1);add(k-N);add(k+N);
            }
            if(n>best) {best=n;points=queue.slice(0,n);}
        }
        if(best<10000) return null;
        let x=0,y=0,xx=0,yy=0,xy=0;
        for(const i of points) {
            const u=i%N,v=(i/N)|0;x+=u;y+=v;xx+=u*u;yy+=v*v;xy+=u*v;
        }
        x/=best;y/=best;xx=xx/best-x*x;yy=yy/best-y*y;xy=xy/best-x*y;
        const d=Math.hypot(yy-xx,2*xy);
        const rx=2*Math.sqrt((xx+yy-d)/2), ry=2*Math.sqrt((xx+yy+d)/2);
        const angle=Math.atan2(-2*xy,yy-xx)/2;
        if(Math.abs(angle)>.5 || rx<49 || ry>155 || ry/rx>1.75 || Math.abs(x-160)>55) return null;
        return {x,y,angle,rx,ry,size:best};
    }
    function fit(im,g,level) {
        const sx=g.rx/33,sy=g.ry/(level?35:37);
        const c=Math.cos(g.angle),s=Math.sin(g.angle);
        let best=null;
        for(const du of [-2,0,2]) for(const dv of [-4,-2,0,2,4]) {
            const x=g.x+du*sx, y=g.y+dv*sy;
            let loss=0,total=0;
            for(const [a,b,h] of templates[level].sample) {
                const u=Math.round(x+a*sx*c-b*sy*s), v=Math.round(y+a*sx*s+b*sy*c);
                const p=u>=0&&u<N&&v>=0&&v<N?im[v*N+u]:90;
                const weight=h<26&&Math.abs(a)<18&&Math.abs(b)<19?5:1;
                loss+=weight*Math.min(35,Math.abs(p-h));
                total+=weight;
            }
            const error=loss/total;
            if(!best || error<best.error) best={x,y,sx,sy,angle:g.angle,error};
        }
        return best;
    }
    function suggest(hu,step=5) {
        const frames=Array.from({length:hu.length/area},(_,z)=>geometry(plane(hu,z)));
        const max=Math.max(...frames.map(g=>g?.size||0));
        const levels=[[],[]];
        frames.forEach((g,z)=>{
            if(!g || g.size<.68*max) return;
            levels.forEach((list,k)=>list.push({...fit(plane(hu,z),g,k),z}));
        });
        let choice=null,cost=Infinity;
        for(const a of levels[0]) for(const b of levels[1]) {
            const gap=step*(b.z-a.z);
            if(gap<10 || gap>40) continue;
            const score=a.error+b.error+.05*Math.abs(gap-22)+
                4*(1-frames[a.z].size/max)+2*(1-frames[b.z].size/max);
            if(score<cost) {cost=score;choice=[a,b];}
        }
        return choice;
    }
    function locate(hu,z,level) {
        const im=plane(hu,z),g=geometry(im);
        return g?{...fit(im,g,level),z}:null;
    }
    function regions(t,level) {
        const sets=Array.from({length:20},()=>[]);
        const c=Math.cos(t.angle),s=Math.sin(t.angle);
        const map=templates[level].ids;
        for(let i=0;i<area;i++) {
            const dx=i%N-t.x,dy=Math.floor(i/N)-t.y;
            const a=(dx*c+dy*s)/t.sx,b=(dy*c-dx*s)/t.sy;
            const x=Math.round(a+57),y=Math.round(b+57);
            if(x<0||y<0||x>=W||y>=W) continue;
            const id=map[y*W+x];
            if(id) sets[id-1+(a>0?10:0)].push(i);
        }
        return sets;
    }
    function describe(hu,p,idx) {
        let n=0,sum=0,sq=0,low=0,mid=0,a=0,b=0,d=0,peak=0,u=0,v=0,w=0;
        for(const i of idx) {
            const h=hu[i],y=p[area+i];
            if(h>=0 && h<=60) {n++;sum+=h;sq+=h*h;low+=h<=25;mid+=h<=32;}
            a+=p[i]; b+=y; d+=p[2*area+i];
            peak=Math.max(peak,y);u+=y>.2;v+=y>.45;w+=y>.75;
        }
        const k=idx.length;
        if(!n || n<.55*k) return null;
        return [sum/n,Math.sqrt(Math.max(0,sq/n-(sum/n)**2)),low/n,mid/n,n/k,
            a/k,b/k,d/k,peak,u/k,v/k,w/k];
    }
    function predict(hu,p,sets,index) {
        const a=describe(hu,p,sets[index]),b=describe(hu,p,sets[(index+10)%20]);
        if(!a||!b) return null;
        const x=[...a,...b,...a.map((v,i)=>v-b[i]),index%10];
        let logit=AspectsModel.bias;
        for(const tree of AspectsModel.trees) {
            let node=tree[0];
            while(node.length!==1) node=tree[x[node[0]]<=node[1]?node[2]:node[3]];
            logit+=node[0];
        }
        return 1/(1+Math.exp(-logit))>AspectsModel.cut;
    }
    function score(votes) {
        const decided=votes.filter(v=>v==='1'||v==='0').length;
        return {decided,value:votes.length===10&&decided===10?10-votes.filter(v=>v==='1').length:null};
    }
    return {N,area,plane,locate,suggest,regions,predict,score};
})();
