export const atmosphere=`
uniform vec3 ambient,solar,sun;
uniform float phase;
uniform sampler2D env;
vec3 skyLight(vec3 d){
  float ct=dot(d,sun);
  vec2 uv=vec2((atan(d.z,d.x)-atan(sun.z,sun.x))*.15915494+.596,asin(clamp(d.y,-1.,1.))*.4+.5);
  vec3 cloud=texture2D(env,uv).rgb;
  vec3 tint=mix(ambient,solar*.49,pow(1.-abs(d.y),4.));
  vec3 sky=cloud*tint*2.65+ambient*vec3(.022,.085,.165);
  sky+=solar*(pow(max(0.,ct),40.)*.21+pow(max(0.,ct),600.)*2.+smoothstep(.99989,.99996,ct)*20.);
  return sky;
}`
export const screen=`
varying vec2 v;
void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}`
export const blur=`
varying vec2 v;
uniform sampler2D source;
uniform vec2 axis;
void main(){
 vec3 glow=vec3(0.);
 for(int i=-5;i<=5;i++){
  float t=float(i);
  vec3 c=texture2D(source,v+t*axis).rgb;
  if(axis.x>0.)c=max(c-.82,vec3(0.));
  glow+=min(c,vec3(8.))*exp(-t*t*.1);
 }
 gl_FragColor=vec4(glow*.18,1.);
}`
// Evaluate visibility independently of color. Regular sampling and a depth-aware
// reconstruction avoid stochastic noise in shafts and around contact edges.
export const lighting=`
#include <packing>
uniform sampler2D shadowTex;
uniform mat4 shadowMatrix;
// Three's PCF shadow map stores packed depth and its matrix already maps to [0,1].
float visible(vec3 q){
 if(any(lessThan(q,vec3(0.)))||any(greaterThan(q,vec3(1.))))return 1.;
 return step(q.z,unpackRGBAToDepth(texture2D(shadowTex,q.xy)));
}
varying vec2 v;
uniform vec3 eye;
uniform mat4 invVP;
uniform sampler2D zMap;
uniform vec2 pixel;
uniform float quality,isPlan;
vec3 positionAt(vec2 uv){
 vec4 p=invVP*vec4(uv*2.-1.,texture2D(zMap,uv).x*2.-1.,1.);
 return p.xyz/p.w;
}
float contact(vec2 center,vec3 p,float dist){
 // Use the shorter of the two tangents to avoid normals across depth edges.
 vec2 x=vec2(pixel.x,0.),y=vec2(0.,pixel.y);
 vec3 a=positionAt(center+x)-p,b=p-positionAt(center-x);
 vec3 c=positionAt(center+y)-p,d=p-positionAt(center-y);
 vec3 normal=normalize(cross(dot(a,a)<dot(b,b)?a:b,dot(c,c)<dot(d,d)?c:d));
 vec2 radius=pixel*clamp(.086/(pixel.y*dist),3.,39.);
 vec2 direction=vec2(1.,0.);
 float occ=0.;
 for(int i=1;i<=24;i++){
   direction=mat2(-.73737,.67549,-.67549,-.73737)*direction;
   vec2 offset=round(direction*radius*(float(i)/24.)/pixel)*pixel;
   vec3 delta=positionAt(center+offset)-p;
   float len=length(delta);
   occ+=max(0.,dot(delta,normal)/max(.002,len)-.135)*(1.-smoothstep(.03,.19,len));
 }
 return max(.43,1.-occ*.0445);
}
void main(){
 vec2 center=(floor(v/pixel)+.5)*pixel;
 vec3 p=positionAt(center),ray=p-eye;
 float dist=min(50.,length(ray));
 float ao=1.;
 if(dist<14. && quality>.5)ao=contact(center,p,dist);
 float shafts=0.;
 if(isPlan<.5){
   vec3 origin=(shadowMatrix*vec4(eye,1.)).xyz;
   int taps=quality>.5?32:12;
   vec3 stride=(shadowMatrix*vec4(normalize(ray)*min(dist,20.),0.)).xyz/float(taps);
   for(int i=0;i<taps;i++)shafts+=visible(origin+stride*(float(i)+.5));
   shafts/=float(taps);
 }
 // Pack distance to sub-millimetre precision in two normalized bytes.
 float depth=dist*5.;
 gl_FragColor=vec4(ao,shafts,floor(depth)/255.,fract(depth));
}`
// A single pixel measures the linear HDR frame before grading. Pecos used
// coordinates to distinguish its shaded stoop (1.04) from open daylight (.59).
// Meter the subject instead, excluding the sky and downweighting the edges.
export const meter=`
uniform sampler2D frame,zMap,previous;
uniform float exposure,skyDepth,adapt;
uniform bool daylightExterior;
void main(){
 float target=exposure;
 if(daylightExterior){
   float weighted=0., weights=0.;
   for(int j=0;j<18;j++)for(int i=0;i<32;i++){
     vec2 uv=(vec2(i,j)+.5)/vec2(32.,18.);
     if(texture2D(zMap,uv).x>=skyDepth) continue;
     float weight=exp2(-8.*dot(uv-.5,uv-.5));
     float y=dot(texture2D(frame,uv).rgb,vec3(.2126,.7152,.0722));
     weighted+=weight*log2(1.+max(0.,y));
     weights+=weight;
   }
   // Aim for a midtone near .22 before film, opening up to Pecos's
   // shaded-entry exposure. No compression of the GI or individual highlights.
   if(weights>0.) target=min(1.04,exposure*.37/(exp2(weighted/weights)-1.+.0001));
 }
 float last=texture2D(previous,vec2(.5)).r;
 gl_FragColor=vec4(mix(last,target*.5,adapt),0.,0.,1.);
}`

export const finish=`
varying vec2 v;
uniform vec3 eye,solar,ambient,sun;
uniform mat4 invVP;
uniform sampler2D frame,bloom,zMap,visibility;
uniform float exposure,isPlan;
#ifdef PECOS_LIGHTING
uniform sampler2D metered;
#endif
uniform vec2 pixel;
uniform float phase;
// Edge-directed low-pass on high contrast silhouettes only.
float luma(vec3 c){return sqrt(dot(c,vec3(.299,.587,.114)));}
vec3 resolve(vec2 uv){
 vec3 c=texture2D(frame,uv).rgb;
 vec2 h=pixel*.63;
 float nw=luma(texture2D(frame,uv-h).rgb);
 float ne=luma(texture2D(frame,uv+vec2(h.x,-h.y)).rgb);
 float sw=luma(texture2D(frame,uv+vec2(-h.x,h.y)).rgb);
 float se=luma(texture2D(frame,uv+h).rgb);
 float hi=max(max(nw,ne),max(sw,se)),lo=min(min(nw,ne),min(sw,se));
 if(hi-lo<max(.05,hi*.19))return c;
 vec2 d=vec2(sw+se-nw-ne,nw+sw-ne-se);
 d=clamp(d/(min(abs(d.x),abs(d.y))+.11*hi),-3.,3.)*pixel;
 vec3 a=(texture2D(frame,uv-.17*d).rgb+texture2D(frame,uv+.17*d).rgb)*.5;
 vec3 b=a*.5+.25*(texture2D(frame,uv-.5*d).rgb+texture2D(frame,uv+.5*d).rgb);
 return mix(c,(luma(b)<lo||luma(b)>hi)?a:b,.86);
}
// Keep contact and scattering samples on the same surface as the pixel.
vec2 lightAt(float dist){
 ivec2 size=textureSize(visibility,0);
 vec2 pos=v*vec2(size)-.5;
 ivec2 center=ivec2(floor(pos+.5));
 vec3 sum=vec3(0.);
 float range=.008+.018*dist;
 for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
   ivec2 t=center+ivec2(x,y);
   vec4 sampleData=texelFetch(visibility,clamp(t,ivec2(0),size-1),0);
   float z=dot(sampleData.ba,vec2(51.,.2));
   float delta=(z-dist)/range;
   vec2 d=vec2(t)-pos;
   float w=exp2(-dot(d,d)-delta*delta);
   sum+=vec3(sampleData.rg,1.)*w;
 }
 return sum.z>.001?sum.xy/sum.z:vec2(1.,0.);
}
vec3 film(vec3 c){
 c=max(vec3(0.),c-.004);
 return clamp((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),0.,1.);
}
void main(){
 float z=texture2D(zMap,v).x;
 if(isPlan>.5&&z>=1.){
   gl_FragColor=vec4(mix(vec3(.23,.25,.26),vec3(.093,.104,.11),smoothstep(.0,.75,length(v-.5))),1.);
   return;
 }
 vec3 col=resolve(v);
 vec4 world=invVP*vec4(v*2.-1.,z*2.-1.,1.);
 vec3 ray=world.xyz/world.w-eye;
 vec3 dir=normalize(ray);
 float L=min(50.,length(ray));
 vec2 light=lightAt(L);
 col*=light.x;
 float scatter=pow(max(0.,dot(dir,sun)),6.);
 col+=solar*(.00054+.0036*scatter)*(phase==1.?2.2:1.)*light.y*min(L,20.);
 col=mix(col,ambient*vec3(.65,.76,.94),smoothstep(7.,72.,L)*.13);
 col+=texture2D(bloom,v).rgb*.14;
 vec2 radius=v-.5;
 #ifdef PECOS_LIGHTING
 float gain=texture2D(metered,vec2(.5)).r*2.;
 #else
 float gain=exposure;
 // Tint shadows before tone mapping, leaving bright surfaces and plans alone.
 if(isPlan<.5){
   vec3 tint=phase==0.?vec3(.98,1.,1.03):phase==1.?vec3(1.06,.99,.91):vec3(.92,1.,1.14);
   col*=mix(tint,vec3(1.),smoothstep(.0,.55,luma(col)));
 }
 #endif
 col=film(col*gain*(1.-.62*dot(radius,radius)));
 col=mix(vec3(dot(col,vec3(.2126,.7152,.0722))),col,.94);
 col+=vec3(.002,.003,.005)*(1.-col);
 col=pow(max(col,vec3(0.)),vec3(.454545));
 gl_FragColor=vec4(col,1.);
}`
