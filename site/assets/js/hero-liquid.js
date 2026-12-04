/* CIIFA — liquid hero.
   A WebGL2 scene: the faceted Africa from the CIIFA mark as a 3D low-poly shape,
   giant "CIIF" letters beside it (together they spell the logo), contour lines
   on paper, and a real-time liquid simulation that follows the cursor. Wherever
   the liquid flows it reveals "the people behind it": CIIFA's own photo of a
   creative speaking to a packed room (full colour inside Africa, ink duotone
   outside). The "Meet the people behind it" button wipes the photo in fully.
   Falls back to a static composition without WebGL2. */
(() => {
  const host = document.querySelector('[data-liquid-hero]');
  if (!host) return;
  const canvas = host.querySelector('.lh__gl');
  const peek = host.querySelector('.lh__peek');
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const canHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const MESH = window.CIIFA_AFRICA_MESH;

  const gl = canvas && canvas.getContext('webgl2', { alpha: false, antialias: true, premultipliedAlpha: false, powerPreference: 'high-performance' });
  if (!gl || !MESH || !gl.getExtension('EXT_color_buffer_float')) { host.classList.add('lh--static'); return; }
  gl.getExtension('OES_texture_float_linear');

  /* ---------------- colours (brand tokens) ---------------- */
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
  const C = {
    paper: hex('#F5F7F1'), contour: hex('#DDE3D2'), letters: hex('#E4E9DA'),
    ink: hex('#111418'), inkLight: hex('#E9EEE2'),
    lime: hex('#90E040'), limeDark: hex('#5E9A22'), limeLight: hex('#CBF59A'),
  };

  /* ---------------- shader helpers ---------------- */
  const VS_QUAD = `#version 300 es
  in vec2 aPos; uniform vec2 texel;
  out vec2 vUv, vL, vR, vT, vB;
  void main(){ vUv=aPos*.5+.5; vL=vUv-vec2(texel.x,0.); vR=vUv+vec2(texel.x,0.); vT=vUv+vec2(0.,texel.y); vB=vUv-vec2(0.,texel.y); gl_Position=vec4(aPos,0.,1.); }`;
  const FS = body => `#version 300 es
  precision highp float; precision highp sampler2D;
  in vec2 vUv, vL, vR, vT, vB; out vec4 o;
  ${body}`;

  const SRC = {
    splat: FS(`uniform sampler2D uTarget; uniform float aspect; uniform vec3 color; uniform vec2 point; uniform float radius, cap;
      void main(){ vec2 p=vUv-point; p.x*=aspect; vec3 s=exp(-dot(p,p)/radius)*color; vec3 v=texture(uTarget,vUv).xyz+s; if(cap>0.) v=min(v,vec3(cap)); o=vec4(v,1.); }`),
    advect: FS(`uniform sampler2D uVelocity, uSource; uniform vec2 vTexel; uniform float dt, dissipation;
      void main(){ vec2 c=vUv-dt*texture(uVelocity,vUv).xy*vTexel; o=texture(uSource,c)/(1.+dissipation*dt); o.a=1.; }`),
    divergence: FS(`uniform sampler2D uVelocity;
      void main(){ float L=texture(uVelocity,vL).x, R=texture(uVelocity,vR).x, T=texture(uVelocity,vT).y, B=texture(uVelocity,vB).y;
        vec2 C=texture(uVelocity,vUv).xy; if(vL.x<0.)L=-C.x; if(vR.x>1.)R=-C.x; if(vT.y>1.)T=-C.y; if(vB.y<0.)B=-C.y;
        o=vec4(.5*(R-L+T-B),0.,0.,1.); }`),
    curl: FS(`uniform sampler2D uVelocity;
      void main(){ float L=texture(uVelocity,vL).y, R=texture(uVelocity,vR).y, T=texture(uVelocity,vT).x, B=texture(uVelocity,vB).x;
        o=vec4(.5*(R-L-T+B),0.,0.,1.); }`),
    vorticity: FS(`uniform sampler2D uVelocity, uCurl; uniform float curl, dt;
      void main(){ float L=texture(uCurl,vL).x, R=texture(uCurl,vR).x, T=texture(uCurl,vT).x, B=texture(uCurl,vB).x, Cc=texture(uCurl,vUv).x;
        vec2 f=.5*vec2(abs(T)-abs(B),abs(R)-abs(L)); f/=length(f)+1e-4; f*=curl*Cc; f.y*=-1.;
        vec2 v=texture(uVelocity,vUv).xy+f*dt; o=vec4(clamp(v,-1000.,1000.),0.,1.); }`),
    pressure: FS(`uniform sampler2D uPressure, uDivergence;
      void main(){ float L=texture(uPressure,vL).x, R=texture(uPressure,vR).x, T=texture(uPressure,vT).x, B=texture(uPressure,vB).x;
        o=vec4((L+R+B+T-texture(uDivergence,vUv).x)*.25,0.,0.,1.); }`),
    gradient: FS(`uniform sampler2D uPressure, uVelocity;
      void main(){ float L=texture(uPressure,vL).x, R=texture(uPressure,vR).x, T=texture(uPressure,vT).x, B=texture(uPressure,vB).x;
        o=vec4(texture(uVelocity,vUv).xy-vec2(R-L,T-B),0.,1.); }`),
    scale: FS(`uniform sampler2D uTexture; uniform float value; void main(){ o=value*texture(uTexture,vUv); }`),
    composite: FS(`
      uniform sampler2D uDye, uAfrica, uLetters, uPhoto;
      uniform vec2 uRes; uniform float uTime, uIntro, uWipe, uPhotoAspect; uniform vec2 uFocus;
      uniform vec3 cPaper, cContour, cLetters, cInk, cInkLight, cLime, cLimeDark, cLimeLight;
      uniform vec4 uProtect[4]; uniform float uFeather;
      float protect(vec2 px){ float m=0.; for(int i=0;i<4;i++){ vec4 r=uProtect[i]; if(r.z<=r.x) continue; vec2 d=max(r.xy-px,px-r.zw); m=max(m,1.-smoothstep(0.,uFeather,max(d.x,d.y))); } return m; }
      vec3 mod289(vec3 x){return x-floor(x*(1./289.))*289.;} vec2 mod289(vec2 x){return x-floor(x*(1./289.))*289.;}
      vec3 permute(vec3 x){return mod289(((x*34.)+1.)*x);}
      float snoise(vec2 v){ const vec4 C=vec4(.211324865405187,.366025403784439,-.577350269189626,.024390243902439);
        vec2 i=floor(v+dot(v,C.yy)); vec2 x0=v-i+dot(i,C.xx); vec2 i1=(x0.x>x0.y)?vec2(1.,0.):vec2(0.,1.);
        vec4 x12=x0.xyxy+C.xxzz; x12.xy-=i1; i=mod289(i);
        vec3 p=permute(permute(i.y+vec3(0.,i1.y,1.))+i.x+vec3(0.,i1.x,1.));
        vec3 m=max(.5-vec3(dot(x0,x0),dot(x12.xy,x12.xy),dot(x12.zw,x12.zw)),0.); m=m*m; m=m*m;
        vec3 x=2.*fract(p*C.www)-1.; vec3 h=abs(x)-.5; vec3 ox=floor(x+.5); vec3 a0=x-ox;
        m*=1.79284291400159-.85373472095314*(a0*a0+h*h);
        vec3 g; g.x=a0.x*x0.x+h.x*x0.y; g.yz=a0.yz*x12.xz+h.yz*x12.yw; return 130.*dot(m,g); }
      float hash(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
      void main(){
        vec2 uv=vUv; float aspect=uRes.x/uRes.y; vec2 p=vec2(uv.x*aspect,uv.y);
        /* contour lines: a slowly drifting topographic map */
        float n=snoise(p*1.25+vec2(uTime*.010,-uTime*.007))*.62+snoise(p*2.6-vec2(uTime*.006,uTime*.011))*.28+snoise(p*5.3)*.1;
        float lv=n*7.5; float w=fwidth(lv); float f=abs(fract(lv)-.5);
        // contour lines: kept quiet so they sit behind the letters, the continent and the liquid
        float contour=(1.-smoothstep(w*.4,w*1.25,f))*smoothstep(0.,.35,uIntro);
        /* liquid mask (with a little noise so the edge feels organic) */
        float dye=texture(uDye,uv).r+snoise(p*4.+uTime*.5)*.012;
        float keep=1.-protect(uv*uRes);
        float liquid=smoothstep(.20,.26,dye)*keep;
        float dw=max(fwidth(dye),1e-4);
        float rim=(1.-smoothstep(dw*.6,dw*1.8,abs(dye-.2)))*keep*smoothstep(.0015,.006,dw);
        float front=uv.y-sin(uv.x*3.14159)*sin(uWipe*3.14159)*.2;
        float wipe=step(front,uWipe*1.25-.12);
        float m=max(liquid,wipe);
        rim*=1.-wipe;
        /* layer A: paper, contours, letters, lime faceted Africa */
        vec4 af=texture(uAfrica,uv);
        float let=texture(uLetters,uv).r;
        vec3 A=mix(cPaper,cContour,contour*.6);
        A=mix(A,cLetters,let);
        vec3 lime=mix(cLimeDark,cLime,smoothstep(.25,.7,af.r));
        lime=mix(lime,cLimeLight,smoothstep(.82,1.,af.r)*.85+af.b*.7);
        lime=mix(lime,cLimeLight,af.g*.3);
        A=mix(A,lime,af.a);
        /* layer B: the people. Ink duotone outside Africa, full colour inside */
        vec2 s=aspect>uPhotoAspect?vec2(1.,uPhotoAspect/aspect):vec2(aspect/uPhotoAspect,1.);
        vec2 puv=(1.-s)*uFocus+uv*s;
        vec3 ph=texture(uPhoto,puv).rgb;
        float lum=dot(ph,vec3(.299,.587,.114));
        vec3 B=mix(cInk,cInkLight,smoothstep(.06,.9,lum));
        B=mix(B,cLime,contour*.2);
        B=mix(B,cLime,let);
        B=mix(B,mix(ph*1.06,cLime,af.g*.55),af.a);
        vec3 col=mix(A,B,m);
        col=mix(col,cLime,rim);
        col+=(hash(uv*uRes+fract(uTime))-.5)*.022;
        o=vec4(col,1.);
      }`),
  };

  const VS_MESH = `#version 300 es
  in vec3 aPos; in vec3 aBary; in float aDelay;
  uniform mat4 uMVP, uModel; uniform float uIntro;
  out vec3 vBary, vWorld; out float vVis;
  void main(){
    float k=clamp(uIntro*1.7-aDelay*1.1,0.,1.); k=k*k*(3.-2.*k);
    vVis=k; vBary=aBary;
    vec3 p=aPos; p.z*=k;
    vWorld=(uModel*vec4(p,1.)).xyz;
    gl_Position=uMVP*vec4(p,1.);
  }`;
  const FS_MESH = `#version 300 es
  precision highp float;
  in vec3 vBary, vWorld; in float vVis; out vec4 o;
  uniform vec3 uLight, uCam;
  void main(){
    vec3 n=normalize(cross(dFdx(vWorld),dFdy(vWorld)));
    vec3 V=normalize(uCam-vWorld); if(dot(n,V)<0.) n=-n;
    vec3 L=normalize(uLight);
    float diff=max(dot(n,L),0.);
    float spec=pow(max(dot(n,normalize(L+V)),0.),36.);
    vec3 d=fwidth(vBary); vec3 a3=smoothstep(vec3(0.),d*1.3,vBary);
    float edge=1.-min(min(a3.x,a3.y),a3.z);
    o=vec4(.12+.88*diff*diff*(3.-2.*diff),edge,spec,vVis);
  }`;

  function compile(type, src) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  function program(vs, fs, attribs) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vs)); gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    (attribs || ['aPos']).forEach((a, i) => gl.bindAttribLocation(p, i, a));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
    return { p, u };
  }

  let P;
  try {
    P = {};
    for (const k in SRC) P[k] = program(VS_QUAD, SRC[k]);
    P.mesh = program(VS_MESH, FS_MESH, ['aPos', 'aBary', 'aDelay']);
  } catch (e) { console.warn('CIIFA hero:', e); host.classList.add('lh--static'); return; }

  /* ---------------- geometry ---------------- */
  const quadVAO = gl.createVertexArray(); gl.bindVertexArray(quadVAO);
  const qb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, qb);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const meshVAO = gl.createVertexArray(); gl.bindVertexArray(meshVAO);
  const attr = (i, data, size) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW); gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, gl.FLOAT, false, 0, 0); };
  attr(0, MESH.pos, 3); attr(1, MESH.bary, 3); attr(2, MESH.delay, 1);
  const meshCount = MESH.pos.length / 3;
  gl.bindVertexArray(null);

  /* ---------------- render targets ---------------- */
  function target(w, h, depth) {
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    const fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    let rb = null;
    if (depth) { rb = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, rb); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb); }
    gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | (depth ? gl.DEPTH_BUFFER_BIT : 0));
    return { tex, fbo, rb, w, h, texel: [1 / w, 1 / h] };
  }
  function free(t) { if (!t) return; gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fbo); if (t.rb) gl.deleteRenderbuffer(t.rb); if (t.ms) { gl.deleteFramebuffer(t.ms); gl.deleteRenderbuffer(t.msC); gl.deleteRenderbuffer(t.msD); } }
  function msaaTarget(w, h) {
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) || 0);
    const ms = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, ms);
    const msC = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, msC); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, msC);
    const msD = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, msD); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT16, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, msD);
    return { tex, fbo, ms, msC, msD, w, h, texel: [1 / w, 1 / h] };
  }
  function pair(w, h) { let a = target(w, h), b = target(w, h); return { get read() { return a; }, get write() { return b; }, swap() { [a, b] = [b, a]; }, free() { free(a); free(b); } }; }

  const CFG = { SIM: 128, DYE: 512, PRESSURE_ITER: 16, VEL_DISS: 1.5, DYE_DISS: 2.0, CURL: 20, RADIUS: 0.0032, FORCE: 3400, CAP: 1.1 };
  let velocity, dye, divergence, curlT, pressure, africaRT;

  function simSize(res) {
    const a = gl.drawingBufferWidth / gl.drawingBufferHeight;
    return a > 1 ? [Math.round(res * a), res] : [res, Math.round(res / a)];
  }
  function makeTargets() {
    [velocity, dye, pressure].forEach(t => t && t.free());
    [divergence, curlT, africaRT].forEach(free);
    const [sw, sh] = simSize(CFG.SIM), [dw, dh] = simSize(CFG.DYE);
    velocity = pair(sw, sh); pressure = pair(sw, sh); dye = pair(dw, dh);
    divergence = target(sw, sh); curlT = target(sw, sh);
    africaRT = msaaTarget(gl.drawingBufferWidth, gl.drawingBufferHeight);
  }

  function blit(t) {
    gl.bindVertexArray(quadVAO);
    if (t) { gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.viewport(0, 0, t.w, t.h); }
    else { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight); }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  function use(prog, texel) { gl.useProgram(prog.p); if (prog.u.texel && texel) gl.uniform2fv(prog.u.texel, texel); return prog.u; }
  function bindTex(unit, tex, loc) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(loc, unit); }

  /* ---------------- textures: photo + letters ---------------- */
  function texFrom(src) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    return t;
  }
  const photoEl = host.querySelector('.lh__photo');
  let photoTex = null, photoAspect = 1.5;
  const photoFocus = [+(photoEl && photoEl.dataset.focusX || 0.6), +(photoEl && photoEl.dataset.focusY || 0.5)];
  const lettersCanvas = document.createElement('canvas');
  let lettersTex = null;

  /* ---------------- layout ---------------- */
  let W = 1, H = 1, dpr = 1, aH = 1, cx = 0, cy = 0;
  const camD = 4, fov = 0.5, visH = 2 * camD * Math.tan(fov / 2);

  // Lockup like the logo: "CIIF", then the continent a small gap after the "F".
  // The gap is measured between the real shapes (the F's edge and Africa's
  // coastline, row by row), so they sit close but never touch, tilt included.
  const LETTER_K = 0.5, GAP_K = 0.035, LET_TOP = 0.035;
  const OUTLINE = [[60,0],[78,0],[130,15],[159,68],[171,69],[147,110],[150,137],[117,182],[95,191],[76,142],[79,121],[60,86],[57,84],[24,90],[0,68],[6,35],[38,1]];
  const lettersFont = s => `800 ${s}px Outfit, ui-sans-serif, system-ui, sans-serif`, TRACK = -0.045;
  function measureLetters(ctx, s) {
    ctx.font = lettersFont(s); if ('letterSpacing' in ctx) ctx.letterSpacing = (s * TRACK) + 'px';
    const m = ctx.measureText('CIIF'); return { w: m.width, cap: m.actualBoundingBoxAscent || s * 0.7 };
  }
  // westmost point of the coastline at height t (0 = top, 1 = bottom), as a share of the width
  function coastLeft(t) {
    const y = t * 191; let best = null;
    for (let i = 0, j = OUTLINE.length - 1; i < OUTLINE.length; j = i++) {
      const [x1, y1] = OUTLINE[i], [x2, y2] = OUTLINE[j];
      if ((y1 > y) !== (y2 > y)) { const x = x1 + (y - y1) * (x2 - x1) / (y2 - y1); if (best === null || x < best) best = x; }
    }
    return best === null ? null : best / 171;
  }
  // right edge of the rendered letters, row by row
  const probe = document.createElement('canvas');
  function lettersProfile(size) {
    const ctx = probe.getContext('2d'); const m = measureLetters(ctx, size);
    const w = Math.ceil(m.w) + 6, h = Math.ceil(m.cap) + 6;
    probe.width = w; probe.height = h;
    measureLetters(ctx, size); ctx.fillStyle = '#fff'; ctx.textBaseline = 'alphabetic'; ctx.fillText('CIIF', 0, m.cap + 3);
    const d = ctx.getImageData(0, 0, w, h).data, rows = [];
    for (let r = 0; r < h; r += 2) for (let c = w - 1; c >= 0; c--) if (d[(r * w + c) * 4 + 3] > 40) { rows.push([r - 3, c + 1]); break; }
    return { size, cap: m.cap, w: m.w, rows };
  }
  // distance from the letters' left edge to the continent's left edge so the closest point is GAP_K * width
  function lockupOffset(prof, aHh) {
    const aWw = aHh * 171 / 191; let D = prof.w + aWw * GAP_K;
    let need = -Infinity;
    for (const [ry, rx] of prof.rows) { const t = (aHh * LET_TOP + ry) / aHh; const cl = coastLeft(t); if (cl !== null) need = Math.max(need, rx + aWw * GAP_K - cl * aWw); }
    return need === -Infinity ? D : need;
  }
  let plan = null;

  function layout() {
    const r = host.getBoundingClientRect();
    W = Math.max(1, r.width); H = Math.max(1, r.height);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    const st = host.querySelector('.lh__stage').getBoundingClientRect();
    const sx = st.left - r.left, sy = st.top - r.top;
    let x, aLeft, prof, D;
    if (W >= 900) {
      // "CIIF" + continent span the content width, from the headline's left edge to the right margin
      const contentEl = host.querySelector('.lh__content');
      const contentLeft = contentEl ? contentEl.getBoundingClientRect().left - r.left : 48, contentRight = sx + st.width;
      const per = (lockupOffset(lettersProfile(50), 100) + 100 * 171 / 191) / 100;
      aH = Math.min(st.height, (contentRight - contentLeft) / per);
      prof = lettersProfile(aH * LETTER_K); D = lockupOffset(prof, aH);
      x = contentLeft; aLeft = x + D;
      const spare = contentRight - (aLeft + aH * 171 / 191);
      if (spare > 4) {
        // short, wide windows: the continent can't grow taller, so it keeps to the right
        // margin and the letters grow (up to a limit) to meet it
        aLeft = contentRight - aH * 171 / 191;
        for (let k = 0; k < 4; k++) {
          const size = Math.min(aH * 0.62, prof.size * (aLeft - contentLeft) / D);
          prof = lettersProfile(size); D = lockupOffset(prof, aH);
        }
        x = aLeft - D;
      }
    } else {
      // phones: the same lockup, centred and fitted to the width
      const ref = lockupOffset(lettersProfile(50), 100), per = (ref + 100 * 171 / 191) / 100;
      aH = Math.min(st.height * 0.92, (W * 0.92) / per);
      prof = lettersProfile(aH * LETTER_K); D = lockupOffset(prof, aH);
      x = (W - (D + aH * 171 / 191)) / 2; aLeft = x + D;
    }
    cx = aLeft + (aH * 171 / 191) / 2; cy = sy + st.height / 2;
    plan = { size: prof.size, x, base: cy - aH / 2 + aH * LET_TOP + prof.cap };
    makeTargets();
    drawLetters();
  }

  function drawLetters() {
    const c = lettersCanvas, ctx = c.getContext('2d');
    c.width = canvas.width; c.height = canvas.height;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#fff'; ctx.textBaseline = 'alphabetic';
    measureLetters(ctx, plan.size);
    ctx.fillText('CIIF', plan.x, plan.base);
    if (lettersTex) gl.deleteTexture(lettersTex);
    lettersTex = texFrom(c);
  }

  /* ---------------- matrices ---------------- */
  const mul = (a, b) => { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; };
  const persp = (fy, asp, n, f) => { const t = 1 / Math.tan(fy / 2), nf = 1 / (n - f); return [t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) * nf, -1, 0, 0, 2 * f * n * nf, 0]; };
  const trans = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
  const scl = s => [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1];
  const rotX = a => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]; };
  const rotY = a => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]; };

  /* ---------------- pointer & splats ---------------- */
  const pointer = { x: 0.5, y: 0.5, px: 0.5, py: 0.5, inside: false, moved: false, real: false };
  const eased = { x: 0, y: 0 };
  const queue = [];
  function aspectRadius(r) { const a = W / H; return a > 1 ? r * a : r; }
  function splat(target, x, y, c, radius, cap) {
    const u = use(P.splat, target.read.texel);
    bindTex(0, target.read.tex, u.uTarget);
    gl.uniform1f(u.aspect, W / H); gl.uniform2f(u.point, x, y); gl.uniform3fv(u.color, c); gl.uniform1f(u.radius, radius); gl.uniform1f(u.cap, cap || 0);
    blit(target.write); target.swap();
  }
  function onMove(clientX, clientY) {
    const r = host.getBoundingClientRect();
    const x = (clientX - r.left) / r.width, y = 1 - (clientY - r.top) / r.height;
    if (!pointer.moved) { pointer.px = x; pointer.py = y; }
    pointer.x = x; pointer.y = y; pointer.moved = true; pointer.inside = true; pointer.real = true;
    queue.push([x, y, x - pointer.px, y - pointer.py, 1]);
    pointer.px = x; pointer.py = y;
  }
  host.addEventListener('pointermove', e => { if (e.pointerType === 'touch' && e.buttons === 0) return; onMove(e.clientX, e.clientY); }, { passive: true });
  host.addEventListener('pointerdown', e => { if (e.pointerType === 'touch') { pointer.moved = false; onMove(e.clientX, e.clientY); } }, { passive: true });
  host.addEventListener('pointerleave', () => { pointer.inside = false; pointer.moved = false; });

  const protectEls = [host.querySelector('.lh__text'), host.querySelector('.lh__content .btn-row'), peek, 'nav'].filter(Boolean);
  const navH = () => { const n = document.querySelector('.nav'); return n ? n.getBoundingClientRect().height : 76; };

  /* ---------------- "Meet the people behind it": full wipe ---------------- */
  let wipe = 0, wipeTarget = 0;
  const lightHero = document.body.classList.contains('has-light-hero');
  let peekShown = false;
  // text and nav flip to light only while the photo actually covers them
  function syncPeek(w) { const on = w > 0.5; if (on === peekShown) return; peekShown = on; host.classList.toggle('lh--peek', on); if (lightHero) document.body.classList.toggle('has-light-hero', !on); }
  if (peek) {
    const set = v => { wipeTarget = v; peek.setAttribute('aria-pressed', String(!!v)); if (reduce) syncPeek(v); };
    const on = () => set(1), off = () => set(0);
    if (canHover) { peek.addEventListener('pointerenter', on); peek.addEventListener('pointerleave', off); }
    peek.addEventListener('focus', on); peek.addEventListener('blur', off);
    peek.addEventListener('click', () => (wipeTarget ? off() : on()));
  }

  /* ---------------- simulation step ---------------- */
  function step(dt) {
    // splats from the cursor / finger / intro ghost
    for (const [x, y, dx, dy, amt] of queue) {
      const speed = Math.min(1, Math.hypot(dx, dy) * 60);
      splat(velocity, x, y, [dx * CFG.FORCE, dy * CFG.FORCE, 0], aspectRadius(CFG.RADIUS * 1.6));
      splat(dye, x, y, [amt * (0.18 + speed * 0.45), 0, 0], aspectRadius(CFG.RADIUS * (1 + speed * 0.6)), CFG.CAP);
    }
    queue.length = 0;
    // a small lens that stays under a resting cursor
    if (pointer.inside && pointer.real && canHover) splat(dye, pointer.x, pointer.y, [0.06, 0, 0], aspectRadius(CFG.RADIUS * 0.55), CFG.CAP);

    let u = use(P.curl, velocity.read.texel); bindTex(0, velocity.read.tex, u.uVelocity); blit(curlT);
    u = use(P.vorticity, velocity.read.texel); bindTex(0, velocity.read.tex, u.uVelocity); bindTex(1, curlT.tex, u.uCurl);
    gl.uniform1f(u.curl, CFG.CURL); gl.uniform1f(u.dt, dt); blit(velocity.write); velocity.swap();
    u = use(P.divergence, velocity.read.texel); bindTex(0, velocity.read.tex, u.uVelocity); blit(divergence);
    u = use(P.scale, pressure.read.texel); bindTex(0, pressure.read.tex, u.uTexture); gl.uniform1f(u.value, 0.8); blit(pressure.write); pressure.swap();
    u = use(P.pressure, velocity.read.texel); bindTex(1, divergence.tex, u.uDivergence);
    for (let i = 0; i < CFG.PRESSURE_ITER; i++) { bindTex(0, pressure.read.tex, u.uPressure); blit(pressure.write); pressure.swap(); }
    u = use(P.gradient, velocity.read.texel); bindTex(0, pressure.read.tex, u.uPressure); bindTex(1, velocity.read.tex, u.uVelocity); blit(velocity.write); velocity.swap();
    u = use(P.advect, velocity.read.texel); gl.uniform2fv(u.vTexel, velocity.read.texel); gl.uniform1f(u.dt, dt);
    bindTex(0, velocity.read.tex, u.uVelocity); bindTex(1, velocity.read.tex, u.uSource); gl.uniform1f(u.dissipation, CFG.VEL_DISS); blit(velocity.write); velocity.swap();
    u = use(P.advect, dye.read.texel); gl.uniform2fv(u.vTexel, velocity.read.texel); gl.uniform1f(u.dt, dt);
    bindTex(0, velocity.read.tex, u.uVelocity); bindTex(1, dye.read.tex, u.uSource); gl.uniform1f(u.dissipation, CFG.DYE_DISS); blit(dye.write); dye.swap();
  }

  /* ---------------- frame ---------------- */
  let intro = reduce ? 1 : 0, t0 = performance.now(), last = t0, raf = 0, visible = true, started = false;
  function render(now) {
    const time = (now - t0) / 1000;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;

    // easing: pointer relative to the continent drives tilt and light
    const tx = pointer.inside ? (pointer.x * W - cx) / (W * 0.5) : 0, ty = pointer.inside ? ((1 - pointer.y) * H - cy) / (H * 0.5) : 0;
    eased.x += (Math.max(-1.2, Math.min(1.2, tx)) - eased.x) * (reduce ? 1 : 0.05);
    eased.y += (Math.max(-1.2, Math.min(1.2, ty)) - eased.y) * (reduce ? 1 : 0.05);
    if (!reduce) { wipe += (wipeTarget - wipe) * Math.min(1, dt * 3.2); intro = Math.min(1, intro + dt / 1.9); }
    else wipe = wipeTarget;
    syncPeek(wipe);

    if (!reduce) step(dt);

    // 1) the continent into its own target
    const asp = W / H, wpp = visH / H;
    const model = mul(trans((cx - W / 2) * wpp, -(cy - H / 2) * wpp, 0), mul(rotY(eased.x * 0.32 + (reduce ? 0 : Math.sin(time * 0.35) * 0.04)), mul(rotX(eased.y * 0.22), scl(aH * wpp))));
    const view = trans(0, 0, -camD), proj = persp(fov, asp, 0.1, 50);
    const mvp = mul(proj, mul(view, model));
    gl.bindFramebuffer(gl.FRAMEBUFFER, africaRT.ms); gl.viewport(0, 0, africaRT.w, africaRT.h);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(P.mesh.p);
    gl.uniformMatrix4fv(P.mesh.u.uMVP, false, mvp); gl.uniformMatrix4fv(P.mesh.u.uModel, false, model);
    gl.uniform1f(P.mesh.u.uIntro, intro);
    gl.uniform3f(P.mesh.u.uLight, eased.x * 1.4 - 0.35, -eased.y * 1.4 + 0.55, 1.0);
    gl.uniform3f(P.mesh.u.uCam, 0, 0, camD);
    gl.bindVertexArray(meshVAO); gl.drawArrays(gl.TRIANGLES, 0, meshCount);
    gl.disable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, africaRT.ms); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, africaRT.fbo);
    gl.blitFramebuffer(0, 0, africaRT.w, africaRT.h, 0, 0, africaRT.w, africaRT.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    // 2) composite to screen
    const u = use(P.composite, [1 / canvas.width, 1 / canvas.height]);
    const cr = canvas.getBoundingClientRect(), rects = new Float32Array(16);
    protectEls.forEach((el, i) => {
      const r = el === 'nav' ? { left: cr.left, right: cr.right, top: 0, bottom: navH() + 6 } : el.getBoundingClientRect();
      rects.set([(r.left - cr.left) * dpr, (cr.bottom - r.bottom) * dpr, (r.right - cr.left) * dpr, (cr.bottom - r.top) * dpr], i * 4);
    });
    gl.uniform4fv(u['uProtect[0]'], rects); gl.uniform1f(u.uFeather, 46 * dpr);
    bindTex(0, dye.read.tex, u.uDye); bindTex(1, africaRT.tex, u.uAfrica); bindTex(2, lettersTex, u.uLetters); bindTex(3, photoTex, u.uPhoto);
    gl.uniform2f(u.uRes, canvas.width, canvas.height); gl.uniform1f(u.uTime, reduce ? 12 : time);
    gl.uniform1f(u.uIntro, intro); gl.uniform1f(u.uWipe, wipe); gl.uniform1f(u.uPhotoAspect, photoAspect); gl.uniform2fv(u.uFocus, photoFocus);
    gl.uniform3fv(u.cPaper, C.paper); gl.uniform3fv(u.cContour, C.contour); gl.uniform3fv(u.cLetters, C.letters);
    gl.uniform3fv(u.cInk, C.ink); gl.uniform3fv(u.cInkLight, C.inkLight);
    gl.uniform3fv(u.cLime, C.lime); gl.uniform3fv(u.cLimeDark, C.limeDark); gl.uniform3fv(u.cLimeLight, C.limeLight);
    blit(null);
  }
  function loop() { const now = performance.now(); render(now); ghost(now); raf = (visible && !document.hidden && !reduce) ? requestAnimationFrame(loop) : 0; }
  function start() { if (!raf && started && !reduce) { last = performance.now(); raf = requestAnimationFrame(loop); } }

  /* intro: a ghost cursor shows what the liquid does, then hands over */
  let ghostT0 = 0;
  function ghost(now) {
    if (reduce || pointer.real || !ghostT0) return;
    const t = (now - ghostT0) / 1000, dur = 2.8;
    if (t < 0 || t > dur) return;
    const k = t / dur, a = k * Math.PI * 2;
    const aW = aH * 171 / 191;
    const x = (cx + Math.sin(a * 1.0 - 0.8) * aW * 0.48) / W, y = 1 - (cy + Math.sin(a * 2.0) * aH * 0.22) / H;
    if (ghost.px === undefined || t < 0.05) { ghost.px = x; ghost.py = y; }
    queue.push([x, y, x - ghost.px, y - ghost.py, 0.9]);
    ghost.px = x; ghost.py = y;
  }

  function begin() {
    layout();
    started = true;
    host.classList.add('lh--gl');
    t0 = performance.now(); ghostT0 = t0 + 1500;
    if (reduce) render(t0); else start();
    new ResizeObserver(() => { layout(); if (reduce) render(performance.now()); }).observe(host);
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) start(); }).observe(host);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) start(); });
    if (reduce && peek) peek.addEventListener('click', () => render(performance.now()));
  }

  // parallax: the scene drifts a little slower than the page
  const wrap = host.querySelector('.lh__canvas');
  if (!reduce && wrap) window.addEventListener('scroll', () => { const y = Math.min(window.scrollY, H); wrap.style.transform = `translate3d(0,${(y * 0.28).toFixed(1)}px,0)`; }, { passive: true });

  // Opened straight from disk, browsers refuse to let WebGL read image files,
  // so fall back to an embedded copy of the photo (assets/js/hero-photo.js).
  let triedInline = false;
  function loadInline() {
    if (triedInline) { host.classList.add('lh--static'); return; }
    triedInline = true;
    const use = () => window.CIIFA_HERO_PHOTO ? loadPhoto(window.CIIFA_HERO_PHOTO) : host.classList.add('lh--static');
    if (window.CIIFA_HERO_PHOTO) return use();
    const s = document.createElement('script'); s.src = 'assets/js/hero-photo.js'; s.onload = use; s.onerror = () => host.classList.add('lh--static');
    document.head.appendChild(s);
  }
  function loadPhoto(src) {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      try { photoTex = texFrom(img); } catch (e) { return loadInline(); }
      photoAspect = img.naturalWidth / img.naturalHeight;
      (document.fonts ? document.fonts.load('800 100px Outfit').catch(() => {}) : Promise.resolve()).then(begin);
    };
    img.onerror = loadInline;
    img.src = src;
  }
  const elSrc = photoEl ? (photoEl.currentSrc || photoEl.getAttribute('src')) : 'assets/img/photos/hero-ciifa.jpg';
  loadPhoto(location.protocol === 'file:' && !/^data:/.test(elSrc) && window.CIIFA_HERO_PHOTO ? window.CIIFA_HERO_PHOTO : elSrc);

  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); cancelAnimationFrame(raf); raf = 0; host.classList.remove('lh--gl'); host.classList.add('lh--static'); });
})();
