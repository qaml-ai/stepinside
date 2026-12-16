// Before geometry, find the listing/broker floor plan and trace pixels into metres.
// Write out/plan.json first. Example fragment (rect = [minX,minZ,width,depth]):
// {"floors":[{"name":"Ground","y":0,"stairs":[1,0,1,3],
//   "rooms":[{"name":"Living","rect":[-4,-3,4,6],"source":"floorplan","adjacent":["Hall"]},
//            {"name":"Hall","rect":[0,-3,2,6],"source":"photo","adjacent":["Living"]}],
//   "doors":[{"between":["Living","Hall"],"at":[0,1],"width":0.9}]}],
//  "photos":{"photo-01":"Front","photo-02":"Living"}}
// Source each room from floorplan, sqft or photo. Use null for no stairs.
// Include half baths and circulation. Reconcile beds, baths, sqft and stories.
// Share rectangles and stair positions with delegates. Update the plan before moving shared geometry.
// Copy to out/scene.js. Replace the example block. Match levels by name and y.
// Use listing.json photo order and exact place names. Inspect shots/plan-*.png
// after python3 shots.py plan and fix discrepancies against the red rectangles.
// Metres, +Z faces the street. MeshStandardMaterial names select the viewer's
// metre-scale scans. The same colors supply diffuse bounce to the offline baker.
export function buildScene(T, helpers) {
  const root = new T.Group(), places = [], levels = []
  const PI = Math.PI
  const finish = (name, color, roughness = .72) =>
    new T.MeshStandardMaterial({ name, color, roughness })
  const brick = finish('brick', 0xac6751), oak = finish('oak', 0xba8251, .38)
  const shingle = finish('shingle', 0x524e4c), grass = finish('grass', 0x637546)
  const tile = finish('tile', 0xe3d9cb, .42), rug = finish('rug', 0xd6cabe)
  const ivory = finish('paint', 0xfffcf7), plaster = finish('paint', 0xede8df)
  const sage = finish('paint', 0x64817a), walnut = finish('stain', 0x805737)
  const fabric = finish('fabric', 0xd8cfc2, .9)
  const shadow = finish('reveal', 0x443830), stone = finish('cast stone', 0xcdbfa9)
  const { glass, brass, darkMetal, marble, warmGlow } = helpers.materials
  marble.name = 'marble'
  const cube = new T.BoxGeometry()
  // Local coordinates inside a group. Use a group per level, roof, room or bay.
  function group(parent, x=0, y=0, z=0, yaw=0) {
    const g = new T.Group()
    g.position.set(x,y,z)
    g.rotation.y = yaw
    parent.add(g)
    return g
  }
  function box(g,m,x,y,z,w,h,d) {
    const o = new T.Mesh(cube,m)
    o.position.set(x,y,z)
    o.scale.set(w,h,d)
    g.add(o)
    return o
  }
  function slab(g,m,x,z,w,d,top=0,t=.16) {
    return box(g,m,x,top-t/2,z,w,t,d)
  }
  function prop(g,id,x,y,z,rotY=0,scale=1) {
    const o = helpers.placeProp(id,{x,y,z,rotY,scale})
    g.add(o)
    return o
  }
  // Local +Z outside, -Z inside. Openings sorted left to right, [center,width,sill,height,panes].
  // Sill zero leaves a walk-through portal. Add a swung leaf separately for entry doors.
  function wall(g,x,z,yaw,w,h,holes=[],outer=plaster,inner=plaster) {
    const bay = group(g,x,0,z,yaw)
    const openings = holes.map(([x,w,y,h]) => ({x,w,y,h}))
    for (const [material,offset] of [[outer,.05],[inner,-.05]]) {
      const skin = helpers.wallWithOpening({width:w,height:h,thickness:.1,openings,material})
      skin.position.z = offset
      bay.add(skin)
    }
    let start = -w/2
    function skirt(end) {
      if (end > start) box(bay,ivory,(end+start)/2,.063,-.113,end-start,.126,.026)
    }
    for (const [u,a,b,c,n=2] of holes) {
      if (!b) { skirt(u-a/2); start=u+a/2 }
      for (const side of [-1,1]) {
        box(bay,ivory,u+side*(a/2+.022),b+c/2,0,.07,c,.26)
      }
      box(bay,ivory,u,b+c+.025,0,a+.16,.076,.27)
      if (!b) continue
      box(bay,stone,u,b-.024,0,a+.22,.072,.34)
      box(bay,glass,u,b+c/2,0,a,c,.014)
      for (let i=1;i<n;i++) box(bay,ivory,u-a/2+a*i/n,b+c/2,0,.045,c,.09)
      box(bay,ivory,u,b+.61*c,0,a,.044,.082)
    }
    skirt(w/2)
    box(bay,ivory,0,h-.052,-.125,w,.104,.05)
    box(bay,ivory,0,h-.119,-.112,w,.03,.024)
    return bay
  }
  function door(bay,u,w,h,angle,m=sage) {
    const leaf = group(bay,u-w/2,0,0,angle)
    box(leaf,m,w/2,h/2,0,w,h,.055)
    for (const side of [-1,1]) {
      for (const v of [.23,.71]) for (const x of [.27,.73]) {
        box(leaf,shadow,x*w,v*h,side*.03,w*.36,h*.37,.01)
        box(leaf,m,x*w,v*h,side*.039,w*.32,h*.35,.012)
      }
      box(leaf,brass,w-.1,1,side*.055,.052,.22,.028)
      box(leaf,brass,w-.155,1,side*.089,.16,.032,.04)
    }
  }
  // +Z fronts. Recessed plinth, paneled doors, hardware, stone lip and backsplash.
  function cabinets(g,x,z,yaw,width,count,m=walnut) {
    const run = group(g,x,0,z,yaw), a = width/count
    box(run,shadow,0,.44,0,width,.88,.51)
    for (let i=0;i<count;i++) {
      const u = (i+.5)*a-width/2
      box(run,m,u,.48,.012,a-.008,.76,.56)
      box(run,m,u,.48,.302,a-.108,.65,.022)
      box(run,brass,u,.762,.336,.16,.018,.046)
    }
    box(run,marble,0,.9,.01,width+.04,.054,.65)
    box(run,tile,0,.974,-.29,width,.094,.03)
  }
  function rail(g,x,z,yaw,length,rise=0) {
    const r = group(g,x,0,z,yaw), n = Math.ceil(length/.135)
    for (let i=0;i<=n;i++) {
      const t = i===0 || i===n ? .052 : .018
      box(r,darkMetal,i*length/n,.47+i*rise/n,0,t,.94,t)
    }
    box(r,walnut,length/2,.94+rise/2,0,Math.hypot(length,rise),.065,.07).rotation.z = Math.atan2(rise,length)
  }
  function art(g,x,y,z,yaw,w,h,tint=0x557891) {
    const frame = group(g,x,y,z,yaw)
    box(frame,brass,0,0,.025,w,h,.05)
    box(frame,ivory,0,0,.054,w-.04,h-.04,.01)
    box(frame,finish('art', tint),0,0,.063,w*.85,h*.8,.008)
    return frame
  }
  function mesh(g,geometry,m,x=0,y=0,z=0) {
    const o = new T.Mesh(geometry,m)
    o.position.set(x,y,z)
    g.add(o)
    return o
  }
  function extrude(shape,depth) {
    return new T.ExtrudeGeometry(shape,{depth,bevelEnabled:false,curveSegments:16})
  }
  // Centreline radius. Angles run from +X toward +Z. Top tread meets y1.
  function curvedStair(g,{cx=0,cz=0,r=2.2,a0=0,a1=PI/2,width=1.35,y0=0,y1=3.5,
    steps=18,tread=oak,riser=ivory,railMat=walnut,baluster=darkMetal}={}) {
    const stair = group(g,cx,y0,cz), rise = (y1-y0)/steps, cap = Math.min(.04,rise*.4)
    const angle = i => a0+(a1-a0)*i/steps
    const inner = r-width/2, outer = r+width/2
    for (let i=0;i<steps;i++) {
      const wedge = new T.Shape()
      for (const radius of [outer,inner]) for (let j=0;j<=4;j++) {
        const a = angle(i+(radius===outer ? j : 4-j)/4)
        if (j===0 && radius===outer) wedge.moveTo(radius*Math.cos(a),-radius*Math.sin(a))
        else wedge.lineTo(radius*Math.cos(a),-radius*Math.sin(a))
      }
      wedge.closePath()
      const top = (i+1)*rise-cap
      mesh(stair,extrude(wedge,top),riser).rotation.x = -PI/2
      mesh(stair,extrude(wedge,cap),tread,0,top).rotation.x = -PI/2
    }
    for (const radius of [inner+.055,outer-.055]) {
      const path = []
      for (let j=0;j<=steps*2;j++) {
        const i = j/2, a = angle(i), x = radius*Math.cos(a), z = radius*Math.sin(a)
        const base = Math.min(steps,Math.floor(i)+1)*rise, top = i*rise+1
        const t = j===0 || j===steps*2 ? .048 : .018
        box(stair,baluster,x,(base+top)/2,z,t,top-base,t).rotation.y = -a
        path.push(new T.Vector3(x,top,z))
      }
      mesh(stair,new T.TubeGeometry(new T.CatmullRomCurve3(path),steps*4,.037,10),railMat)
    }
    return stair
  }
  // Local XY opening, y at the spring line.
  function arch(g,x,y,w,rise,depth=.24,m=stone) {
    const s = new T.Shape()
    s.moveTo(-w/2,0)
    s.absellipse(0,0,w/2,rise,PI,0,true)
    s.lineTo(w/2,rise+.04)
    s.lineTo(-w/2,rise+.04)
    s.closePath()
    return mesh(g,extrude(s,depth),m,x,y,-depth/2)
  }
  const foliage = finish('foliage',0x487039)
  function plant(g,x,y,z,scale=1) {
    const pot = group(g,x,y,z)
    pot.scale.setScalar(scale)
    mesh(pot,new T.CylinderGeometry(.23,.16,.38,20),stone,0,.19)
    mesh(pot,new T.CylinderGeometry(.21,.21,.012,20),shadow,0,.38)
    mesh(pot,new T.CylinderGeometry(.012,.035,1.28,10),walnut,0,1.02)
    const leaf = new T.SphereGeometry(1,10,6)
    for (let i=0;i<32;i++) {
      const branch = group(pot,0,.69+i*.03,0,i*2.4)
      const length = .13+.24*Math.sin(PI*i/32)
      box(branch,walnut,length/2,.055,0,Math.hypot(length,.11),.012,.012).rotation.z = Math.atan2(.11,length)
      const o = mesh(branch,leaf,foliage,length,.11)
      o.scale.set(.16,.025,.075)
      o.rotation.z = Math.sin(i)*.48
    }
    return pot
  }
  function fan(g,x,y,z) {
    const hub = group(g,x,y,z)
    mesh(hub,new T.CylinderGeometry(.025,.025,.24,12),darkMetal,0,-.12)
    mesh(hub,new T.CylinderGeometry(.14,.12,.13,24),darkMetal,0,-.28)
    for (let i=0;i<3;i++)
      box(group(hub,0,-.28,0,i*2*PI/3),walnut,.42,0,0,.66,.022,.14).rotation.x = .18
    mesh(hub,new T.SphereGeometry(.11,20,10),warmGlow,0,-.35).scale.y = .55
    return hub
  }
  function spots(g,y,pts) {
    const rim = new T.CylinderGeometry(.075,.075,.012,20)
    const lamp = new T.CylinderGeometry(.056,.056,.008,20)
    for (const [x,z] of pts) {
      mesh(g,rim,ivory,x,y-.006,z)
      mesh(g,lamp,warmGlow,x,y-.015,z)
    }
  }

  // Packed RGB palette and one byte per pixel, rows starting at v=0.
  function photoTex(w,h,palB64,idxB64,{color=0xffffff,roughness=.72,tileMeters,normalKey}={}) {
    const pal = atob(palB64), idx = atob(idxB64)
    if (pal.length % 3 || idx.length !== w*h) throw Error('Invalid photo texture size')
    const data = new Uint8Array(idx.length*4)
    for (let i=0;i<idx.length;i++) {
      const p = idx.charCodeAt(i)*3
      if (p >= pal.length) throw Error('Invalid palette index')
      for (let c=0;c<3;c++) data[i*4+c] = pal.charCodeAt(p+c)
      data[i*4+3] = 255
    }
    const map = new T.DataTexture(data,w,h,T.RGBAFormat)
    map.colorSpace = T.SRGBColorSpace
    map.wrapS = map.wrapT = T.RepeatWrapping
    map.minFilter = map.magFilter = T.LinearFilter
    map.needsUpdate = true
    const m = new T.MeshStandardMaterial({map,color,roughness})
    if (tileMeters !== undefined) m.userData.tileMeters = tileMeters
    if (normalKey !== undefined) m.userData.normalKey = normalKey
    return m
  }
  // Match wall yaw and centreline. The rod sits at h above the floor.
  function drapes(g,x,z,yaw,w,h,m=fabric) {
    const bay = group(g,x,0,z,yaw), a = Math.min(.48,w*.24)
    box(bay,darkMetal,0,h,-.24,w+a+.16,.032,.032)
    const fold = new T.Shape()
    fold.moveTo(-a/2,.043)
    for (let i=1;i<=32;i++) fold.lineTo(a*(i/32-.5),.043*Math.cos(i*PI/4))
    for (let i=32;i>=0;i--) fold.lineTo(a*(i/32-.5),.043*Math.cos(i*PI/4)+.009)
    const panel = extrude(fold,h-.04)
    for (const side of [-1,1]) mesh(bay,panel,m,side*w/2,.03,-.24).rotation.x = -PI/2
  }
  function blinds(g,x,y,z,yaw,w,h,m=ivory) {
    const bay = group(g,x,y,z,yaw), n = Math.ceil(h/.055)
    for (let i=0;i<n;i++) box(bay,m,0,(i+.5)*h/n,-.087,w,.006,.056).rotation.x = .64
  }
  // Back against the wall at z, bottom at y, doors facing +Z.
  function upperCabinets(g,x,y,z,yaw,width,count,height=.9,m=walnut,glassFront=false) {
    const run = group(g,x,y,z,yaw), a = width/count, h = height
    box(run,shadow,0,h/2,.16,width,h,.32)
    for (let i=0;i<count;i++) {
      const u = (i+.5)*a-width/2
      for (const s of [-1,1]) {
        box(run,m,u+s*(a/2-.034),h/2,.34,.06,h-.008,.04)
        box(run,m,u,h/2+s*(h/2-.034),.34,a-.128,.06,.04)
      }
      box(run,glassFront ? glass : m,u,h/2,.332,a-.128,h-.128,.018)
      if (glassFront) {
        box(run,m,u,h/2,.35,.022,h-.128,.018)
        box(run,m,u,h/2,.35,a-.128,.022,.018)
      }
      box(run,brass,u+(i%2 ? -1 : 1)*(a/2-.034),.16,.38,.018,.14,.04)
    }
  }

  // Example only: one garden room. Keep the helpers, replace from here down.
  const site = group(root), floor = group(root), roof = group(root,0,3)
  slab(site,grass,0,0,32,28,-.09)
  slab(site,tile,1.85,7,1.7,8,-.025)
  slab(site,stone,1.85,3.43,2,.85)
  rail(site,.9,3.15,-PI/2,.68)
  for (const x of [-3,-1,1]) prop(site,'hedge-boxwood',x,-.08,3.65,0,.75)
  for (const x of [-10,10]) prop(site,'tree-live-oak',x,-.09,-2,0,.86)
  for (const x of [-5,-3,-1,1,3,5]) prop(site,'hedge-boxwood',x,-.09,-6)
  for (const x of [-4,1,5]) prop(site,'tree-cypress',x,-.09,-8,0,.83)
  slab(floor,oak,0,0,8.2,6.2)
  const front = wall(floor,0,3,0,8.2,3,[[-1.65,2.7,.65,1.75,3],[1.85,1.1,0,2.38]],brick)
  door(front,1.85,1.1,2.38,1.36)
  wall(floor,0,-3,PI,8.2,3,[[-1.8,2.4,1.12,1.25,3]],brick)
  for (const s of [-1,1]) wall(floor,4*s,0,s*PI/2,5.8,3,[[0,2,.75,1.65]],brick)
  slab(roof,ivory,0,0,8.2,6.2,.12,.12)
  for (const s of [-1,1]) {
    box(roof,shingle,0,.57,s*1.72,8.94,.14,3.63).rotation.x = s*.29
    box(roof,ivory,0,.05,s*3.45,9,.2,.13)
    for (let i=0;i<15;i++) box(roof,ivory,s*4.04,.15+i*.065,0,.11,.065,6.22-i*.42)
  }
  cabinets(floor,1.85,-2.58,0,3.4,6)
  const sink = group(floor,1.82,.928,-2.54)
  box(sink,darkMetal,0,.006,0,.78,.012,.42)
  box(sink,shadow,0,.014,0,.7,.006,.35)
  box(sink,brass,0,.164,-.234,.036,.328,.036)
  box(sink,brass,0,.324,-.133,.036,.036,.23)
  box(sink,brass,0,.29,-.036,.036,.064,.036)
  for (const x of [-.12,.12]) box(sink,brass,x,.045,-.234,.044,.09,.044)
  prop(floor,'fridge-builtin',-.45,0,-2.47)
  prop(floor,'sofa-modern',-2.3,0,-2.26)
  art(floor,-2.32,1.72,-2.9,0,1.7,1.04)
  slab(floor,rug,-2,-.48,3.26,2.6,.018,.018)
  prop(floor,'coffee-table-marble',-2,.018,-.54)
  prop(floor,'armchair-accent',-.76,.018,.23,-2.15)
  prop(floor,'pendant-globe',-2,3,-.6)
  plant(floor,-3.5,0,2.2)
  spots(floor,3,[-3,-1,1,3].map(x => [x,-1.9]))
  levels.push({name:'Ground',y:0,hide:[roof]})
  places.push(
    {name:'Front',category:'exterior',pos:[4,1.65,12],target:[0,1.55,2]},
    {name:'Rear',category:'exterior',pos:[-5,1.65,-12],target:[0,1.5,-2]},
    {name:'Aerial',category:'exterior',pos:[7,11,9],target:[0,0,0]},
    {name:'Living',category:'interior',pos:[.52,1.65,2.22],target:[-2.1,1.14,-1.1]},
    {name:'Kitchen',category:'interior',pos:[.4,1.65,.82],target:[1.9,1.24,-2.62]},
  )
  return {root,places,levels,lamps:[{x:-2,y:2.12,z:-.6},{x:1.9,y:2.67,z:-1.8}]}
}
