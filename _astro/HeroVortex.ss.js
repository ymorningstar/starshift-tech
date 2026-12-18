/**
 * StarShift — Hero Vortex (WebGL2 inverse-ellipse orbital rotation + Canvas 2D overlay)
 *
 * The exact tilted artwork `images/starshift-vortex.png` orbits continuously in
 * native WebGL2 via the inverse-ellipse optical involution  F · R(θ) · F⁻¹ :
 *   F⁻¹  un-tilt to circular disc space (rotate by -tilt, squash minor axis)
 *   R(θ) rotate in disc space by theta = time * spinSpeed
 *   F    re-tilt back into the image plane and sample the texture
 * At θ = 0 the rendered frame matches the artwork pixel-for-pixel.
 *
 * The artwork is sampled horizontally mirrored (CONFIG.mirror) so the tilted
 * vortex sweeps across the opposite diagonal (top-left → bottom-right); the
 * orbital math uses the mirrored ellipse angle, so the rigid spin is kept.
 *
 * Purely autonomous: no pointer, cursor, parallax or swirl coupling at all —
 * only the ambient orbit, a ±1.5% scale breath and a ±0.4° tilt wobble.
 *
 * A lightweight Canvas 2D layer above the WebGL canvas adds drifting grain-
 * textured 4/6-point sparkle stars that randomly respawn, outer dust specks
 * and inner glints.
 *
 * Pure native WebGL2 + HTML5 Canvas 2D. No Three.js / Pixi / GSAP.
 * Debug calibration: append ?vortexDebug=1 to the URL.
 */

export const CONFIG = {
  imageUrl: "/images/starshift-vortex.webp", // 458 KB q88 WebP (same artwork)
  imageFallbackUrl: "/images/starshift-vortex.png",
  mirror: false, // exact artwork orientation (bottom-left → top-right sweep)

  // Framing (fractions of the hero box; centerY < 0 = auto gap between
  // the headline and the monospace paragraph, measured at runtime)
  centerX: 0.5,
  centerY: -1,
  offsetY: 6,
  mobileOffsetY: 0,

  // Artwork geometry (measured from the source PNG: 2725×1504)
  imgCenterX: 0.4926,
  imgCenterY: 0.5128,
  tiltDeg: 20.4, // artwork diagonal: bottom-left → top-right (rigid orbit)
  squashY: 0.322,
  discScale: 1.1, // displayed image width / hero width (desktop)
  mobileDiscScale: 1.38,

  // Orbital motion (rigid, single cohesive orbit)
  spinSpeed: 0.085, // rad/s
  outerSpinRatio: 1.0, // 1.0 = rigid; lower values blend a slower outer band
  splitR: 0.52,
  feather: 0.2,

  // Ink extraction (pure #FFFFFF → alpha 0)
  whiteThreshold: 0.05,
  blackPoint: 0.5,
  inkColor: "#141414",

  // Crimson accretion fusion (art direction)
  crimsonColor: "#D92323",
  crimsonDeepColor: "#7A0E16",
  crimsonEmberColor: "#FF7852",
  crimsonIntensity: 0.85, // 0 = pure charcoal, 1.4 = heavily crimson
  crimsonEmberGlow: 0.6, // hot ember highlights on plasma ridges

  // Inward 3D tidal inflow ribbons (cosmic dust being swallowed)
  inflowOpacity: 1.0,
  inflowMaxStreams: 3, // randomized streams (mobile 2) + permanent logo stream
  inflowMinDuration: 7,
  inflowMaxDuration: 15,

  // Atmosphere
  grainOpacity: 0.05,

  // Readability veil behind the monospace paragraph / CTA
  paragraphVeilStrength: 0.7,
  veilColor: "#F4EFE7",

  // Fine-art star atlas + celestial layer
  starAtlasUrl: "/images/starshift-stars-atlas.webp",
  starCount: 26,
  mobileStarCount: 18,
  crimsonStarRatio: 0.55,
  starMinSpacing: 56,
  starMinSpacingMobile: 34,
  dustCount: 70,
  glintCount: 22,
  emberCount: 14,
  constellationOpacity: 0.34,
  constellationMinEdge: 70,
  constellationMaxEdge: 215,
  constellationGap: 13,
  constellationsDesktop: 3,
  constellationsMobile: 2,
};

const MATH_TAU = Math.PI * 2;
const IMG_HALF_H = 1504 / 2725; // image half-height in disc-p units
const IMG_SCALE_Y = 0.5 / IMG_HALF_H; // p.y → uv.y factor

// Decoded artwork shared between mounts so a client-side page swap can
// re-upload the texture instantly instead of refetching/decoding it.
const artworkCache = { img: null };

// Star sprite atlas tinted variants, baked once in memory.
const starAtlasCache = { ready: false, loading: false, crimson: null, charcoal: null, cellW: 0, cellH: 0 };

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function mulberry32(seed) {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smoothstep = (t) => t * t * (3 - 2 * t);

function hexToRgb(hex) {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/* ------------------------------------------------------------------ */
/* GLSL                                                                */
/* ------------------------------------------------------------------ */

const VERT_SRC = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAG_SRC = `#version 300 es
precision highp float;

out vec4 outColor;

uniform sampler2D uTex;
uniform vec2  uRes;
uniform vec2  uCenter;
uniform float uDiscScale;
uniform float uTilt;
uniform float uSquash;
uniform float uThetaIn;
uniform float uThetaOut;
uniform float uSplitR;
uniform float uFeather;
uniform float uWhite;
uniform float uBlack;
uniform vec3  uInk;
uniform vec3  uCrimson;
uniform vec3  uCrimsonDeep;
uniform vec3  uEmber;
uniform float uCrimsonAmt;
uniform float uEmberAmt;
uniform float uImgCx;
uniform float uImgCy;
uniform float uImgScaleY;
uniform float uMirrorX;
uniform float uOpacity;
uniform float uLodBias;
uniform float uTime;

mat2 rot(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

// cheap per-pixel hash for cinematic film grain
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

// smooth value noise + a two-octave FBM for organic ink-wash smoke
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.62 * vnoise(p);
  p = p * 2.03 + vec2(17.3, -9.1);
  v += 0.38 * vnoise(p);
  return v;
}

// ink density from luminance: pure white and faint noise drop to 0
// (LOD bias keeps the stipple crisp while mipmaps anti-alias minification)
float inkAt(vec2 uv) {
  float lum = dot(texture(uTex, uv, uLodBias).rgb, vec3(0.2126, 0.7152, 0.0722));
  return smoothstep(uWhite, uBlack, 1.0 - lum);
}

// clamp-safe fade near the texture border (uv 0.05 .. 0.95)
float edgeAt(vec2 uv) {
  vec2 lo = smoothstep(vec2(0.0), vec2(0.05), uv);
  vec2 hi = smoothstep(vec2(0.0), vec2(0.05), vec2(1.0) - uv);
  return min(lo.x, lo.y) * min(hi.x, hi.y);
}

// disc space -> image texture uv (the F re-tilt step)
vec2 uvFromDisc(vec2 q, float theta) {
  vec2 qr = rot(theta) * q;
  qr.y *= uSquash;
  vec2 pr = rot(uTilt) * qr;
  return vec2(uImgCx + pr.x * 0.5 * uMirrorX,
              uImgCy + pr.y * uImgScaleY);
}

void main() {
  vec2 frag = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 p = (frag - uCenter) / uDiscScale;

  // ---- F⁻¹ : un-tilt to isotropic disc space ----------------------
  vec2 q = rot(-uTilt) * p;
  q.y /= uSquash;

  // Feathered elliptical mask, static in disc space: rotation
  // preserves radius there, so orbiting ink never meets a hard edge.
  float mask = 1.0 - smoothstep(0.78, 1.02, length(q));

  float a;
  if (abs(uThetaOut - uThetaIn) < 0.0001) {
    // rigid single orbit — one crisp sample, zero ghosting
    vec2 uv = uvFromDisc(q, uThetaIn);
    a = inkAt(uv) * edgeAt(uv);
  } else {
    // optional differential spin, feathered across a wide radial band
    float r = length(q);
    float blend = smoothstep(uSplitR - uFeather, uSplitR + uFeather, r);
    vec2 uvIn = uvFromDisc(q, uThetaIn);
    vec2 uvOut = uvFromDisc(q, uThetaOut);
    a = mix(inkAt(uvIn) * edgeAt(uvIn), inkAt(uvOut) * edgeAt(uvOut), blend);
  }

  a = clamp(a * mask * uOpacity, 0.0, 1.0);

  // ---- charcoal-dominant 4-stop ramp --------------------------------
  // black stippled core and outer ink stay charcoal; crimson weaves only
  // through the mid accretion bands, with ember streaks on dense ridges
  float r = length(q);
  float zone = smoothstep(0.34, 0.52, r) * (1.0 - smoothstep(0.62, 0.86, r));
  float flowA = uThetaIn * (1.0 + 0.14 * (1.0 - smoothstep(0.2, 0.55, r)));
  float fil = fbm(rot(flowA) * q * 2.4 + vec2(0.0, uTime * 0.01));
  float fil2 = fbm(rot(flowA) * q * 5.1 + 3.7 + vec2(uTime * 0.008, 0.0));
  vec3 crimsonTone = mix(uCrimsonDeep, uCrimson, smoothstep(0.36, 0.6, r));
  float shadowW = zone * smoothstep(0.18, 0.5, a) * (0.55 + 0.35 * fil) * uCrimsonAmt;
  float ridge = smoothstep(0.42, 0.78, a) * (0.6 + 0.4 * fil2);
  float crimsonW = zone * ridge * (0.7 + 0.3 * smoothstep(0.3, 0.62, fil)) * uCrimsonAmt;
  float emberW = zone * smoothstep(0.74, 0.94, a) * smoothstep(0.62, 0.86, fil2) * uEmberAmt;
  vec3 col = uInk;
  col = mix(col, crimsonTone, clamp(shadowW, 0.0, 1.0));
  col = mix(col, uCrimson, clamp(crimsonW * 1.15, 0.0, 1.0));
  col = mix(col, uEmber, clamp(emberW, 0.0, 1.0));
  col = mix(col, vec3(1.0, 0.95, 0.9), clamp(emberW * 0.2, 0.0, 0.2));

  // fine static print grain (never boils or jitters)
  float grainF = 0.965 + 0.07 * hash21(frag * 0.85);
  float outA = clamp(a * grainF, 0.0, 1.0);
  vec3 outC = min(col * a * grainF, vec3(outA));

  // premultiplied output for the transparent canvas
  outColor = vec4(outC, outA);
}`;

/* ------------------------------------------------------------------ */
/* Mount                                                               */
/* ------------------------------------------------------------------ */

function mountHeroVortex() {
  const hero = document.getElementById("hero");
  const glCanvas = document.getElementById("ss-hero-vortex");
  const grainEl = document.getElementById("ss-hero-grain");
  if (!hero || !glCanvas) return;

  if (typeof window.__ssHeroVortexCleanup === "function") {
    window.__ssHeroVortexCleanup();
  }

  const debugMode = new URLSearchParams(window.location.search).get("vortexDebug") === "1";
  const reduceMQ = window.matchMedia("(prefers-reduced-motion: reduce)");

  if (grainEl) grainEl.style.opacity = String(CONFIG.grainOpacity);

  /* ------------------------------ elements ----------------------------- */

  const overlay = document.createElement("canvas");
  overlay.id = "ss-hero-starfield";
  overlay.setAttribute("aria-hidden", "true");
  overlay.style.cssText =
    "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:1;";
  if (grainEl && grainEl.parentNode === hero) hero.insertBefore(overlay, grainEl.nextSibling);
  else hero.appendChild(overlay);

  const octx = overlay.getContext("2d", { alpha: true });
  if (octx) {
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = "high";
  }

  const veil = document.createElement("div");
  veil.id = "ss-hero-veil";
  veil.setAttribute("aria-hidden", "true");
  veil.style.cssText =
    "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2;overflow:hidden;";
  hero.appendChild(veil);

  /* ------------------------------ state -------------------------------- */

  const isDebug = debugMode;
  const overrides = { centerX: null, centerY: null, tiltDeg: null, squashY: null };

  const S = {
    width: 0,
    height: 0,
    dpr: 1,
    isMobile: false,
    autoY: 0,
    zones: [],
    paraZones: [],
    time: 0,
    lastTs: 0,
    rafId: 0,
    inView: true,
    tabVisible: !document.hidden,
    gl: null,
    program: null,
    tex: null,
    u: {},
    webgl: false,
    imageReady: false,
    stars: [],
    dust: [],
    glints: [],
    glintSprite: null,
    glintSpriteCrimson: null,
    embers: [],
    chartAnchors: [],
    fallbackGlow: null,
    fallbackImg: null,
    fluid: null,
    constellations: [],
  };

  const rng = mulberry32(20261217);

  /* --------------------------- WebGL setup ----------------------------- */

  function compile(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.warn("[HeroVortex] shader:", gl.getShaderInfoLog(sh));
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  function initWebGL() {
    let gl = null;
    try {
      gl = glCanvas.getContext("webgl2", {
        alpha: true,
        antialias: false,
        premultipliedAlpha: true,
        powerPreference: "high-performance",
      });
    } catch (e) {
      gl = null;
    }
    if (!gl) return false;

    const vs = compile(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return false;

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn("[HeroVortex] link:", gl.getProgramInfoLog(prog));
      return false;
    }
    gl.useProgram(prog);

    S.gl = gl;
    S.program = prog;
    S.u = {
      uTex: gl.getUniformLocation(prog, "uTex"),
      uRes: gl.getUniformLocation(prog, "uRes"),
      uCenter: gl.getUniformLocation(prog, "uCenter"),
      uDiscScale: gl.getUniformLocation(prog, "uDiscScale"),
      uTilt: gl.getUniformLocation(prog, "uTilt"),
      uSquash: gl.getUniformLocation(prog, "uSquash"),
      uThetaIn: gl.getUniformLocation(prog, "uThetaIn"),
      uThetaOut: gl.getUniformLocation(prog, "uThetaOut"),
      uSplitR: gl.getUniformLocation(prog, "uSplitR"),
      uFeather: gl.getUniformLocation(prog, "uFeather"),
      uWhite: gl.getUniformLocation(prog, "uWhite"),
      uBlack: gl.getUniformLocation(prog, "uBlack"),
      uInk: gl.getUniformLocation(prog, "uInk"),
      uCrimson: gl.getUniformLocation(prog, "uCrimson"),
      uCrimsonDeep: gl.getUniformLocation(prog, "uCrimsonDeep"),
      uEmber: gl.getUniformLocation(prog, "uEmber"),
      uCrimsonAmt: gl.getUniformLocation(prog, "uCrimsonAmt"),
      uEmberAmt: gl.getUniformLocation(prog, "uEmberAmt"),
      uImgCx: gl.getUniformLocation(prog, "uImgCx"),
      uImgCy: gl.getUniformLocation(prog, "uImgCy"),
      uImgScaleY: gl.getUniformLocation(prog, "uImgScaleY"),
      uMirrorX: gl.getUniformLocation(prog, "uMirrorX"),
      uOpacity: gl.getUniformLocation(prog, "uOpacity"),
      uLodBias: gl.getUniformLocation(prog, "uLodBias"),
      uTime: gl.getUniformLocation(prog, "uTime"),
    };

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    // uv v = 0 must be the artwork's TOP row (screen-style, y down) so the
    // sampling, mirror and tilt all agree and the orbit stays rigid
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);

    const ink = hexToRgb(CONFIG.inkColor);
    const crimson = hexToRgb(CONFIG.crimsonColor);
    const crimsonDeep = hexToRgb(CONFIG.crimsonDeepColor);
    const ember = hexToRgb(CONFIG.crimsonEmberColor);
    gl.uniform1f(S.u.uSplitR, CONFIG.splitR);
    gl.uniform1f(S.u.uFeather, CONFIG.feather);
    gl.uniform1f(S.u.uWhite, CONFIG.whiteThreshold);
    gl.uniform1f(S.u.uBlack, CONFIG.blackPoint);
    gl.uniform3f(S.u.uInk, ink[0], ink[1], ink[2]);
    gl.uniform3f(S.u.uCrimson, crimson[0], crimson[1], crimson[2]);
    gl.uniform3f(S.u.uCrimsonDeep, crimsonDeep[0], crimsonDeep[1], crimsonDeep[2]);
    gl.uniform3f(S.u.uEmber, ember[0], ember[1], ember[2]);
    gl.uniform1f(S.u.uCrimsonAmt, CONFIG.crimsonIntensity);
    gl.uniform1f(S.u.uEmberAmt, CONFIG.crimsonEmberGlow);
    gl.uniform1f(S.u.uImgCx, CONFIG.imgCenterX);
    gl.uniform1f(S.u.uImgCy, CONFIG.imgCenterY);
    gl.uniform1f(S.u.uImgScaleY, IMG_SCALE_Y);
    gl.uniform1f(S.u.uMirrorX, CONFIG.mirror ? -1.0 : 1.0);
    gl.uniform1f(S.u.uOpacity, 1.0);
    gl.uniform1f(S.u.uLodBias, -0.5);

    loadTexture(gl);
    S.webgl = true;
    initFluid();
    return true;
  }

  function loadTexture(gl) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    // 1×1 white placeholder until the artwork arrives
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    S.tex = tex;

    const upload = (img) => {
      if (!S.gl || S.tex !== tex) return;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      // mipmaps tame minification aliasing (worst on mobile portrait);
      // the shader trims them with a negative LOD bias to stay crisp
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.generateMipmap(gl.TEXTURE_2D);
      // Anisotropic filtering keeps the rotated disc razor-sharp through
      // every orbital angle (plain trilinear visibly softens mid-rotation).
      const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
      if (aniso) {
        const maxA = gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT);
        gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(16, maxA));
      }
      S.imageReady = true;
    };

    // instant path after a client-side page swap
    if (artworkCache.img && artworkCache.img.complete && artworkCache.img.naturalWidth) {
      upload(artworkCache.img);
      return;
    }

    const load = (src, onFail) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => {
        artworkCache.img = img;
        upload(img);
      };
      img.onerror = onFail;
      img.src = src;
    };

    load(CONFIG.imageUrl, () => {
      console.warn("[HeroVortex] WebP unavailable; falling back to the PNG artwork");
      load(CONFIG.imageFallbackUrl, () => {
        console.warn("[HeroVortex] artwork failed to load; using CSS fallback");
        enableFallback();
      });
    });
  }

  function destroyWebGL() {
    const gl = S.gl;
    if (!gl) return;
    if (S.tex) gl.deleteTexture(S.tex);
    if (S.program) gl.deleteProgram(S.program);
    destroyFluid(gl);
    S.gl = null;
    S.tex = null;
    S.program = null;
    S.webgl = false;
  }

  /* ================= Navier-Stokes cosmic dust (WebGL2) ============== *
   * Lean GPU fluid solver ported from PavelDoGreat's WebGL-Fluid-Simulation
   * (MIT): advection, divergence, 12 Jacobi pressure iterations, gradient
   * subtraction, curl + vorticity confinement, autonomous emitters only.
   * Custom passes: tilted Keplerian gravity sink into the black hole and a
   * core drain that swallows the dye; Beer-Lambert ink composite on paper. */

  const FLUID_VERT_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPosition;
out vec2 vUv;
out vec2 vL;
out vec2 vR;
out vec2 vT;
out vec2 vB;
uniform vec2 texelSize;
void main() {
  vUv = aPosition * 0.5 + 0.5;
  vL = vUv - vec2(texelSize.x, 0.0);
  vR = vUv + vec2(texelSize.x, 0.0);
  vT = vUv + vec2(0.0, texelSize.y);
  vB = vUv - vec2(0.0, texelSize.y);
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

  const FLUID_COPY_FRAG = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uTexture;
uniform float uValue;
out vec4 fragColor;
void main() { fragColor = texture(uTexture, vUv) * uValue; }`;

  const FLUID_CLEAR_FRAG = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uTexture;
uniform float uValue;
out vec4 fragColor;
void main() { fragColor = texture(uTexture, vUv) * uValue; }`;

  const FLUID_SPLAT_FRAG = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uTarget;
uniform float uAspect;
uniform vec3 uColor;
uniform vec2 uPoint;
uniform float uRadius;
out vec4 fragColor;
void main() {
  vec2 p = vUv - uPoint;
  p.x *= uAspect;
  vec3 splat = exp(-dot(p, p) / uRadius) * uColor;
  vec3 base = texture(uTarget, vUv).xyz;
  fragColor = vec4(base + splat, 1.0);
}`;

  const FLUID_ADVECT_FRAG = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uVelocity;
uniform sampler2D uSource;
uniform float uDt;
uniform float uDissipation;
out vec4 fragColor;
void main() {
  vec2 coord = vUv - uDt * texture(uVelocity, vUv).xy;
  vec4 result = texture(uSource, coord);
  float decay = 1.0 + uDissipation * uDt;
  fragColor = result / decay;
}`;

  const FLUID_DIV_FRAG = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
in vec2 vL;
in vec2 vR;
in vec2 vT;
in vec2 vB;
uniform sampler2D uVelocity;
out vec4 fragColor;
void main() {
  float L = texture(uVelocity, vL).x;
  float R = texture(uVelocity, vR).x;
  float T = texture(uVelocity, vT).y;
  float B = texture(uVelocity, vB).y;
  vec2 C = texture(uVelocity, vUv).xy;
  if (vL.x < 0.0) L = -C.x;
  if (vR.x > 1.0) R = -C.x;
  if (vT.y > 1.0) T = -C.y;
  if (vB.y < 0.0) B = -C.y;
  fragColor = vec4(0.5 * (R - L + T - B), 0.0, 0.0, 1.0);
}`;

  const FLUID_CURL_FRAG = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
in vec2 vL;
in vec2 vR;
in vec2 vT;
in vec2 vB;
uniform sampler2D uVelocity;
out vec4 fragColor;
void main() {
  float L = texture(uVelocity, vL).y;
  float R = texture(uVelocity, vR).y;
  float T = texture(uVelocity, vT).x;
  float B = texture(uVelocity, vB).x;
  fragColor = vec4(0.5 * (R - L - T + B), 0.0, 0.0, 1.0);
}`;

  const FLUID_VORT_FRAG = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
in vec2 vL;
in vec2 vR;
in vec2 vT;
in vec2 vB;
uniform sampler2D uVelocity;
uniform sampler2D uCurl;
uniform float uCurlStrength;
uniform float uDt;
out vec4 fragColor;
void main() {
  float L = texture(uCurl, vL).x;
  float R = texture(uCurl, vR).x;
  float T = texture(uCurl, vT).x;
  float B = texture(uCurl, vB).x;
  float C = texture(uCurl, vUv).x;
  vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
  force /= length(force) + 0.0001;
  force *= uCurlStrength * C;
  force.y *= -1.0;
  vec2 velocity = texture(uVelocity, vUv).xy + force * uDt;
  fragColor = vec4(clamp(velocity, -1000.0, 1000.0), 0.0, 1.0);
}`;

  const FLUID_PRESSURE_FRAG = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
in vec2 vL;
in vec2 vR;
in vec2 vT;
in vec2 vB;
uniform sampler2D uPressure;
uniform sampler2D uDivergence;
out vec4 fragColor;
void main() {
  float L = texture(uPressure, vL).x;
  float R = texture(uPressure, vR).x;
  float T = texture(uPressure, vT).x;
  float B = texture(uPressure, vB).x;
  float divergence = texture(uDivergence, vUv).x;
  fragColor = vec4((L + R + B + T - divergence) * 0.25, 0.0, 0.0, 1.0);
}`;

  const FLUID_GRAD_FRAG = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
in vec2 vL;
in vec2 vR;
in vec2 vT;
in vec2 vB;
uniform sampler2D uPressure;
uniform sampler2D uVelocity;
out vec4 fragColor;
void main() {
  float L = texture(uPressure, vL).x;
  float R = texture(uPressure, vR).x;
  float T = texture(uPressure, vT).x;
  float B = texture(uPressure, vB).x;
  vec2 velocity = texture(uVelocity, vUv).xy - vec2(R - L, T - B);
  fragColor = vec4(velocity, 0.0, 1.0);
}`;

  const FLUID_GRAVITY_FRAG = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uVelocity;
uniform vec2 uCenter;
uniform float uAspect;
uniform float uTilt;
uniform float uSquash;
uniform float uPull;
uniform float uSwirl;
uniform float uDt;
out vec4 fragColor;
void main() {
  vec2 vel = texture(uVelocity, vUv).xy;
  vec2 d = vUv - uCenter;
  vec2 pe = vec2(d.x * uAspect, d.y);
  float c = cos(uTilt);
  float s = sin(uTilt);
  vec2 q = vec2(c * pe.x + s * pe.y, -s * pe.x + c * pe.y);
  vec2 qd = vec2(q.x, q.y / uSquash);
  float r = length(qd);
  float near = exp(-r * r * 1.1);
  float pull = uPull * (0.22 + 1.5 * near);
  float swirl = uSwirl * (0.28 + 1.7 * (1.0 - smoothstep(0.12, 0.85, r)));
  vec2 dir = d / (length(d) + 0.0001);
  vec2 tang = vec2(dir.y, -dir.x);
  vel += (-dir * pull + tang * swirl) * uDt;
  fragColor = vec4(clamp(vel, -4.0, 4.0), 0.0, 1.0);
}`;

  const FLUID_DRAIN_FRAG = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uDye;
uniform vec2 uCenter;
uniform float uAspect;
uniform float uCoreR;
uniform float uDrain;
out vec4 fragColor;
void main() {
  float d = length(vec2((vUv.x - uCenter.x) * uAspect, vUv.y - uCenter.y));
  float k = smoothstep(uCoreR * 0.35, uCoreR, d);
  vec4 dye = texture(uDye, vUv);
  fragColor = vec4(dye.rgb * mix(uDrain, 1.0, k), 1.0);
}`;

  const FLUID_DISPLAY_FRAG = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uDye;
uniform vec2 uTexelSize;
uniform vec3 uFar;
uniform vec3 uMid;
uniform vec3 uDeep;
uniform vec3 uEmber;
uniform float uOpacity;
out vec4 outColor;
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
void main() {
  float d = texture(uDye, vUv).r;
  if (d < 0.003) { outColor = vec4(0.0); return; }
  float l = texture(uDye, vUv - vec2(uTexelSize.x, 0.0)).r;
  float r = texture(uDye, vUv + vec2(uTexelSize.x, 0.0)).r;
  float t = texture(uDye, vUv + vec2(0.0, uTexelSize.y)).r;
  float b = texture(uDye, vUv - vec2(0.0, uTexelSize.y)).r;
  float edge = length(vec2(r - l, t - b));
  // Beer-Lambert absorption: optical depth from dye density
  float a = 1.0 - exp(-d * 1.0);
  vec3 tint = mix(uFar, uMid, smoothstep(0.05, 0.5, d));
  tint = mix(tint, uDeep, smoothstep(0.55, 1.4, d));
  // watercolor edge pooling: darker pigment rims where the gradient is sharp
  float pool = clamp(edge * 2.2, 0.0, 0.72);
  tint = mix(tint, tint * vec3(0.58, 0.42, 0.5), pool);
  // whisper-thin ember streaks on the densest hot cores
  float ember = smoothstep(1.1, 1.9, d) * smoothstep(0.55, 0.95, edge * 4.0);
  tint = mix(tint, uEmber, clamp(ember, 0.0, 0.55));
  // subtle static paper grain
  a *= 0.78 + 0.42 * hash21(floor(gl_FragCoord.xy * 0.7));
  a = clamp(a, 0.0, 1.0) * uOpacity;
  outColor = vec4(tint * a, a);
}`;

  function initFluid() {
    const gl = S.gl;
    if (!gl) return;
    const floatOK =
      !!gl.getExtension("EXT_color_buffer_float") || !!gl.getExtension("EXT_color_buffer_half_float");
    if (!floatOK) {
      console.warn("[HeroVortex] float render targets unavailable; fluid dust disabled");
      return;
    }
    const mkProg = (fsSrc) => {
      const vs = compile(gl, gl.VERTEX_SHADER, FLUID_VERT_SRC);
      const fs = compile(gl, gl.FRAGMENT_SHADER, fsSrc);
      if (!vs || !fs) return null;
      const p = gl.createProgram();
      gl.attachShader(p, vs);
      gl.attachShader(p, fs);
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        console.warn("[HeroVortex] fluid link:", gl.getProgramInfoLog(p));
        return null;
      }
      return p;
    };
    const progs = {
      splat: mkProg(FLUID_SPLAT_FRAG),
      advect: mkProg(FLUID_ADVECT_FRAG),
      divergence: mkProg(FLUID_DIV_FRAG),
      curl: mkProg(FLUID_CURL_FRAG),
      vorticity: mkProg(FLUID_VORT_FRAG),
      pressure: mkProg(FLUID_PRESSURE_FRAG),
      grad: mkProg(FLUID_GRAD_FRAG),
      gravity: mkProg(FLUID_GRAVITY_FRAG),
      drain: mkProg(FLUID_DRAIN_FRAG),
      clear: mkProg(FLUID_CLEAR_FRAG),
      display: mkProg(FLUID_DISPLAY_FRAG),
    };
    for (const k in progs) if (!progs[k]) return;

    const U = (p, names) => {
      const o = {};
      for (const n of names) o[n] = gl.getUniformLocation(p, n);
      return o;
    };
    const u = {
      splat: U(progs.splat, ["uTarget", "uAspect", "uColor", "uPoint", "uRadius"]),
      advect: U(progs.advect, ["uVelocity", "uSource", "uDt", "uDissipation"]),
      divergence: U(progs.divergence, ["uVelocity"]),
      curl: U(progs.curl, ["uVelocity"]),
      vorticity: U(progs.vorticity, ["uVelocity", "uCurl", "uCurlStrength", "uDt"]),
      pressure: U(progs.pressure, ["uPressure", "uDivergence"]),
      grad: U(progs.grad, ["uPressure", "uVelocity"]),
      gravity: U(progs.gravity, ["uVelocity", "uCenter", "uAspect", "uTilt", "uSquash", "uPull", "uSwirl", "uDt"]),
      drain: U(progs.drain, ["uDye", "uCenter", "uAspect", "uCoreR", "uDrain"]),
      clear: U(progs.clear, ["uTexture", "uValue"]),
      display: U(progs.display, ["uDye", "uTexelSize", "uFar", "uMid", "uDeep", "uEmber", "uOpacity"]),
    };

    // fullscreen quad VAO
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    const simRes = S.isMobile ? 80 : 112;
    const dyeRes = S.isMobile ? 224 : 384;
    const ext = gl.getExtension("EXT_color_buffer_float") ? gl : gl;
    const texType = gl.HALF_FLOAT;
    const rgba16 = gl.RGBA16F;
    const r16 = gl.R16F;

    const createFBO = (w, h, internalFormat, format, type, filter) => {
      const tex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, w, h, 0, format, type, null);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        console.warn("[HeroVortex] fluid FBO incomplete");
      }
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return { tex, fbo, w, h, texelX: 1 / w, texelY: 1 / h };
    };
    const createDouble = (w, h, internalFormat, format, type, filter) => {
      let a = createFBO(w, h, internalFormat, format, type, filter);
      let b = createFBO(w, h, internalFormat, format, type, filter);
      return {
        w, h, texelX: 1 / w, texelY: 1 / h,
        get read() { return a; },
        get write() { return b; },
        swap() { const t = a; a = b; b = t; },
      };
    };

    const filter = gl.LINEAR;
    const velocity = createDouble(simRes, simRes, rgba16, gl.RGBA, texType, filter);
    const dye = createDouble(dyeRes, dyeRes, rgba16, gl.RGBA, texType, filter);
    const divergence = createFBO(simRes, simRes, r16, gl.RED, texType, gl.NEAREST);
    const curl = createFBO(simRes, simRes, r16, gl.RED, texType, gl.NEAREST);
    const pressure = createDouble(simRes, simRes, r16, gl.RED, texType, gl.NEAREST);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindVertexArray(null);

    S.fluid = {
      progs, u, vao, velocity, dye, divergence, curl, pressure,
      simRes, dyeRes,
      emitters: [],
      nextRandom: -2,
      time: 0,
    };

    // pre-warm so the logo stream is already gracefully flowing on frame 1
    const L = currentLayout();
    prewarmFluid(L, S.isMobile ? 34 : 54);
  }

  function destroyFluid(gl) {
    const f = S.fluid;
    if (!f) return;
    const kill = (fbo) => {
      if (!fbo) return;
      if (fbo.tex) gl.deleteTexture(fbo.tex);
      if (fbo.fbo) gl.deleteFramebuffer(fbo.fbo);
    };
    const killDouble = (d) => { if (!d) return; kill(d.read); kill(d.write); };
    killDouble(f.velocity);
    killDouble(f.dye);
    kill(f.divergence);
    kill(f.curl);
    killDouble(f.pressure);
    for (const k in f.progs) if (f.progs[k]) gl.deleteProgram(f.progs[k]);
    if (f.vao) gl.deleteVertexArray(f.vao);
    S.fluid = null;
  }

  function fluidBlit(target, w, h) {
    const gl = S.gl;
    if (target) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
      gl.viewport(0, 0, target.w || w, target.h || h);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, glCanvas.width, glCanvas.height);
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function fluidCenter(L) {
    return [L.cx / S.width, 1 - L.cy / S.height];
  }

  function emitSplat(px, py, vx, vy, dyeAmt, radius) {
    radius = radius || 0.0012;
    const f = S.fluid;
    const gl = S.gl;
    const u = f.u;
    const aspect = S.width / S.height;
    const sx = px / S.width;
    const sy = 1 - py / S.height;
    gl.useProgram(f.progs.splat);
    gl.uniform1f(u.splat.uAspect, aspect);
    gl.uniform2f(u.splat.uPoint, sx, sy);
    // velocity splat
    gl.uniform1f(u.splat.uRadius, radius);
    gl.uniform3f(u.splat.uColor, vx, -vy, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, f.velocity.read.tex);
    gl.uniform1i(u.splat.uTarget, 0);
    fluidBlit(f.velocity.write);
    f.velocity.swap();
    // dye splat (scalar density in R)
    gl.uniform1f(u.splat.uRadius, radius * 1.5);
    gl.uniform3f(u.splat.uColor, dyeAmt, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, f.dye.read.tex);
    fluidBlit(f.dye.write);
    f.dye.swap();
  }

  function bez3(p0, p1, p2, p3, t) {
    const u = 1 - t;
    const a = u * u * u;
    const b = 3 * u * u * t;
    const c = 3 * u * t * t;
    const d = t * t * t;
    return [
      a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0],
      a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1],
    ];
  }

  function fluidEmitters(dt, L, tNow) {
    const f = S.fluid;
    const cx = L.cx;
    const cy = L.cy;

    // ---- primary brush: slowly sweeps logo -> curve -> into the core ----
    const dur = S.isMobile ? 11.0 : 13.5;
    const cyc = tNow + 16.0;
    const p = (((cyc % dur) + dur) % dur) / dur;
    {
      const P0 = [
        S.width * 0.085 + 16 * Math.sin(tNow * 0.21),
        S.height * 0.1 + 9 * Math.sin(tNow * 0.33 + 1.0),
      ];
      const P1 = [S.width * 0.075, S.height * 0.37];
      const P2 = [S.width * 0.27 + 24 * Math.sin(tNow * 0.27), S.height * 0.48];
      const P3 = [cx, cy];
      const pt = bez3(P0, P1, P2, P3, p);
      const pt2 = bez3(P0, P1, P2, P3, Math.min(1, p + 0.012));
      let tx = pt2[0] - pt[0];
      let ty = pt2[1] - pt[1];
      const tl = Math.hypot(tx, ty) || 1;
      tx /= tl;
      ty /= tl;
      const me =
        Math.sin(tNow * 0.8 + p * 7.0) * 10 + Math.sin(tNow * 0.43 + p * 13.0) * 5;
      const sx = pt[0] - ty * me;
      const sy = pt[1] + tx * me;
      const env =
        smoothstep(clamp(p / 0.05, 0, 1)) * (1 - smoothstep(clamp((p - 0.96) / 0.04, 0, 1)));
      const rad = S.isMobile ? 0.0013 : 0.00095;
      emitSplat(
        sx,
        sy,
        tx * 0.18 * dt * 4.0,
        ty * 0.18 * dt * 4.0,
        1.45 * dt * 2.3 * env,
        rad
      );
      // scattered cosmic dust droplets peeling off the stream
      if (Math.random() < 0.55) {
        const off = (Math.random() - 0.5) * 78;
        emitSplat(
          sx - ty * off,
          sy + tx * off,
          0,
          0,
          0.42 * dt * 2.3 * env * Math.random(),
          rad * 0.42
        );
      }
    }

    // ---- random perimeter brushes: random curve -> into the core ------
    const maxRand = S.isMobile ? 1 : 2;
    f.emitters = f.emitters.filter((e) => tNow - e.born < e.dur);
    if (f.emitters.length < maxRand && tNow >= f.nextRandom) {
      const side = Math.floor(Math.random() * 4);
      let px;
      let py;
      if (side === 0) {
        px = S.width * (0.1 + Math.random() * 0.8);
        py = S.height * 0.02;
      } else if (side === 1) {
        px = S.width * 0.98;
        py = S.height * (0.12 + Math.random() * 0.76);
      } else if (side === 2) {
        px = S.width * (0.1 + Math.random() * 0.8);
        py = S.height * 0.97;
      } else {
        px = S.width * 0.02;
        py = S.height * (0.14 + Math.random() * 0.72);
      }
      const dx = cx - px;
      const dy = cy - py;
      const dl = Math.hypot(dx, dy) || 1;
      const nx = -dy / dl;
      const ny = dx / dl;
      const bend = (Math.random() - 0.5) * 0.8 * dl;
      f.emitters.push({
        P0: [px, py],
        P1: [
          px + dx * 0.33 + nx * bend * 0.6,
          py + dy * 0.33 + ny * bend * 0.6,
        ],
        P2: [
          px + dx * 0.68 - nx * bend * 0.4 + (Math.random() - 0.5) * 70,
          py + dy * 0.68 - ny * bend * 0.4 + (Math.random() - 0.5) * 45,
        ],
        P3: [cx, cy],
        born: tNow,
        dur: 8 + Math.random() * 6,
        wob: Math.random() * 100,
        rad: (S.isMobile ? 0.00125 : 0.0008) * (0.8 + Math.random() * 0.5),
        strength: 0.62 + Math.random() * 0.38,
      });
      f.nextRandom = tNow + 1.4 + Math.random() * 2.6;
    }
    for (const e of f.emitters) {
      const age = tNow - e.born;
      const p2 = clamp(age / e.dur, 0, 1);
      const env =
        smoothstep(clamp(p2 / 0.06, 0, 1)) *
        (1 - smoothstep(clamp((p2 - 0.93) / 0.07, 0, 1)));
      if (env <= 0.02) continue;
      const pt = bez3(e.P0, e.P1, e.P2, e.P3, p2);
      const pt2 = bez3(e.P0, e.P1, e.P2, e.P3, Math.min(1, p2 + 0.015));
      let tx = pt2[0] - pt[0];
      let ty = pt2[1] - pt[1];
      const tl = Math.hypot(tx, ty) || 1;
      tx /= tl;
      ty /= tl;
      const me = Math.sin(tNow * 0.7 + e.wob + p2 * 8) * 22 * Math.sin(Math.PI * p2);
      const sx = pt[0] - ty * me;
      const sy = pt[1] + tx * me;
      emitSplat(
        sx,
        sy,
        tx * 0.17 * dt * 4.0,
        ty * 0.17 * dt * 4.0,
        0.95 * dt * 2.3 * env * e.strength,
        e.rad
      );
      if (Math.random() < 0.45) {
        const off = (Math.random() - 0.5) * 64;
        emitSplat(
          sx - ty * off,
          sy + tx * off,
          0,
          0,
          0.36 * dt * 2.3 * env * e.strength * Math.random(),
          e.rad * 0.42
        );
      }
    }
  }

  function fluidStep(dt, L, tNow) {
    const f = S.fluid;
    const gl = S.gl;
    if (!f) return;
    const u = f.u;
    gl.bindVertexArray(f.vao);
    gl.disable(gl.BLEND);

    // emitters push velocity + dye into the field
    fluidEmitters(dt, L, tNow);

    const texel = (target) => {
      gl.uniform2f(gl.getUniformLocation(f.progs.curl, "texelSize"), f.simRes ? target : 1, 1);
    };
    void texel;

    const setTexel = (prog, t) => {
      gl.useProgram(prog);
      gl.uniform2f(gl.getUniformLocation(prog, "texelSize"), t.texelX, t.texelY);
    };
    const bindPair = (prog, a, b) => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, a.tex);
      gl.uniform1i(gl.getUniformLocation(prog, a === b ? "uTarget" : "uVelocity"), 0);
    };
    const bindTex = (prog, name, unit, tex) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex.tex);
      gl.uniform1i(gl.getUniformLocation(prog, name), unit);
    };

    // gravity sink (Keplerian pull + swirl into the tilted hole)
    {
      const p = f.progs.gravity;
      setTexel(p, f.velocity.read);
      bindTex(p, "uVelocity", 0, f.velocity.read);
      const c = fluidCenter(L);
      gl.uniform2f(u.gravity.uCenter, c[0], c[1]);
      gl.uniform1f(u.gravity.uAspect, S.width / S.height);
      gl.uniform1f(u.gravity.uTilt, L.tiltRad);
      gl.uniform1f(u.gravity.uSquash, L.squash);
      gl.uniform1f(u.gravity.uPull, 0.5);
      gl.uniform1f(u.gravity.uSwirl, 0.55);
      gl.uniform1f(u.gravity.uDt, dt);
      fluidBlit(f.velocity.write);
      f.velocity.swap();
    }

    // curl
    {
      const p = f.progs.curl;
      setTexel(p, f.velocity.read);
      bindTex(p, "uVelocity", 0, f.velocity.read);
      fluidBlit(f.curl);
    }
    // vorticity confinement
    {
      const p = f.progs.vorticity;
      setTexel(p, f.velocity.read);
      bindTex(p, "uVelocity", 0, f.velocity.read);
      bindTex(p, "uCurl", 1, f.curl);
      gl.uniform1f(u.vorticity.uCurlStrength, 22.0);
      gl.uniform1f(u.vorticity.uDt, dt);
      fluidBlit(f.velocity.write);
      f.velocity.swap();
    }
    // divergence
    {
      const p = f.progs.divergence;
      setTexel(p, f.velocity.read);
      bindTex(p, "uVelocity", 0, f.velocity.read);
      fluidBlit(f.divergence);
    }
    // clear pressure (attenuate)
    {
      const p = f.progs.clear;
      setTexel(p, f.pressure.read);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, f.pressure.read.tex);
      gl.uniform1i(u.clear.uTexture, 0);
      gl.uniform1f(u.clear.uValue, 0.8);
      fluidBlit(f.pressure.write);
      f.pressure.swap();
    }
    // pressure Jacobi iterations
    {
      const p = f.progs.pressure;
      for (let i = 0; i < 9; i++) {
        setTexel(p, f.pressure.read);
        bindTex(p, "uPressure", 0, f.pressure.read);
        bindTex(p, "uDivergence", 1, f.divergence);
        fluidBlit(f.pressure.write);
        f.pressure.swap();
      }
    }
    // gradient subtract
    {
      const p = f.progs.grad;
      setTexel(p, f.velocity.read);
      bindTex(p, "uPressure", 0, f.pressure.read);
      bindTex(p, "uVelocity", 1, f.velocity.read);
      fluidBlit(f.velocity.write);
      f.velocity.swap();
    }
    // advect velocity
    {
      const p = f.progs.advect;
      setTexel(p, f.velocity.read);
      bindTex(p, "uVelocity", 0, f.velocity.read);
      bindTex(p, "uSource", 1, f.velocity.read);
      gl.uniform1f(u.advect.uDt, dt);
      gl.uniform1f(u.advect.uDissipation, 0.32);
      fluidBlit(f.velocity.write);
      f.velocity.swap();
    }
    // drain velocity inside the core so the inflow can converge freely
    {
      const p = f.progs.drain;
      setTexel(p, f.velocity.read);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, f.velocity.read.tex);
      gl.uniform1i(u.drain.uDye, 0);
      const c = fluidCenter(L);
      gl.uniform2f(u.drain.uCenter, c[0], c[1]);
      gl.uniform1f(u.drain.uAspect, S.width / S.height);
      gl.uniform1f(u.drain.uCoreR, (L.discScalePx * 0.3) / S.height);
      gl.uniform1f(u.drain.uDrain, 0.02);
      fluidBlit(f.velocity.write);
      f.velocity.swap();
    }
    // advect dye
    {
      const p = f.progs.advect;
      setTexel(p, f.dye.read);
      bindTex(p, "uVelocity", 0, f.velocity.read);
      bindTex(p, "uSource", 1, f.dye.read);
      gl.uniform1f(u.advect.uDt, dt);
      gl.uniform1f(u.advect.uDissipation, S.isMobile ? 0.36 : 0.3);
      fluidBlit(f.dye.write);
      f.dye.swap();
    }
    // drain dye inside the tilted event-horizon core
    {
      const p = f.progs.drain;
      setTexel(p, f.dye.read);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, f.dye.read.tex);
      gl.uniform1i(u.drain.uDye, 0);
      const c = fluidCenter(L);
      gl.uniform2f(u.drain.uCenter, c[0], c[1]);
      gl.uniform1f(u.drain.uAspect, S.width / S.height);
      gl.uniform1f(u.drain.uCoreR, (L.discScalePx * 0.3) / S.height);
      gl.uniform1f(u.drain.uDrain, 0.02);
      fluidBlit(f.dye.write);
      f.dye.swap();
    }

    gl.bindVertexArray(null);
  }

  function fluidRender(scale) {
    const f = S.fluid;
    const gl = S.gl;
    if (!f) return;
    const u = f.u;
    gl.bindVertexArray(f.vao);
    gl.useProgram(f.progs.display);
    gl.uniform2f(gl.getUniformLocation(f.progs.display, "texelSize"), f.dye.texelX, f.dye.texelY);
    const far = [0.91, 0.42, 0.42];
    const mid = [0.851, 0.137, 0.137];
    const deep = [0.561, 0.071, 0.106];
    const ember = [1.0, 0.47, 0.32];
    gl.uniform3f(u.display.uFar, far[0], far[1], far[2]);
    gl.uniform3f(u.display.uMid, mid[0], mid[1], mid[2]);
    gl.uniform3f(u.display.uDeep, deep[0], deep[1], deep[2]);
    gl.uniform3f(u.display.uEmber, ember[0], ember[1], ember[2]);
    gl.uniform1f(u.display.uOpacity, CONFIG.inflowOpacity * (S.isMobile ? 0.62 : 1) * (scale == null ? 1 : scale));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, f.dye.read.tex);
    gl.uniform1i(u.display.uDye, 0);
    fluidBlit(null);
    gl.bindVertexArray(null);
  }

  function prewarmFluid(L, ticks) {
    const f = S.fluid;
    if (!f) return;
    const dt = 1 / 60;
    for (let i = 0; i < ticks; i++) {
      fluidStep(dt, L, -((ticks - i) * dt) + 0.02);
    }
  }

  function enableFallback() {
    if (S.fallbackImg) return;
    destroyWebGL();
    glCanvas.style.display = "none";

    const img = document.createElement("img");
    img.alt = "";
    img.setAttribute("aria-hidden", "true");
    img.src = CONFIG.imageUrl;
    img.onerror = () => {
      img.onerror = null;
      img.src = CONFIG.imageFallbackUrl;
    };
    const mirrorCss = CONFIG.mirror ? "scaleX(-1) " : "";
    img.style.cssText = [
      "position:absolute",
      "left:50%",
      "top:52%",
      "width:" + Math.round(CONFIG.discScale * 100) + "%",
      "max-width:none",
      "height:auto",
      "transform:translate(-50%,-50%) " + mirrorCss,
      "transform-origin:center",
      "pointer-events:none",
      "z-index:0",
      "mix-blend-mode:multiply",
      "opacity:.92",
      "-webkit-mask-image:radial-gradient(ellipse 52% 30% at 49.3% 51.3%, #000 0%, #000 42%, rgba(0,0,0,.55) 62%, transparent 82%)",
      "mask-image:radial-gradient(ellipse 52% 30% at 49.3% 51.3%, #000 0%, #000 42%, rgba(0,0,0,.55) 62%, transparent 82%)",
    ].join(";");
    // soft crimson ambient glow so the static fallback keeps the palette
    const glow = document.createElement("div");
    glow.setAttribute("aria-hidden", "true");
    glow.style.cssText = [
      "position:absolute",
      "left:50%",
      "top:" + ((S.autoY / Math.max(1, S.height)) * 100).toFixed(1) + "%",
      "width:64%",
      "height:34%",
      "transform:translate(-50%,-50%)",
      "pointer-events:none",
      "z-index:0",
      "border-radius:50%",
      "mix-blend-mode:multiply",
      "background:radial-gradient(ellipse at center, rgba(217,35,35,.18), rgba(217,35,35,.05) 45%, rgba(217,35,35,0) 72%)",
    ].join(";");
    hero.appendChild(glow);
    S.fallbackGlow = glow;

    hero.appendChild(img);
    S.fallbackImg = img;
    startLoop();
  }

  function updateFallback() {
    const img = S.fallbackImg;
    if (!img) return;
    const scale = 1 + 0.012 * Math.sin(S.time * 0.7);
    const mirrorCss = CONFIG.mirror ? "scaleX(-1) " : "";
    img.style.transform =
      "translate(-50%,-50%) " + mirrorCss + "scale(" + scale.toFixed(4) + ")";
  }

  /* ----------------------------- measuring ----------------------------- */

  function relRect(el) {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    const hr = hero.getBoundingClientRect();
    return { x: r.left - hr.left, y: r.top - hr.top, w: r.width, h: r.height };
  }

  function measure() {
    const rect = hero.getBoundingClientRect();
    S.width = Math.max(320, Math.round(rect.width));
    S.height = Math.max(420, Math.round(rect.height));
    S.isMobile = S.width < 768;
    S.dpr = Math.min(window.devicePixelRatio || 1, 2);

    glCanvas.width = Math.round(S.width * S.dpr);
    glCanvas.height = Math.round(S.height * S.dpr);
    glCanvas.style.width = S.width + "px";
    glCanvas.style.height = S.height + "px";
    if (overlay) {
      overlay.width = Math.round(S.width * S.dpr);
      overlay.height = Math.round(S.height * S.dpr);
      overlay.style.width = S.width + "px";
      overlay.style.height = S.height + "px";
    }
    if (octx) octx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
    if (S.gl) S.gl.viewport(0, 0, glCanvas.width, glCanvas.height);

    // auto vertical center: midpoint of the open gap between the bold
    // headline and the monospace paragraph
    const heading = hero.querySelector(".hero-heading");
    const para = hero.querySelector(".content p, p.font-mono, p");
    const hr = relRect(heading);
    const pr = relRect(para);
    const offset = S.isMobile ? CONFIG.mobileOffsetY : CONFIG.offsetY;
    if (hr && pr && pr.y > hr.y) {
      S.autoY = (hr.y + hr.h + pr.y) * 0.5 + offset;
    } else {
      S.autoY = S.height * 0.5 + offset;
    }

    // exclusion zones for the 2D specks + readability veil anchors
    const zones = [];
    const addZone = (el, padX, padY) => {
      const r = relRect(el);
      if (!r) return null;
      zones.push({ x: r.x - padX, y: r.y - padY, w: r.w + padX * 2, h: r.h + padY * 2 });
      return r;
    };
    const nav = document.querySelector("nav");
    if (nav) addZone(nav, 16, 8);
    addZone(heading, 10, 6);
    const paraR = addZone(para, 18, 12);
    const cta = hero.querySelector(".squircle-bg");
    const ctaR = addZone(cta, 20, 14);
    const small = hero.querySelector("small");
    addZone(small, 12, 8);
    S.zones = zones;

    const veilRects = [];
    if (paraR) veilRects.push({ r: paraR, sx: 1.22, sy: 2.3 });
    if (ctaR) veilRects.push({ r: ctaR, sx: 1.8, sy: 3.2 });
    S.paraZones = veilRects;
    renderVeil();

    // astrolabe compass anchor in the open left margin (zone-gated)
    S.chartAnchors = [
      {
        type: "ring",
        x: S.width * (S.isMobile ? 0.16 : 0.12),
        y: S.height * (S.isMobile ? 0.3 : 0.33),
        r: S.isMobile ? 18 : 28,
      },
    ];

    // large viewport changes (mobile ↔ desktop) respawn the 2D layer so
    // stars and dust are spread across the new hero box
    if (
      S.decorW &&
      (Math.abs(S.width - S.decorW) > S.width * 0.15 ||
        Math.abs(S.height - S.decorH) > S.height * 0.15)
    ) {
      buildDecor();
    }
  }

  function renderVeil() {
    if (!veil) return;
    veil.textContent = "";
    const strength = CONFIG.paragraphVeilStrength;
    const vc = hexToRgb(CONFIG.veilColor).map((c) => Math.round(c * 255));
    const veilRgb = "rgba(" + vc[0] + "," + vc[1] + "," + vc[2] + ",";
    for (let i = 0; i < S.paraZones.length; i++) {
      const { r, sx, sy } = S.paraZones[i];
      const w = r.w * sx + 90;
      const h = Math.min(r.h * sy + 60, 260);
      const cx = r.x + r.w / 2;
      const cy = r.y + r.h / 2;
      const d = document.createElement("div");
      d.setAttribute("aria-hidden", "true");
      d.style.cssText = [
        "position:absolute",
        "left:" + (cx - w / 2).toFixed(1) + "px",
        "top:" + (cy - h / 2).toFixed(1) + "px",
        "width:" + w.toFixed(1) + "px",
        "height:" + h.toFixed(1) + "px",
        "border-radius:50%",
        "pointer-events:none",
        "background:radial-gradient(closest-side, " + veilRgb + strength.toFixed(3) + ") 0%, " + veilRgb + (strength * 0.55).toFixed(3) + ") 52%, " + veilRgb + "0) 100%)",
      ].join(";");
      veil.appendChild(d);
    }
  }

  /* ----------------------------- 2D decor ------------------------------ */

  function inZone(x, y, pad) {
    for (let i = 0; i < S.zones.length; i++) {
      const z = S.zones[i];
      if (x > z.x - pad && x < z.x + z.w + pad && y > z.y - pad && y < z.y + z.h + pad) return true;
    }
    return false;
  }

  function zoneFade(x, y) {
    let f = 1;
    for (let i = 0; i < S.zones.length; i++) {
      const z = S.zones[i];
      const dx = Math.max(z.x - x, 0, x - (z.x + z.w));
      const dy = Math.max(z.y - y, 0, y - (z.y + z.h));
      const d = Math.hypot(dx, dy);
      const s = smoothstep(clamp(d / 34, 0, 1));
      if (s < f) f = s;
    }
    return f;
  }

  function discRadiusPx(x, y) {
    const disc = S.width * (S.isMobile ? CONFIG.mobileDiscScale : CONFIG.discScale) * 0.5;
    const cx = S.width * CONFIG.centerX;
    const cy = CONFIG.centerY >= 0 ? CONFIG.centerY * S.height : S.autoY;
    const tilt = (CONFIG.tiltDeg * Math.PI) / 180;
    const dx = x - cx;
    const dy = y - cy;
    const rX = Math.cos(tilt) * dx + Math.sin(tilt) * dy;
    const rY = -Math.sin(tilt) * dx + Math.cos(tilt) * dy;
    const q = Math.hypot(rX, rY / CONFIG.squashY);
    return q / disc;
  }

  /* ---------------- fine-art star atlas (14 sprites) ----------------- */

  const STAR_CELLS = [
    { col: 0, row: 0, weight: 0.045, scale: 1.26 }, // astrolabe compass
    { col: 1, row: 0, weight: 0.09, scale: 1.06 }, // 8-point stippled burst
    { col: 2, row: 0, weight: 0.13, scale: 0.95 }, // slender 4-point
    { col: 3, row: 0, weight: 0.05, scale: 1.16 }, // 12-point nova
    { col: 4, row: 0, weight: 0.05, scale: 1.22 }, // ringed planet
    { col: 0, row: 1, weight: 0.12, scale: 0.95 }, // 6-point sparkle
    { col: 1, row: 1, weight: 0.11, scale: 0.95 }, // 4-point diffraction
    { col: 2, row: 1, weight: 0.08, scale: 1.1 }, // 4-point broken ring
    { col: 3, row: 1, weight: 0.08, scale: 1.06 }, // twin binary cluster
    { col: 4, row: 1, weight: 0.07, scale: 1.14 }, // stippled ink nova
    { col: 0, row: 2, weight: 0.045, scale: 1.18 }, // hairline compass
    { col: 2, row: 2, weight: 0.08, scale: 0.92 }, // solid diamond
    { col: 3, row: 2, weight: 0.04, scale: 1.06 }, // needle asterisk
    { col: 4, row: 2, weight: 0.04, scale: 1.1 }, // vivid 8-point
  ];

  function ensureStarAtlas() {
    if (starAtlasCache.ready || starAtlasCache.loading) return;
    starAtlasCache.loading = true;
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      const bake = (tint) => {
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        const g = c.getContext("2d");
        g.drawImage(img, 0, 0);
        if (tint) {
          g.globalCompositeOperation = "source-in";
          g.fillStyle = tint;
          g.fillRect(0, 0, w, h);
        }
        // subtle stipple / film grain over every sprite
        g.globalCompositeOperation = "destination-out";
        const n = Math.round(w * h * 0.012);
        for (let i = 0; i < n; i++) {
          g.globalAlpha = 0.04 + Math.random() * 0.18;
          g.fillRect(Math.random() * w, Math.random() * h, 1, 1);
        }
        g.globalCompositeOperation = "source-over";
        g.globalAlpha = 1;
        return c;
      };
      starAtlasCache.crimson = bake(null);
      starAtlasCache.charcoal = bake("#1C1C1C");
      starAtlasCache.cellW = w / 5;
      starAtlasCache.cellH = h / 3;
      starAtlasCache.ready = true;
    };
    img.onerror = () => {
      starAtlasCache.loading = false;
    };
    img.src = CONFIG.starAtlasUrl;
  }

  function pickStarCell() {
    let t = rng();
    let acc = 0;
    for (let i = 0; i < STAR_CELLS.length; i++) {
      acc += STAR_CELLS[i].weight;
      if (t <= acc) return STAR_CELLS[i];
    }
    return STAR_CELLS[STAR_CELLS.length - 1];
  }

  function spacingOk(x, y, minDist, self) {
    for (let i = 0; i < S.stars.length; i++) {
      const o = S.stars[i];
      if (!o || o === self) continue;
      if (o.mode === "out") continue;
      if (Math.hypot(o.x - x, o.y - y) < minDist) return false;
    }
    return true;
  }

  function makeStar(first, self) {
    const cell = pickStarCell();
    const minDist = S.isMobile ? CONFIG.starMinSpacingMobile : CONFIG.starMinSpacing;
    let x = 0;
    let y = 0;
    let placed = false;
    for (let attempt = 0; attempt < 180; attempt++) {
      x = (0.03 + rng() * 0.94) * S.width;
      y = (0.075 + rng() * 0.865) * S.height;
      if (inZone(x, y, 24)) continue;
      if (discRadiusPx(x, y) < 0.62) continue;
      if (!spacingOk(x, y, minDist, self)) continue;
      placed = true;
      break;
    }
    if (!placed) {
      for (let attempt = 0; attempt < 60; attempt++) {
        x = (0.03 + rng() * 0.94) * S.width;
        y = (0.075 + rng() * 0.865) * S.height;
        if (!inZone(x, y, 16) && spacingOk(x, y, minDist * 0.6, self)) {
          placed = true;
          break;
        }
      }
    }
    const depth = rng() < 0.5 ? 0 : rng() < 0.6 ? 1 : 2;
    const kind = rng() < CONFIG.crimsonStarRatio ? "crimson" : "charcoal";
    const base = (S.isMobile ? 13 : 17) + rng() * (S.isMobile ? 23 : 30);
    const raw = base * (0.75 + 0.25 * cell.scale) * (depth === 0 ? 0.72 : depth === 2 ? 1.25 : 1);
    const size = Math.min(S.isMobile ? 48 : 62, raw);
    return {
      x,
      y,
      size,
      cell,
      kind,
      depth,
      maxAlpha: (0.62 + rng() * 0.36) * (depth === 0 ? 0.72 : 1),
      vx: (rng() - 0.5) * 4,
      vy: (rng() - 0.5) * 3,
      phase: rng() * MATH_TAU,
      twinkle: 0.4 + rng() * 1.0,
      mode: "delay",
      t: 0,
      delay: first ? rng() * 3.0 : 0.2 + rng() * 1.4,
      durIn: 0.6 + rng() * 1.1,
      durHold: 2.6 + rng() * 4.2,
      durOut: 0.6 + rng() * 1.1,
    };
  }

  function buildDecor() {
    S.decorW = S.width;
    S.decorH = S.height;
    const starCount = S.isMobile ? CONFIG.mobileStarCount : CONFIG.starCount;
    S.stars = [];
    S.constellations = [];
    for (let i = 0; i < starCount; i++) S.stars.push(makeStar(true, null));

    S.dust = [];
    for (let i = 0; i < CONFIG.dustCount; i++) {
      let x = 0;
      let y = 0;
      for (let attempt = 0; attempt < 40; attempt++) {
        const onSide = rng() < 0.56;
        if (onSide) {
          x = (rng() < 0.5 ? 0.02 + rng() * 0.15 : 0.83 + rng() * 0.15) * S.width;
          y = (0.05 + rng() * 0.9) * S.height;
        } else {
          x = (0.05 + rng() * 0.9) * S.width;
          y = (rng() < 0.5 ? 0.05 + rng() * 0.13 : 0.83 + rng() * 0.12) * S.height;
        }
        if (!inZone(x, y, 8)) break;
      }
      S.dust.push({
        x,
        y,
        size: 0.7 + rng() * 2.5,
        alpha: 0.1 + rng() * 0.26,
        vx: (rng() - 0.5) * 3.2,
        vy: (rng() - 0.5) * 2.6,
        phase: rng() * MATH_TAU,
        crimson: rng() < 0.26,
      });
    }

    S.glints = [];
    for (let i = 0; i < CONFIG.glintCount; i++) {
      S.glints.push({
        rNorm: 0.14 + rng() * 0.34,
        angle: rng() * MATH_TAU,
        speed: 0.85 + rng() * 0.3,
        size: 1.6 + rng() * 3.2,
        alpha: 0.14 + rng() * 0.34,
        phase: rng() * MATH_TAU,
        twinkle: 0.6 + rng() * 1.6,
        crimson: rng() < 0.4,
      });
    }

    // pre-rendered soft glint sprites (graphite + crimson)
    const glint = (rgb) => {
      const canvas = document.createElement("canvas");
      canvas.width = 32;
      canvas.height = 32;
      const g = canvas.getContext("2d");
      const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
      grad.addColorStop(0, "rgba(" + rgb + ",0.9)");
      grad.addColorStop(0.35, "rgba(" + rgb + ",0.35)");
      grad.addColorStop(1, "rgba(" + rgb + ",0)");
      g.fillStyle = grad;
      g.fillRect(0, 0, 32, 32);
      return canvas;
    };
    S.glintSprite = glint("24,24,27");
    S.glintSpriteCrimson = glint("217,35,35");

    // whisper of crimson stipple embers near the vortex crest / headline
    S.embers = [];
    for (let i = 0; i < CONFIG.emberCount; i++) {
      S.embers.push({
        ang: -Math.PI / 2 + (rng() - 0.5) * 1.15,
        rNorm: 0.6 + rng() * 0.34,
        drift: 0.018 + rng() * 0.05,
        size: 0.8 + rng() * 1.2,
        alpha: 0.1 + rng() * 0.28,
        phase: rng() * MATH_TAU,
        twinkle: 0.5 + rng() * 1.3,
      });
    }

    if (reduceMQ.matches) {
      for (const st of S.stars) {
        st.mode = "hold";
        st.t = rng() * st.durHold;
      }
    }
  }

  /* ------------------------------ stars -------------------------------- */

  function advanceStar(st, dt) {
    st.t += dt;
    if (st.mode === "delay") {
      if (st.t >= st.delay) {
        st.mode = "in";
        st.t = 0;
      }
    } else if (st.mode === "in") {
      if (st.t >= st.durIn) {
        st.mode = "hold";
        st.t = 0;
      }
    } else if (st.mode === "hold") {
      if (st.t >= st.durHold) {
        st.mode = "out";
        st.t = 0;
      }
    } else if (st.mode === "out") {
      if (st.t >= st.durOut) {
        st.mode = "delay";
        st.t = 0;
        st.delay = 0.15 + rng() * 1.2;
        // respawn somewhere brand new (keeps object identity)
        Object.assign(st, makeStar(false, st));
      }
    }
  }

  function starAlpha(st) {
    if (st.mode === "delay") return 0;
    if (st.mode === "in") return st.maxAlpha * smoothstep(clamp(st.t / st.durIn, 0, 1));
    if (st.mode === "out") return st.maxAlpha * (1 - smoothstep(clamp(st.t / st.durOut, 0, 1)));
    const tw = 0.72 + 0.28 * Math.sin(S.time * st.twinkle + st.phase);
    return st.maxAlpha * tw;
  }

  /* ------------------------------ render ------------------------------- */

  function currentLayout() {
    const baseCx = overrides.centerX !== null ? overrides.centerX * S.width : CONFIG.centerX * S.width;
    const baseCy =
      overrides.centerY !== null
        ? overrides.centerY * S.height
        : CONFIG.centerY >= 0
        ? CONFIG.centerY * S.height
        : S.autoY;

    // the tilt never changes — the vortex keeps its opening wide angle
    const tiltDeg = overrides.tiltDeg !== null ? overrides.tiltDeg : CONFIG.tiltDeg;
    const squash = overrides.squashY !== null ? overrides.squashY : CONFIG.squashY;
    const breathe = 1 + 0.015 * Math.sin(S.time * 0.62);
    const discScalePx = S.width * (S.isMobile ? CONFIG.mobileDiscScale : CONFIG.discScale) * 0.5 * breathe;

    return {
      cx: baseCx,
      cy: baseCy,
      tiltRad: (tiltDeg * Math.PI) / 180,
      squash,
      discScalePx,
      thetaIn: S.time * CONFIG.spinSpeed,
      thetaOut: S.time * CONFIG.spinSpeed * CONFIG.outerSpinRatio,
    };
  }

  function drawGL(L) {
    const gl = S.gl;
    if (!gl) return;
    gl.viewport(0, 0, glCanvas.width, glCanvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // 1) cosmic dust fluid rendered onto the paper (behind the vortex ink)
    if (S.fluid) {
      if (!reduceMQ.matches) {
        const dt = Math.min(S.frameDt || 0.016, 1 / 30);
        fluidStep(dt, L, S.time);
      }
      fluidRender();
    }

    // 2) rigid tilted vortex composited over the dust
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(S.program);
    gl.uniform2f(S.u.uRes, glCanvas.width, glCanvas.height);
    gl.uniform2f(S.u.uCenter, L.cx * S.dpr, L.cy * S.dpr);
    gl.uniform1f(S.u.uDiscScale, L.discScalePx * S.dpr);
    gl.uniform1f(S.u.uTilt, L.tiltRad);
    gl.uniform1f(S.u.uSquash, L.squash);
    gl.uniform1f(S.u.uThetaIn, L.thetaIn);
    gl.uniform1f(S.u.uThetaOut, L.thetaOut);
    gl.uniform1f(S.u.uTime, S.time);
    gl.bindTexture(gl.TEXTURE_2D, S.tex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 3) foreground wisps sweeping across the rim (true 3D depth feel)
    if (S.fluid) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      fluidRender(0.68);
    }
    gl.disable(gl.BLEND);
  }

  function drawCompassRing(x, y, r, fade, t) {
    const op = CONFIG.constellationOpacity * fade;
    octx.save();
    octx.translate(x, y);
    octx.lineWidth = 0.6;
    octx.strokeStyle = "rgba(217,35,35," + (op * 0.9).toFixed(3) + ")";
    octx.beginPath();
    octx.arc(0, 0, r, 0, MATH_TAU);
    octx.stroke();
    octx.strokeStyle = "rgba(63,63,70," + (op * 0.7).toFixed(3) + ")";
    octx.beginPath();
    octx.arc(0, 0, r * 0.55, 0, MATH_TAU);
    octx.stroke();
    octx.beginPath();
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      octx.moveTo(Math.cos(a) * r * 0.62, Math.sin(a) * r * 0.62);
      octx.lineTo(Math.cos(a) * r * 1.14, Math.sin(a) * r * 1.14);
    }
    octx.stroke();
    octx.fillStyle = "rgba(217,35,35," + op.toFixed(3) + ")";
    octx.beginPath();
    octx.arc(0, 0, 1.2, 0, MATH_TAU);
    octx.fill();
    octx.restore();
  }

  function drawCharts(L) {
    const op = CONFIG.constellationOpacity;
    if (op <= 0.01 || !octx) return;
    octx.save();
    octx.setLineDash([0.7, 10]);
    octx.lineWidth = 0.7;
    const A = L.discScalePx * 1.18;
    const arcs = [
      { f: 0.92, a: op * 0.4, from: 0.35, to: 2.2, crimson: true },
      { f: 1.16, a: op * 0.3, from: -2.6, to: -0.7, crimson: false },
      { f: 1.34, a: op * 0.28, from: 2.9, to: 4.9, crimson: true },
    ];
    for (const arc of arcs) {
      octx.strokeStyle = arc.crimson
        ? "rgba(217,35,35," + arc.a.toFixed(3) + ")"
        : "rgba(63,63,70," + arc.a.toFixed(3) + ")";
      octx.beginPath();
      octx.ellipse(L.cx, L.cy, A * arc.f, A * arc.f * L.squash, L.tiltRad, arc.from, arc.to);
      octx.stroke();
    }
    octx.setLineDash([]);
    for (const ch of S.chartAnchors) {
      const fade = zoneFade(ch.x, ch.y);
      if (fade < 0.15) continue;
      if (ch.type === "ring") drawCompassRing(ch.x, ch.y, ch.r, fade, S.time);
    }
    octx.restore();
  }

  /* ------------- living randomized constellation webs ---------------- *
   * Crossing-free Prim/MST webs of 3-5 well-spaced open-space stars:
   * edges respect [minEdge, maxEdge], keep a breathing gap around every
   * star, draw in sequentially, hold calmly, then dissolve.             */

  function quadrantOf(st) {
    return (st.x < S.width * 0.5 ? 0 : 1) + (st.y < S.height * 0.5 ? 0 : 2);
  }

  function segsCross(a, b, c, d) {
    const o = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    const o1 = o(a, b, c);
    const o2 = o(a, b, d);
    const o3 = o(c, d, a);
    const o4 = o(c, d, b);
    return o1 * o2 < 0 && o3 * o4 < 0;
  }

  function inAnyConstellation(star) {
    for (const c of S.constellations) {
      if (!c.dying && c.members.indexOf(star) !== -1) return true;
    }
    return false;
  }

  function tryCreateConstellation(liveStars) {
    const isMobile = S.isMobile;
    const minE = (isMobile ? 0.85 : 1) * CONFIG.constellationMinEdge;
    const maxE = (isMobile ? 0.78 : 1) * CONFIG.constellationMaxEdge;
    const pool = liveStars.filter(
      (e) =>
        e.alpha > 0.38 &&
        e.st.mode === "hold" &&
        !inAnyConstellation(e.st) &&
        zoneFade(e.st.x, e.st.y) > 0.55
    );
    if (pool.length < 3) return;

    const used = {};
    let usedCount = 0;
    for (const c of S.constellations) {
      if (!c.dying && c.members[0]) {
        const q = quadrantOf(c.members[0]);
        if (!used[q]) {
          used[q] = true;
          usedCount++;
        }
      }
    }
    let seeds = pool.filter((e) => !used[quadrantOf(e.st)]);
    if (!seeds.length) {
      if (usedCount >= 3) seeds = pool;
      else return;
    }
    const seed = seeds[Math.floor(Math.random() * seeds.length)].st;
    const members = [seed];
    const edges = [];
    const ext = [];
    for (const c of S.constellations) {
      if (c.dying) continue;
      for (const e of c.edges) ext.push([c.members[e[0]], c.members[e[1]]]);
    }
    let guard = 0;
    while (members.length < 5 && guard++ < 60) {
      let best = null;
      let bestD = Infinity;
      for (const ent of pool) {
        const cand = ent.st;
        if (members.indexOf(cand) !== -1) continue;
        let dMin = Infinity;
        let near = null;
        for (const m of members) {
          const d = Math.hypot(m.x - cand.x, m.y - cand.y);
          if (d < dMin) {
            dMin = d;
            near = m;
          }
        }
        if (dMin < minE || dMin > maxE || dMin >= bestD) continue;
        let bad = false;
        for (const [p, q] of ext) if (segsCross(near, cand, p, q)) { bad = true; break; }
        if (bad) continue;
        for (const e of edges) if (segsCross(near, cand, members[e[0]], members[e[1]])) { bad = true; break; }
        if (bad) continue;
        bestD = dMin;
        best = { cand, nearIdx: members.indexOf(near) };
      }
      if (!best) break;
      edges.push([best.nearIdx, members.length]);
      members.push(best.cand);
    }
    if (members.length < 3) return;
    S.constellations.push({
      members,
      edges,
      born: S.time,
      hold: 8 + Math.random() * 5,
      inDur: 2.2,
      outDur: 1.4,
      dying: false,
      dieAt: 0,
    });
  }

  function updateConstellations(liveStars, liveMap) {
    const now = S.time;
    for (let i = S.constellations.length - 1; i >= 0; i--) {
      const c = S.constellations[i];
      if (!c.dying) {
        const gone = c.members.some((m) => !liveMap.has(m) || liveMap.get(m) < 0.12);
        if (gone || now - c.born > c.inDur + c.hold) {
          c.dying = true;
          c.dieAt = now;
        }
      } else if (now - c.dieAt > c.outDur) {
        S.constellations.splice(i, 1);
      }
    }
    let active = 0;
    for (const c of S.constellations) if (!c.dying) active++;
    const maxC = S.isMobile ? CONFIG.constellationsMobile : CONFIG.constellationsDesktop;
    if (active < maxC && Math.random() < 0.22) tryCreateConstellation(liveStars);
  }

  function drawConstellations(liveMap) {
    const op = CONFIG.constellationOpacity;
    if (op <= 0.01 || !S.constellations.length) return;
    const now = S.time;
    const gap = CONFIG.constellationGap;
    octx.save();
    octx.lineWidth = 0.75;
    octx.lineCap = "round";
    for (const c of S.constellations) {
      const age = now - c.born;
      const fadeIn = smoothstep(clamp(age / c.inDur, 0, 1));
      const fadeOut = c.dying ? 1 - smoothstep(clamp((now - c.dieAt) / c.outDur, 0, 1)) : 1;
      const base = op * fadeIn * fadeOut;
      if (base <= 0.01) continue;
      const progress = (age / c.inDur) * c.edges.length;
      for (let i = 0; i < c.edges.length; i++) {
        const frac = clamp(progress - i, 0, 1);
        if (frac <= 0) break;
        const a = c.members[c.edges[i][0]];
        const b = c.members[c.edges[i][1]];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy);
        if (len < gap * 2 + 4) continue;
        const ux = dx / len;
        const uy = dy / len;
        const la = liveMap.get(a) || 0;
        const lb = liveMap.get(b) || 0;
        const alpha = base * (0.55 + 0.45 * Math.min(la, lb));
        if (alpha <= 0.012) continue;
        const x1 = a.x + ux * gap;
        const y1 = a.y + uy * gap;
        let x2 = b.x - ux * gap;
        let y2 = b.y - uy * gap;
        if (frac < 1) {
          x2 = x1 + (x2 - x1) * frac;
          y2 = y1 + (y2 - y1) * frac;
        }
        octx.strokeStyle =
          i % 2 === 0
            ? "rgba(200,35,44," + (alpha * 0.95).toFixed(3) + ")"
            : "rgba(63,63,70," + (alpha * 0.8).toFixed(3) + ")";
        octx.beginPath();
        octx.moveTo(x1, y1);
        octx.lineTo(x2, y2);
        octx.stroke();
      }
    }
    octx.restore();
  }

  function drawOverlay(L, dt) {
    if (!octx) return;
    octx.clearRect(0, 0, S.width, S.height);
    const live = !reduceMQ.matches;

    drawCharts(L);

    // ---- outer dust -------------------------------------------------
    for (let i = 0; i < S.dust.length; i++) {
      const d = S.dust[i];
      if (live) {
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        if (d.x < -6) d.x = S.width + 6;
        if (d.x > S.width + 6) d.x = -6;
        if (d.y < -6) d.y = S.height + 6;
        if (d.y > S.height + 6) d.y = -6;
      }
      const zf = zoneFade(d.x, d.y);
      if (zf <= 0.03) continue;
      const tw = 0.72 + 0.28 * Math.sin(S.time * 0.8 + d.phase);
      const rgb = d.crimson ? "217,35,35" : "24,24,27";
      octx.fillStyle = "rgba(" + rgb + "," + (d.alpha * zf * tw).toFixed(3) + ")";
      octx.fillRect(d.x, d.y, d.size, d.size);
    }

    // ---- inner glints orbiting the accretion paths --------------------
    if (S.glintSprite) {
      const radiusBase = L.discScalePx;
      const cosT = Math.cos(L.tiltRad);
      const sinT = Math.sin(L.tiltRad);
      for (let i = 0; i < S.glints.length; i++) {
        const g = S.glints[i];
        const a = g.angle + L.thetaIn * g.speed;
        const ex = Math.cos(a) * g.rNorm * radiusBase;
        const ey = Math.sin(a) * g.rNorm * radiusBase * L.squash;
        const x = L.cx + ex * cosT - ey * sinT;
        const y = L.cy + ex * sinT + ey * cosT;
        const tw = 0.6 + 0.4 * Math.sin(S.time * g.twinkle + g.phase);
        const s = g.size * (2.6 + tw);
        octx.globalAlpha = clamp(g.alpha * tw, 0, 0.6);
        octx.drawImage(g.crimson ? S.glintSpriteCrimson : S.glintSprite, x - s / 2, y - s / 2, s, s);
      }
      octx.globalAlpha = 1;
    }

    // ---- crimson embers drifting off the crest ------------------------
    if (S.embers.length) {
      const cosT = Math.cos(L.tiltRad);
      const sinT = Math.sin(L.tiltRad);
      for (let i = 0; i < S.embers.length; i++) {
        const em = S.embers[i];
        const a = em.ang + S.time * em.drift;
        const r = em.rNorm * L.discScalePx;
        const ex = Math.cos(a) * r;
        const ey = Math.sin(a) * r * L.squash;
        const x = L.cx + ex * cosT - ey * sinT;
        const y = L.cy + ex * sinT + ey * cosT;
        const f = zoneFade(x, y);
        if (f < 0.05) continue;
        const tw = 0.55 + 0.45 * Math.sin(S.time * em.twinkle + em.phase);
        octx.fillStyle = "rgba(217,35,35," + (em.alpha * f * tw).toFixed(3) + ")";
        octx.fillRect(x, y, em.size, em.size);
      }
    }

    // ---- respawning fine-art stars (3 parallax depths) ----------------
    const liveStars = [];
    const liveMap = new Map();
    for (let i = 0; i < S.stars.length; i++) {
      const st = S.stars[i];
      if (live) {
        advanceStar(st, dt);
        if (st.mode === "hold" || st.mode === "in") {
          const speedK = st.depth === 0 ? 0.55 : st.depth === 2 ? 1.55 : 1;
          st.x += st.vx * dt * speedK;
          st.y += st.vy * dt * speedK;
          if (st.x < 0) st.x = S.width;
          if (st.x > S.width) st.x = 0;
          if (st.y < 0) st.y = S.height;
          if (st.y > S.height) st.y = 0;
        }
      }
      let alpha = starAlpha(st);
      if (alpha <= 0.012) continue;
      alpha *= zoneFade(st.x, st.y);
      if (alpha <= 0.012) continue;
      liveStars.push({ st, alpha });
      liveMap.set(st, alpha);
    }

    updateConstellations(liveStars, liveMap);
    drawConstellations(liveMap);

    if (starAtlasCache.ready) {
      const atlasC = starAtlasCache.crimson;
      const atlasK = starAtlasCache.charcoal;
      const cw = starAtlasCache.cellW;
      const ch = starAtlasCache.cellH;
      for (let i = 0; i < liveStars.length; i++) {
        const { st, alpha } = liveStars[i];
        const s = st.size;
        const src = st.kind === "crimson" ? atlasC : atlasK;
        octx.globalAlpha = alpha;
        octx.drawImage(
          src,
          st.cell.col * cw,
          st.cell.row * ch,
          cw,
          ch,
          st.x - s / 2,
          st.y - s / 2,
          s,
          s
        );
      }
      octx.globalAlpha = 1;
    }

    // ---- debug crosshair ---------------------------------------------
    if (isDebug) {
      octx.save();
      octx.strokeStyle = "rgba(220,38,38,0.85)";
      octx.lineWidth = 1;
      octx.setLineDash([4, 3]);
      octx.beginPath();
      octx.moveTo(L.cx - 18, L.cy);
      octx.lineTo(L.cx + 18, L.cy);
      octx.moveTo(L.cx, L.cy - 18);
      octx.lineTo(L.cx, L.cy + 18);
      octx.stroke();
      octx.beginPath();
      const A = L.discScalePx * 0.737;
      octx.ellipse(L.cx, L.cy, A, A * L.squash, L.tiltRad, 0, MATH_TAU);
      octx.stroke();
      octx.setLineDash([]);
      octx.beginPath();
      octx.arc(L.cx, L.cy, L.discScalePx * CONFIG.splitR, 0, MATH_TAU);
      octx.strokeStyle = "rgba(220,38,38,0.3)";
      octx.stroke();
      octx.restore();
    }
  }

  function render(dt) {
    S.frameDt = dt;
    const L = currentLayout();
    if (S.webgl && S.imageReady) drawGL(L);
    else if (!S.webgl) updateFallback();
    drawOverlay(L, dt);
  }

  function tick(ts) {
    if (!S.inView || !S.tabVisible || reduceMQ.matches) {
      S.rafId = 0;
      return;
    }
    const dt = S.lastTs ? Math.min(0.05, (ts - S.lastTs) / 1000) : 0.016;
    S.lastTs = ts;
    S.time += dt;

    render(dt);
    S.rafId = requestAnimationFrame(tick);
  }

  function startLoop() {
    if (reduceMQ.matches) {
      S.time = 0.9; // a pleasant static composition
      render(0);
      return;
    }
    if (!S.rafId && S.inView && S.tabVisible) {
      S.lastTs = 0;
      S.rafId = requestAnimationFrame(tick);
    }
  }

  function stopLoop() {
    if (S.rafId) {
      cancelAnimationFrame(S.rafId);
      S.rafId = 0;
    }
  }

  /* ------------------------------ debug -------------------------------- */

  function mountDebugPanel() {
    if (!isDebug) return;
    const panel = document.createElement("div");
    panel.id = "ss-vortex-debug";
    panel.style.cssText = [
      "position:absolute",
      "top:104px",
      "right:14px",
      "z-index:40",
      "width:236px",
      "padding:10px 12px 12px",
      "background:rgba(255,255,255,.94)",
      "border:1px solid rgba(24,24,27,.16)",
      "border-radius:10px",
      "font:11px/1.55 'JetBrains Mono',ui-monospace,monospace",
      "color:#18181b",
      "pointer-events:auto",
      "box-shadow:0 8px 24px rgba(24,24,27,.12)",
    ].join(";");

    const title = document.createElement("div");
    title.textContent = "VORTEX CALIBRATION";
    title.style.cssText = "font-weight:700;letter-spacing:.06em;margin-bottom:8px;";
    panel.appendChild(title);

    const initial = {
      centerX: CONFIG.centerX,
      centerY: CONFIG.centerY >= 0 ? CONFIG.centerY : S.autoY / Math.max(1, S.height),
      tiltDeg: CONFIG.tiltDeg,
      squashY: CONFIG.squashY,
    };
    overrides.centerX = initial.centerX;
    overrides.centerY = initial.centerY;
    overrides.tiltDeg = initial.tiltDeg;
    overrides.squashY = initial.squashY;

    const defs = [
      { key: "centerX", label: "centerX", min: 0.3, max: 0.7, step: 0.001 },
      { key: "centerY", label: "centerY", min: 0.2, max: 0.85, step: 0.001 },
      { key: "tiltDeg", label: "tiltDeg", min: -34, max: 34, step: 0.1 },
      { key: "squashY", label: "squashY", min: 0.22, max: 0.52, step: 0.002 },
    ];

    for (const d of defs) {
      const row = document.createElement("label");
      row.style.cssText = "display:block;margin:6px 0;";
      const head = document.createElement("span");
      head.style.cssText = "display:flex;justify-content:space-between;";
      const name = document.createElement("span");
      name.textContent = d.label;
      const val = document.createElement("span");
      val.textContent = initial[d.key].toFixed(d.step < 0.01 ? 3 : 1);
      head.appendChild(name);
      head.appendChild(val);
      const input = document.createElement("input");
      input.type = "range";
      input.min = String(d.min);
      input.max = String(d.max);
      input.step = String(d.step);
      input.value = String(initial[d.key]);
      input.style.cssText = "width:100%;margin-top:2px;";
      input.addEventListener("input", () => {
        const v = parseFloat(input.value);
        overrides[d.key] = v;
        val.textContent = v.toFixed(d.step < 0.01 ? 3 : 1);
        if (reduceMQ.matches) render(0);
      });
      row.appendChild(head);
      row.appendChild(input);
      panel.appendChild(row);
    }

    const copy = document.createElement("button");
    copy.type = "button";
    copy.textContent = "Copy CONFIG";
    copy.style.cssText =
      "margin-top:8px;width:100%;padding:6px 0;border:1px solid #18181b;border-radius:6px;background:#18181b;color:#fff;font:inherit;font-weight:700;cursor:pointer;";
    copy.addEventListener("click", async () => {
      const out = {
        centerX: +overrides.centerX.toFixed(4),
        centerY: +overrides.centerY.toFixed(4),
        tiltDeg: +overrides.tiltDeg.toFixed(2),
        squashY: +overrides.squashY.toFixed(4),
        mirror: CONFIG.mirror,
        discScale: CONFIG.discScale,
        mobileDiscScale: CONFIG.mobileDiscScale,
        spinSpeed: CONFIG.spinSpeed,
        outerSpinRatio: CONFIG.outerSpinRatio,
        splitR: CONFIG.splitR,
        feather: CONFIG.feather,
      };
      const text = JSON.stringify(out, null, 2);
      try {
        await navigator.clipboard.writeText(text);
        copy.textContent = "Copied ✓";
        setTimeout(() => (copy.textContent = "Copy CONFIG"), 1400);
      } catch (e) {
        console.log("[HeroVortex] CONFIG:\n" + text);
        copy.textContent = "Logged to console";
        setTimeout(() => (copy.textContent = "Copy CONFIG"), 1600);
      }
    });
    panel.appendChild(copy);

    hero.appendChild(panel);
    window.__ssVortex = { S, CONFIG, overrides, render, measure };
  }

  /* ------------------------------ events ------------------------------- */

  let ro = null;
  let paraRO = null;
  let io = null;

  const onVisibility = () => {
    S.tabVisible = !document.hidden;
    if (S.tabVisible) startLoop();
    else stopLoop();
  };
  const onContextLost = (ev) => {
    ev.preventDefault();
    console.warn("[HeroVortex] WebGL context lost; CSS fallback");
    enableFallback();
  };
  const onResize = () => {
    measure();
    if (reduceMQ.matches) render(0);
  };

  if ("ResizeObserver" in window) {
    ro = new ResizeObserver(onResize);
    ro.observe(hero);
    const para = hero.querySelector("p");
    if (para) {
      paraRO = new ResizeObserver(onResize);
      paraRO.observe(para);
    }
  } else {
    window.addEventListener("resize", onResize, { passive: true });
  }

  if ("IntersectionObserver" in window) {
    io = new IntersectionObserver(
      (entries) => {
        S.inView = entries.some((e) => e.isIntersecting);
        if (S.inView) startLoop();
        else stopLoop();
      },
      { rootMargin: "80px" }
    );
    io.observe(hero);
  }

  glCanvas.addEventListener("webglcontextlost", onContextLost, false);
  document.addEventListener("visibilitychange", onVisibility);

  /* ------------------------------- boot -------------------------------- */

  const onAstroSwap = () => cleanup();

  const boot = () => {
    // paint the hero text/paper immediately; heavy GPU work (shader
    // compile + wisp atlas) is deferred until after the first paint
    measure();
    buildDecor();
    mountDebugPanel();
    ensureStarAtlas();
    if (reduceMQ.matches) render(0);
    startLoop();

    const gpuBoot = () => {
      let ok = false;
      try {
        ok = initWebGL();
      } catch (err) {
        console.warn("[HeroVortex] WebGL init failed:", err);
      }
      if (!ok) {
        enableFallback();
        return;
      }
      if (reduceMQ.matches) render(0);
    };

    requestAnimationFrame(() => requestAnimationFrame(gpuBoot));
  };

  const ready = () => {
    // paint immediately; webfonts only affect the measured gap
    boot();
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        measure();
        if (reduceMQ.matches) render(0);
      });
    }
  };

  function cleanup() {
    stopLoop();
    if (ro) ro.disconnect();
    else window.removeEventListener("resize", onResize);
    if (paraRO) paraRO.disconnect();
    if (io) io.disconnect();
    glCanvas.removeEventListener("webglcontextlost", onContextLost);
    document.removeEventListener("visibilitychange", onVisibility);
    document.removeEventListener("astro:after-swap", onAstroSwap);
    destroyWebGL();
    if (S.fallbackImg && S.fallbackImg.parentNode) S.fallbackImg.parentNode.removeChild(S.fallbackImg);
    if (S.fallbackGlow && S.fallbackGlow.parentNode) S.fallbackGlow.parentNode.removeChild(S.fallbackGlow);
    if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    if (veil && veil.parentNode) veil.parentNode.removeChild(veil);
    const dbg = document.getElementById("ss-vortex-debug");
    if (dbg && dbg.parentNode) dbg.parentNode.removeChild(dbg);
    if (window.__ssVortex) delete window.__ssVortex;
    window.__ssHeroVortexCleanup = null;
  }

  window.__ssHeroVortexCleanup = cleanup;
  document.addEventListener("astro:after-swap", onAstroSwap);

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", ready, { once: true });
  } else {
    ready();
  }
}

function bootHeroVortex() {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountHeroVortex, { once: true });
  } else {
    mountHeroVortex();
  }
}

bootHeroVortex();
document.addEventListener("astro:after-swap", () => {
  // re-mount on client-side navigation once the new hero is in the DOM
  requestAnimationFrame(() => mountHeroVortex());
});
