// Fixed 2.5-D U-Net, channels last. The only imported data are float32 parameters.
// Compile with build-runtime.sh. No libc, dynamic code, network or file access.
#include <wasm_simd128.h>
#define N 128
#define PLANE (N*N)
#define FLOATS 122113
static float weights[FLOATS], input[PLANE*3], result[PLANE];
static float a[PLANE*24], b[PLANE*8], skip0[PLANE*8], skip1[64*64*16], skip2[32*32*32];
static const float *w;
static void conv(const float *src,float *dst,int n,int ci,int co) {
    // Bias, then 3x3 kernels in Y,X,CI,CO order, with batch norm folded.
    const float *bias=w; w+=co;
    for(int y=0;y<n;y++) for(int x=0;x<n;x++) {
        for(int oc=0;oc<co;oc+=8) {
            v128_t v0=wasm_v128_load(bias+oc),v1=wasm_v128_load(bias+oc+4);
            for(int j=0;j<3;j++){
                int yy=y+j-1;
                if(yy<0||yy>=n) continue;
                int left=(x==0), right=(x==n-1);
                const float *px=src+((yy*n+x+left-1)*ci);
                const float *kw=w+(j*3+left)*ci*co+oc;
                for(int k=0;k<(3-left-right)*ci;k++){
                    v128_t f=wasm_f32x4_splat(px[k]);
                    v0=wasm_f32x4_add(v0,wasm_f32x4_mul(f,wasm_v128_load(kw)));
                    v1=wasm_f32x4_add(v1,wasm_f32x4_mul(f,wasm_v128_load(kw+4)));
                    kw+=co;
                }
            }
            float *out=dst+(y*n+x)*co+oc;
            wasm_v128_store(out,wasm_f32x4_max(v0,wasm_f32x4_splat(0)));
            wasm_v128_store(out+4,wasm_f32x4_max(v1,wasm_f32x4_splat(0)));
        }
    }
    w+=9*ci*co;
}
static void down(const float *s,int n,int c) {
    for(int y=0;y<n;y+=2) for(int x=0;x<n;x+=2) for(int k=0;k<c;k++){
        const float *p=s+(y*n+x)*c+k;
        float r=p[0];
        if(r<p[c])r=p[c];
        if(r<p[n*c])r=p[n*c];
        if(r<p[(n+1)*c])r=p[(n+1)*c];
        a[(y/2*(n/2)+x/2)*c+k]=r;
    }
}
static void up(const float *s,int n,int c) {
    // a contains n/2 * n/2 * 2c. Expand backwards in place.
    for(int y=n-1;y>=0;y--) for(int x=n-1;x>=0;x--) {
        float *dst=a+(y*n+x)*3*c;
        const float *src=a+(y/2*(n/2)+x/2)*2*c;
        for(int k=2*c-1;k>=0;k--)dst[k]=src[k];
        for(int k=0;k<c;k++)dst[2*c+k]=s[(y*n+x)*c+k];
    }
    conv(a,b,n,c*3,c); conv(b,a,n,c,c);
}
__attribute__((export_name("weights"))) float *params(void){return weights;}
__attribute__((export_name("input"))) float *pixels(void){return input;}
__attribute__((export_name("infer"))) float *infer(void) {
    w=weights;
    conv(input,b,128,3,8);conv(b,skip0,128,8,8);down(skip0,128,8);
    conv(a,b,64,8,16);conv(b,skip1,64,16,16);down(skip1,64,16);
    conv(a,b,32,16,32);conv(b,skip2,32,32,32);down(skip2,32,32);
    conv(a,b,16,32,64);conv(b,a,16,64,64);
    up(skip2,32,32);up(skip1,64,16);up(skip0,128,8);
    if(w+9!=weights+FLOATS)return 0;
    for(int i=0;i<PLANE;i++){
        float logit=w[0];
        for(int c=0;c<8;c++)logit+=a[i*8+c]*w[c+1];
        result[i]=logit;
    }
    return result;
}
