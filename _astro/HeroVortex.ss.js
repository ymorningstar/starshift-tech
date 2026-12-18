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

  // Crimson accretion fusion + living ink-wash smoke (art direction)
  crimsonColor: "#D92323",
  crimsonDeepColor: "#991B1B",
  crimsonEmberColor: "#FF6B4A",
  crimsonIntensity: 1.05, // 0 = pure charcoal, 1.4 = heavily crimson
  crimsonEmberGlow: 0.6, // hot ember flecks on the brightest filaments
  smokeOpacity: 0.0, // shader haze off — the instanced inflow carries the art
  smokeSpeed: 0.05, // slow-motion ink-diffusion drift

  // Inward 3D tidal inflow ribbons (cosmic dust being swallowed)
  inflowOpacity: 1.0,
  inflowSpritesDesktop: 620,
  inflowSpritesMobile: 300,
  inflowMaxStreams: 2,
  inflowOpeningMs: 11000,

  // Atmosphere
  grainOpacity: 0.05,

  // Readability veil behind the monospace paragraph / CTA
  paragraphVeilStrength: 0.7,
  veilColor: "#F4EFE7",

  // Canvas 2D layer budgets
  starCount: 40,
  mobileStarCount: 28,
  crimsonStarRatio: 0.55,
  constellationOpacity: 0.5,
  dustCount: 80,
  glintCount: 26,
  emberCount: 16,
};

const MATH_TAU = Math.PI * 2;
const IMG_HALF_H = 1504 / 2725; // image half-height in disc-p units
const IMG_SCALE_Y = 0.5 / IMG_HALF_H; // p.y → uv.y factor

// Decoded artwork shared between mounts so a client-side page swap can
// re-upload the texture instantly instead of refetching/decoding it.
const artworkCache = { img: null };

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
uniform float uSmokeAmt;
uniform float uSmokeSpeed;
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

  // ---- crimson accretion fusion (differential Keplerian flow) --------
  float r = length(q);
  float wn = fbm(q * 2.6 + vec2(0.0, uTime * 0.02));
  vec2 wq = q + 0.24 * vec2(wn, fbm(q * 2.6 + 13.7 - vec2(uTime * 0.018, 0.0)) - 0.5);
  float flowA = uThetaIn * (1.0 + 0.22 * (1.0 - smoothstep(0.2, 0.55, r)));
  float fil = fbm(rot(flowA) * q * 6.2 + wq * 1.6);
  float fil2 = fbm(rot(flowA * 0.86) * q * 3.1 + 9.2);
  float band = smoothstep(0.08, 0.16, r) * (1.0 - smoothstep(0.60, 0.84, r));
  vec3 crimsonTone = mix(uCrimsonDeep, uCrimson, smoothstep(0.12, 0.42, r));
  float crimW = clamp(
    (smoothstep(0.43, 0.68, fil) + 0.4 * smoothstep(0.55, 0.78, fil2)) *
      band * uCrimsonAmt * (0.25 + 0.75 * a),
    0.0, 1.0
  );
  float emberW = clamp(smoothstep(0.76, 0.92, fil) * band * uEmberAmt * smoothstep(0.35, 0.8, a), 0.0, 1.0);
  vec3 col = mix(uInk, crimsonTone, crimW);
  col = mix(col, uEmber, emberW);

  // ---- living crimson ink-wash plumes (slow up-left diffusion) -------
  vec2 sp = p;
  // vertically stretched domain so wisps elongate like rising ink strands
  vec2 sd = vec2(sp.x * 2.6, sp.y * 1.4) +
            vec2(fbm(sp * 1.7 + uTime * 0.02), fbm(sp * 1.7 + 7.1 - uTime * 0.016));
  float smoke = fbm(vec2(sd.x * 1.15, sd.y * 0.6) + vec2(-0.28, -0.75) * uTime * uSmokeSpeed * 6.0);
  float rimBand = smoothstep(0.50, 0.90, r) * (1.0 - smoothstep(1.05, 1.45, r));
  float dirBias = clamp(0.5 + 0.5 * dot(normalize(sp + vec2(1e-4)), normalize(vec2(-0.45, -0.89))), 0.0, 1.0);
  float smokeA = smoothstep(0.58, 0.83, smoke) * rimBand * (0.10 + 1.2 * dirBias) * uSmokeAmt * uOpacity;

  // ---- fine print grain (static, never boils or jitters) ------------
  float grainF = 0.965 + 0.07 * hash21(frag * 0.85);
  float outA = clamp(a + smokeA * (1.0 - a), 0.0, 1.0) * grainF;
  outA = clamp(outA, 0.0, 1.0);
  vec3 outC = (col * a + uCrimson * smokeA * (1.0 - a)) * grainF;
  outC = min(outC, vec3(outA));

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
    inflow: null,
    streams: [],
    feeds: [],
    nextSpawnAt: 0,
    constellation: null,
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
      uSmokeAmt: gl.getUniformLocation(prog, "uSmokeAmt"),
      uSmokeSpeed: gl.getUniformLocation(prog, "uSmokeSpeed"),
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
    gl.uniform1f(S.u.uSmokeAmt, CONFIG.smokeOpacity);
    gl.uniform1f(S.u.uSmokeSpeed, CONFIG.smokeSpeed);
    gl.uniform1f(S.u.uImgCx, CONFIG.imgCenterX);
    gl.uniform1f(S.u.uImgCy, CONFIG.imgCenterY);
    gl.uniform1f(S.u.uImgScaleY, IMG_SCALE_Y);
    gl.uniform1f(S.u.uMirrorX, CONFIG.mirror ? -1.0 : 1.0);
    gl.uniform1f(S.u.uOpacity, 1.0);
    gl.uniform1f(S.u.uLodBias, -0.5);

    loadTexture(gl);
    initInflow();
    S.webgl = true;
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
    if (S.inflow) {
      if (S.inflow.atlasTex) gl.deleteTexture(S.inflow.atlasTex);
      if (S.inflow.prog) gl.deleteProgram(S.inflow.prog);
      if (S.inflow.cornerBuf) gl.deleteBuffer(S.inflow.cornerBuf);
      if (S.inflow.instBuf) gl.deleteBuffer(S.inflow.instBuf);
      if (S.inflow.vao) gl.deleteVertexArray(S.inflow.vao);
    }
    S.gl = null;
    S.tex = null;
    S.program = null;
    S.inflow = null;
    S.webgl = false;
  }

  /* -------------------- 3D tidal inflow ribbons ---------------------- *
   * Cosmic dust streams are being pulled INTO the black hole: Keplerian
   * 3D paths that spiral inward, stretch tangentially and are swallowed.
   * Rendered as instanced watercolor-ink wisps from an in-memory atlas,
   * split into behind/in-front of the disc for true occlusion.          */

  const WISP_VERT_SRC = `#version 300 es
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec2 aCenter;
layout(location = 2) in vec2 aSizeRot;
layout(location = 3) in vec4 aTint;
layout(location = 4) in float aCell;
uniform vec2 uRes;
out vec2 vUv;
out vec4 vTint;
void main() {
  float c = cos(aSizeRot.y);
  float s = sin(aSizeRot.y);
  vec2 p = vec2(aCorner.x * c - aCorner.y * s, aCorner.x * s + aCorner.y * c) * aSizeRot.x;
  vec2 px = aCenter + p;
  gl_Position = vec4(px.x / uRes.x * 2.0 - 1.0, 1.0 - px.y / uRes.y * 2.0, 0.0, 1.0);
  float cell = floor(aCell + 0.5);
  vec2 off = vec2(mod(cell, 2.0), floor(cell / 2.0)) * 0.5;
  vUv = off + (aCorner * 0.5 + 0.5) * 0.5;
  vTint = aTint;
}`;

  const WISP_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 vUv;
in vec4 vTint;
uniform sampler2D uAtlas;
out vec4 outColor;
void main() {
  float a = texture(uAtlas, vUv).a * vTint.a;
  if (a < 0.004) discard;
  outColor = vec4(vTint.rgb * a, a);
}`;

  function makeWispAtlas() {
    const CELL = 512;
    const c = document.createElement("canvas");
    c.width = CELL * 2;
    c.height = CELL * 2;
    const g = c.getContext("2d");
    g.clearRect(0, 0, c.width, c.height);
    const rr = mulberry32(90210);
    const ink = (alpha) => "rgba(255,255,255," + alpha.toFixed(3) + ")";

    const strand = (x0, y0, x1, y1, w, alpha, curl) => {
      const mx = (x0 + x1) / 2 + (rr() - 0.5) * curl;
      const my = (y0 + y1) / 2 + (rr() - 0.5) * curl;
      g.strokeStyle = ink(alpha);
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(x0, y0);
      g.quadraticCurveTo(mx, my, x1, y1);
      g.stroke();
    };

    for (let cell = 0; cell < 4; cell++) {
      const ox = (cell % 2) * CELL;
      const oy = Math.floor(cell / 2) * CELL;
      g.save();
      g.translate(ox, oy);
      g.beginPath();
      g.rect(0, 0, CELL, CELL);
      g.clip();
      g.lineCap = "round";

      if (cell === 0) {
        // long curling filament bundle
        for (let i = 0; i < 16; i++) {
          const y0 = rr() * CELL;
          const x0 = -20 + rr() * 40;
          const x1 = CELL + 20 - rr() * 40;
          strand(x0, y0, x1, y0 + (rr() - 0.5) * 150, 0.6 + rr() * 1.9, 0.25 + rr() * 0.5, 220);
          if (i % 2) strand(x0 + 10, y0 + 18, x1 - 10, y0 + 10 + (rr() - 0.5) * 120, 0.5 + rr(), 0.18 + rr() * 0.35, 260);
        }
      } else if (cell === 1) {
        // billowing nebula wave
        for (let i = 0; i < 11; i++) {
          const y0 = 30 + rr() * 190;
          strand(-30, y0, CELL + 30, y0 + (rr() - 0.2) * 120, 3 + rr() * 7, 0.08 + rr() * 0.14, 300);
        }
        for (let i = 0; i < 7; i++) {
          const y0 = 40 + rr() * 170;
          strand(0, y0, CELL, y0 + (rr() - 0.5) * 100, 1 + rr() * 2, 0.12 + rr() * 0.2, 260);
        }
      } else if (cell === 2) {
        // fine tendril
        for (let i = 0; i < 7; i++) {
          const y0 = 20 + rr() * 210;
          strand(-20, y0, CELL + 20, y0 + (rr() - 0.5) * 90, 0.45 + rr() * 0.7, 0.3 + rr() * 0.5, 200);
        }
      } else {
        // dense dust curl: short strokes + spray
        for (let i = 0; i < 26; i++) {
          const x0 = rr() * CELL;
          const y0 = rr() * CELL;
          strand(x0, y0, x0 + (rr() - 0.5) * 90, y0 + (rr() - 0.5) * 90, 0.5 + rr() * 1.2, 0.2 + rr() * 0.45, 120);
        }
      }

      // fibrous speckle along the strokes
      const specks = cell === 3 ? 240 : 150;
      for (let i = 0; i < specks; i++) {
        const x = rr() * CELL;
        const y = rr() * CELL;
        g.fillStyle = ink(0.12 + rr() * 0.4);
        g.fillRect(x, y, rr() < 0.7 ? 1 : 2, 1);
      }
      g.restore();
    }
    return c;
  }

  function initInflow() {
    const gl = S.gl;
    if (!gl) return;
    const vs = compile(gl, gl.VERTEX_SHADER, WISP_VERT_SRC);
    const fs = compile(gl, gl.FRAGMENT_SHADER, WISP_FRAG_SRC);
    if (!vs || !fs) return;
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;

    const capacity = S.isMobile ? CONFIG.inflowSpritesMobile : CONFIG.inflowSpritesDesktop;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);

    const cornerBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, cornerBuf);
    const corners = new Float32Array([
      -0.5, -0.5, 0.5, -0.5, 0.5, 0.5,
      -0.5, -0.5, 0.5, 0.5, -0.5, 0.5,
    ]);
    gl.bufferData(gl.ARRAY_BUFFER, corners, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(0, 0);

    const instBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
    gl.bufferData(gl.ARRAY_BUFFER, capacity * 9 * 4, gl.DYNAMIC_DRAW);
    const stride = 9 * 4;
    const attrs = [
      [1, 2, 0],
      [2, 2, 8],
      [3, 4, 16],
      [4, 1, 32],
    ];
    for (const [loc, n, off] of attrs) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, n, gl.FLOAT, false, stride, off);
      gl.vertexAttribDivisor(loc, 1);
    }
    gl.bindVertexArray(null);

    const atlasTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, atlasTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, makeWispAtlas());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    S.inflow = {
      prog,
      vao,
      cornerBuf,
      instBuf,
      atlasTex,
      capacity,
      uRes: gl.getUniformLocation(prog, "uRes"),
      uAtlas: gl.getUniformLocation(prog, "uAtlas"),
      behind: new Float32Array(capacity * 9),
      front: new Float32Array(capacity * 9),
      behindCount: 0,
      frontCount: 0,
    };
    S.streams = [];
    S.feeds = [];
    S.nextSpawnAt = 0;
  }

  function spawnOpeningStream() {
    // enters from the top-left area near the star logo, curling inward
    const L = currentLayout();
    const cornerX = S.width * 0.16;
    const cornerY = S.height * 0.12;
    const dx = cornerX - L.cx;
    const dy = cornerY - L.cy;
    const cosT = Math.cos(L.tiltRad);
    const sinT = Math.sin(L.tiltRad);
    const gx = cosT * dx + sinT * dy;
    const gy = (-sinT * dx + cosT * dy) / Math.max(0.2, L.squash);
    // follow the corner's ray, starting further out so the ribbon visibly
    // sweeps through the logo area and curls into the disc
    const cornerR = Math.hypot(gx, gy) / Math.max(1, L.discScalePx);
    const r0 = Math.max(1.7, cornerR * 2.3);
    S.streams.push({
      born: S.time - (reduceMQ.matches ? 3.5 : 0.9), // tail already unfurling
      duration: CONFIG.inflowOpeningMs / 1000,
      seed: 7.31,
      r0,
      rEnd: 0.3,
      phi0: Math.atan2(gy, gx),
      dir: 1,
      z0: 0.55,
      width: 0.24,
      size: 0.3,
      alpha: 0.55,
      count: 220,
      step: 0.0046,
      cell: 1,
      opening: true,
      fed: false,
    });
    S.nextSpawnAt = S.time + 2.2;
  }

  function spawnRandomStream() {
    const rr = Math.random;
    const r0 = 1.25 + rr() * 0.85;
    S.streams.push({
      born: S.time,
      duration: 7 + rr() * 8,
      seed: rr() * 100,
      r0,
      rEnd: 0.3,
      phi0: rr() * MATH_TAU,
      dir: rr() < 0.5 ? 1 : -1,
      z0: (rr() - 0.5) * 0.9,
      width: 0.1 + rr() * 0.24,
      size: 0.22 + rr() * 0.26,
      alpha: 0.42 + rr() * 0.32,
      count: 70 + Math.floor(rr() * 60),
      step: 0.01,
      cell: rr() < 0.55 ? 1 : 3,
      opening: false,
      fed: false,
    });
  }

  function pseudo(i, seed) {
    const x = Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453;
    return x - Math.floor(x);
  }

  function lerp3(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }

  const TINT_FAR = [0.878, 0.282, 0.282];
  const TINT_MID = [0.851, 0.137, 0.137];
  const TINT_DEEP = [0.561, 0.071, 0.106];
  const TINT_EMBER = [1.0, 0.47, 0.32];
  const TINT_PLASMA = [1.0, 0.945, 0.9];

  function buildInflow(L) {
    const inf = S.inflow;
    if (!inf) return;
    let bi = 0;
    let fi = 0;
    const B = inf.behind;
    const F = inf.front;
    const cap = inf.capacity;

    // stream lifecycle
    for (let s = S.streams.length - 1; s >= 0; s--) {
      const st = S.streams[s];
      const head = (S.time - st.born) / st.duration;
      const tail = head - (st.count - 1) * st.step;
      if (tail > 1.12) {
        S.streams.splice(s, 1);
        continue;
      }
      if (!st.fed && head >= 0.98) {
        st.fed = true;
        st.feedPhi =
          st.phi0 + st.dir * 2.2 * (1 / Math.sqrt(0.35) - 1 / Math.sqrt(st.r0));
        S.feeds.push({ phi: st.feedPhi, born: S.time });
      }
    }
    if (S.streams.length < CONFIG.inflowMaxStreams && S.time >= S.nextSpawnAt) {
      spawnRandomStream();
      S.nextSpawnAt = S.time + 1.6 + Math.random() * 3.4;
    }
    while (S.feeds.length > 6) S.feeds.shift();

    const cosT = Math.cos(L.tiltRad);
    const sinT = Math.sin(L.tiltRad);
    const lift = L.discScalePx * 0.1;

    const push = (arr, idx, x, y, size, rot, tint, alpha, cell) => {
      const o = idx * 9;
      arr[o] = x;
      arr[o + 1] = y;
      arr[o + 2] = size;
      arr[o + 3] = rot;
      arr[o + 4] = tint[0];
      arr[o + 5] = tint[1];
      arr[o + 6] = tint[2];
      arr[o + 7] = alpha;
      arr[o + 8] = cell;
    };

    for (let s = 0; s < S.streams.length; s++) {
      const st = S.streams[s];
      const head = (S.time - st.born) / st.duration;
      for (let j = 0; j < st.count; j++) {
        const p = head - j * st.step;
        if (p < 0 || p > 1.12) continue;
        let fade = 1;
        if (p > 1) fade = 1 - clamp((p - 1) / 0.12, 0, 1);
        const pp = Math.min(p, 1);
        const r = st.rEnd + (st.r0 - st.rEnd) * Math.pow(1 - pp, 1.55);
        const phi = st.phi0 + st.dir * 2.2 * (1 / Math.sqrt(st.rEnd) - 1 / Math.sqrt(Math.max(r, st.rEnd)));
        const wob = Math.sin(pp * 9.3 + st.seed) * 0.045 + Math.sin(pp * 21.7 + st.seed * 2.1) * 0.018;
        const rAdj = Math.max(st.rEnd * 0.6, r * (1 + wob));
        const phiAdj = phi + Math.sin(pp * 6.1 + st.seed * 1.7) * 0.07;
        const z = st.z0 * (1 - pp) + Math.sin(pp * 4.7 + st.seed * 0.7) * 0.06;
        const jit = pseudo(j, st.seed) - 0.5;
        const nx = -Math.sin(phiAdj);
        const ny = Math.cos(phiAdj);
        const gx = Math.cos(phiAdj) * rAdj + nx * st.width * jit;
        const gy = Math.sin(phiAdj) * rAdj + ny * st.width * jit;
        const syS = gy * L.squash;
        const x = L.cx + gx * cosT - syS * sinT;
        const y = L.cy + gx * sinT + syS * cosT - z * lift;
        if (x < -160 || x > S.width + 160 || y < -160 || y > S.height + 160) continue;

        const j2 = pseudo(j + 99, st.seed);
        const depthScale = 1 + z * 0.25;
        const size = L.discScalePx * st.size * (0.65 + j2 * 0.8) * depthScale;
        let alpha =
          CONFIG.inflowOpacity *
          st.alpha *
          fade *
          (0.2 + j2 * 0.38) *
          smoothstep(clamp(pp / 0.06, 0, 1)) *
          (0.75 + 0.25 * Math.sin(pp * 18 + st.seed));
        // dissolve right at the rim — dust is being swallowed, not painted on
        alpha *= smoothstep(clamp((rAdj - st.rEnd) / 0.14, 0, 1));
        // foreground strands keep the ring detail readable
        if (z >= 0 && rAdj < 0.62) alpha *= 0.35;
        if (alpha <= 0.01) continue;

        let tint = lerp3(TINT_FAR, TINT_MID, smoothstep(clamp(pp / 0.35, 0, 1)));
        tint = lerp3(tint, TINT_DEEP, smoothstep(clamp((pp - 0.35) / 0.5, 0, 1)));
        if (j % 9 === 2 && pp > 0.55) tint = TINT_EMBER;
        if (j % 23 === 5 && pp > 0.8) {
          tint = TINT_PLASMA;
          alpha *= 0.55;
        }

        const rot = st.seed + j * 0.7 + phiAdj * 0.15;
        const cell = (st.cell + (j % 5 === 0 ? 1 : 0)) % 4;
        if (z < 0) {
          if (bi < cap) push(B, bi++, x, y, size, rot, tint, alpha, cell);
        } else {
          if (fi < cap) push(F, fi++, x, y, size, rot, tint, alpha, cell);
        }
      }
    }
    inf.behindCount = bi;
    inf.frontCount = fi;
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

    // celestial chart anchors in the open margins (zone-gated when drawn)
    const chartSeed = mulberry32(777);
    const anchors = [
      {
        type: "ring",
        x: S.width * (S.isMobile ? 0.16 : 0.12),
        y: S.height * (S.isMobile ? 0.3 : 0.33),
        r: S.isMobile ? 18 : 28,
      },
      {
        type: "constellation",
        x: S.width * (S.isMobile ? 0.82 : 0.84),
        y: S.height * (S.isMobile ? 0.66 : 0.68),
        r: S.isMobile ? 20 : 30,
      },
      {
        type: "constellation",
        x: S.width * (S.isMobile ? 0.86 : 0.89),
        y: S.height * 0.22,
        r: S.isMobile ? 14 : 22,
      },
    ];
    for (const a of anchors) {
      a.nodes = [];
      const n = 4 + Math.floor(chartSeed() * 2);
      for (let i = 0; i < n; i++) {
        a.nodes.push({
          dx: (chartSeed() - 0.5) * 2 * a.r,
          dy: (chartSeed() - 0.5) * 2 * a.r,
        });
      }
    }
    S.chartAnchors = anchors;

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

  // pre-rendered sparkle sprite: long tapered 4-point arms, optional radiant
  // 8-point starburst (Logo echo), soft halo with a dust ring and a stippled
  // grain fill. Palette mixes graphite/charcoal with vivid crimson.
  function makeStarSprite(size, kind, burst) {
    const SS = 4; // supersample so the grain stays crisp when scaled down
    const px = Math.max(24, Math.ceil(size * SS));
    const c = document.createElement("canvas");
    c.width = px;
    c.height = px;
    const g = c.getContext("2d");
    const half = px / 2;
    const arm = half * 0.96;
    const waist = arm * 0.05;
    const crimson = kind === "crimson";
    const base = crimson ? "#D92323" : "#18181b";
    const haloRgb = crimson ? "217,35,35" : "24,24,27";
    const coreRgb = crimson ? "255,186,150" : "255,255,255";

    // faint halo
    const halo = g.createRadialGradient(half, half, 0, half, half, half);
    halo.addColorStop(0, "rgba(" + haloRgb + ",0.11)");
    halo.addColorStop(0.52, "rgba(" + haloRgb + ",0.035)");
    halo.addColorStop(1, "rgba(" + haloRgb + ",0)");
    g.fillStyle = halo;
    g.fillRect(0, 0, px, px);

    // surrounding stipple dust around the tips
    g.fillStyle = base;
    const surround = Math.round(px * 0.22);
    for (let i = 0; i < surround; i++) {
      const a = rng() * MATH_TAU;
      const r = arm * (0.68 + rng() * 0.4);
      g.globalAlpha = 0.04 + rng() * 0.1;
      g.fillRect(half + Math.cos(a) * r, half + Math.sin(a) * r, rng() < 0.6 ? 1 : 2, 1);
    }
    g.globalAlpha = 1;

    // main 4-point silhouette: long tapered arms, thin waist
    const fourArms = (radius) => {
      g.beginPath();
      g.moveTo(half, half - radius);
      g.quadraticCurveTo(half + waist, half - waist, half + radius, half);
      g.quadraticCurveTo(half + waist, half + waist, half, half + radius);
      g.quadraticCurveTo(half - waist, half + waist, half - radius, half);
      g.quadraticCurveTo(half - waist, half - waist, half, half - radius);
      g.closePath();
      g.fill();
    };
    fourArms(arm);

    // diagonal arms: a full radiant 8-point starburst, or a subtle shimmer
    if (burst) {
      const d = arm * 0.66;
      g.save();
      g.beginPath();
      for (let k = 0; k < 4; k++) {
        const ang = Math.PI / 4 + (k * Math.PI) / 2;
        const tx = half + Math.cos(ang) * d;
        const ty = half + Math.sin(ang) * d;
        const ox = half + Math.cos(ang - 0.35) * (d * 0.1);
        const oy = half + Math.sin(ang - 0.35) * (d * 0.1);
        const qx = half + Math.cos(ang + 0.35) * (d * 0.1);
        const qy = half + Math.sin(ang + 0.35) * (d * 0.1);
        g.moveTo(tx, ty);
        g.quadraticCurveTo(ox, oy, half, half);
        g.quadraticCurveTo(qx, qy, tx, ty);
      }
      g.fill();
      g.restore();
    } else if (px >= 34) {
      const d = arm * 0.4;
      g.save();
      g.globalAlpha = 0.32;
      g.beginPath();
      for (let k = 0; k < 4; k++) {
        const ang = Math.PI / 4 + (k * Math.PI) / 2;
        const tx = half + Math.cos(ang) * d;
        const ty = half + Math.sin(ang) * d;
        const ox = half + Math.cos(ang - 0.6) * (d * 0.1);
        const oy = half + Math.sin(ang - 0.6) * (d * 0.1);
        const qx = half + Math.cos(ang + 0.6) * (d * 0.1);
        const qy = half + Math.sin(ang + 0.6) * (d * 0.1);
        g.moveTo(tx, ty);
        g.quadraticCurveTo(ox, oy, half, half);
        g.quadraticCurveTo(qx, qy, tx, ty);
      }
      g.fill();
      g.restore();
    }

    // stipple grain: punch fine transparent specks through the ink so the
    // star shares the film-grain texture of the vortex
    g.globalCompositeOperation = "destination-out";
    const specks = Math.round(px * 1.9);
    for (let i = 0; i < specks; i++) {
      const a = rng() * MATH_TAU;
      const r = Math.pow(rng(), 0.5) * half;
      g.globalAlpha = 0.18 + rng() * 0.55;
      g.fillRect(half + Math.cos(a) * r, half + Math.sin(a) * r, rng() < 0.35 ? 2 : 1, 1);
    }
    // tiny soft core (ember-warm for crimson stars)
    const core = g.createRadialGradient(half, half, 0, half, half, arm * 0.14);
    core.addColorStop(0, "rgba(" + coreRgb + ",0.6)");
    core.addColorStop(1, "rgba(" + coreRgb + ",0)");
    g.globalAlpha = 1;
    g.fillStyle = core;
    g.beginPath();
    g.arc(half, half, arm * 0.14, 0, MATH_TAU);
    g.fill();
    g.globalCompositeOperation = "source-over";
    return c;
  }

  // miniature astrolabe compass star (hairline rings + crosshair + rays)
  function makeCompassSprite(size, kind) {
    const SS = 4;
    const px = Math.max(24, Math.ceil(size * SS));
    const c = document.createElement("canvas");
    c.width = px;
    c.height = px;
    const g = c.getContext("2d");
    const half = px / 2;
    const arm = half * 0.92;
    const crimson = kind === "crimson";
    const base = crimson ? "rgba(217,35,35," : "rgba(24,24,27,";

    const halo = g.createRadialGradient(half, half, 0, half, half, half);
    halo.addColorStop(0, base + "0.12)");
    halo.addColorStop(0.6, base + "0.03)");
    halo.addColorStop(1, base + "0)");
    g.fillStyle = halo;
    g.fillRect(0, 0, px, px);

    const ring = (r, alpha, w) => {
      g.strokeStyle = base + alpha + ")";
      g.lineWidth = w;
      g.beginPath();
      g.arc(half, half, r, 0, MATH_TAU);
      g.stroke();
    };
    ring(arm * 0.92, 0.5, 0.9);
    ring(arm * 0.55, 0.34, 0.7);
    g.strokeStyle = base + "0.45)";
    g.lineWidth = 0.7;
    g.beginPath();
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      g.moveTo(half + Math.cos(a) * arm * 0.55, half + Math.sin(a) * arm * 0.55);
      g.lineTo(half + Math.cos(a) * arm * 0.96, half + Math.sin(a) * arm * 0.96);
    }
    g.stroke();
    g.fillStyle = base + "0.9)";
    g.beginPath();
    g.moveTo(half, half - arm * 0.7);
    g.quadraticCurveTo(half + arm * 0.02, half - arm * 0.02, half + arm * 0.7, half);
    g.quadraticCurveTo(half + arm * 0.02, half + arm * 0.02, half, half + arm * 0.7);
    g.quadraticCurveTo(half - arm * 0.02, half + arm * 0.02, half - arm * 0.7, half);
    g.quadraticCurveTo(half - arm * 0.02, half - arm * 0.02, half, half - arm * 0.7);
    g.closePath();
    g.fill();
    g.beginPath();
    g.arc(half, half, arm * 0.07, 0, MATH_TAU);
    g.fill();

    g.globalCompositeOperation = "destination-out";
    const specks = Math.round(px * 1.4);
    for (let i = 0; i < specks; i++) {
      g.globalAlpha = 0.12 + rng() * 0.45;
      g.fillRect(rng() * px, rng() * px, 1, 1);
    }
    g.globalCompositeOperation = "source-over";
    g.globalAlpha = 1;
    return c;
  }

  // miniature ringed orbital/planetary node
  function makeNodeSprite(size, kind) {
    const SS = 4;
    const px = Math.max(24, Math.ceil(size * SS));
    const c = document.createElement("canvas");
    c.width = px;
    c.height = px;
    const g = c.getContext("2d");
    const half = px / 2;
    const arm = half * 0.9;
    const crimson = kind === "crimson";
    const base = crimson ? "rgba(217,35,35," : "rgba(24,24,27,";

    const halo = g.createRadialGradient(half, half, 0, half, half, half);
    halo.addColorStop(0, base + "0.14)");
    halo.addColorStop(0.6, base + "0.04)");
    halo.addColorStop(1, base + "0)");
    g.fillStyle = halo;
    g.fillRect(0, 0, px, px);

    // two tilted orbit rings
    const ring = (rx, ry, rot, alpha, w) => {
      g.strokeStyle = base + alpha + ")";
      g.lineWidth = w;
      g.beginPath();
      g.ellipse(half, half, rx, ry, rot, 0, MATH_TAU);
      g.stroke();
    };
    ring(arm * 0.9, arm * 0.3, -0.5, 0.5, 0.8);
    ring(arm * 0.66, arm * 0.22, 0.7, 0.32, 0.6);

    // core
    g.fillStyle = base + "0.92)";
    g.beginPath();
    g.arc(half, half, arm * 0.2, 0, MATH_TAU);
    g.fill();
    // moon on the outer ring
    g.fillStyle = base + "0.8)";
    g.beginPath();
    g.arc(half + Math.cos(-0.5) * arm * 0.9, half - Math.sin(-0.5) * arm * 0.9 * 0.3, arm * 0.05, 0, MATH_TAU);
    g.fill();

    g.globalCompositeOperation = "destination-out";
    const specks = Math.round(px * 1.2);
    for (let i = 0; i < specks; i++) {
      g.globalAlpha = 0.12 + rng() * 0.45;
      g.fillRect(rng() * px, rng() * px, 1, 1);
    }
    g.globalCompositeOperation = "source-over";
    g.globalAlpha = 1;
    return c;
  }

  function makeStar(first) {
    let x = 0;
    let y = 0;
    for (let attempt = 0; attempt < 90; attempt++) {
      x = (0.03 + rng() * 0.94) * S.width;
      y = (0.08 + rng() * 0.87) * S.height;
      if (inZone(x, y, 16)) continue;
      if (discRadiusPx(x, y) < 0.58) continue; // keep the funnel clean
      break;
    }
    const roll = rng();
    const archetype = roll < 0.52 ? "sparkle" : roll < 0.74 ? "burst" : roll < 0.87 ? "compass" : "node";
    const kind = rng() < CONFIG.crimsonStarRatio ? "crimson" : "graphite";
    const burst = archetype === "burst";
    const depth = rng() < 0.5 ? 0 : rng() < 0.66 ? 1 : 2; // far / mid / near
    const size = (6 + rng() * 12) * (depth === 0 ? 0.72 : depth === 2 ? 1.28 : 1);
    const sprite =
      archetype === "compass"
        ? makeCompassSprite(size, kind)
        : archetype === "node"
        ? makeNodeSprite(size, kind)
        : makeStarSprite(size, kind, burst);
    return {
      x,
      y,
      size,
      kind,
      burst,
      archetype,
      depth,
      sprite,
      maxAlpha: (0.3 + rng() * 0.6) * (depth === 0 ? 0.75 : 1),
      vx: (rng() - 0.5) * 5,
      vy: (rng() - 0.5) * 4,
      phase: rng() * MATH_TAU,
      twinkle: 0.5 + rng() * 1.2,
      mode: "delay",
      t: 0,
      delay: first ? rng() * 3.2 : 0.2 + rng() * 1.6,
      durIn: 0.5 + rng() * 1.1,
      durHold: 2.2 + rng() * 3.8,
      durOut: 0.5 + rng() * 1.1,
    };
  }

  function buildDecor() {
    S.decorW = S.width;
    S.decorH = S.height;
    const starCount = S.isMobile ? CONFIG.mobileStarCount : CONFIG.starCount;
    S.stars = [];
    S.constellation = null;
    for (let i = 0; i < starCount; i++) S.stars.push(makeStar(true));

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
        // respawn somewhere brand new
        const fresh = makeStar(false);
        st.x = fresh.x;
        st.y = fresh.y;
        st.size = fresh.size;
        st.kind = fresh.kind;
        st.burst = fresh.burst;
        st.archetype = fresh.archetype;
        st.depth = fresh.depth;
        st.sprite = fresh.sprite;
        st.maxAlpha = fresh.maxAlpha;
        st.vx = fresh.vx;
        st.vy = fresh.vy;
        st.phase = fresh.phase;
        st.twinkle = fresh.twinkle;
        st.durIn = fresh.durIn;
        st.durHold = fresh.durHold;
        st.durOut = fresh.durOut;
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

  function drawInflowLayer(side) {
    const inf = S.inflow;
    const gl = S.gl;
    if (!inf || !gl) return;
    const count = side === "behind" ? inf.behindCount : inf.frontCount;
    if (count <= 0) return;
    const arr = side === "behind" ? inf.behind : inf.front;
    gl.useProgram(inf.prog);
    gl.uniform2f(inf.uRes, glCanvas.width, glCanvas.height);
    gl.bindVertexArray(inf.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, inf.instBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, arr.subarray(0, count * 9));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, inf.atlasTex);
    gl.uniform1i(inf.uAtlas, 0);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count);
    gl.bindVertexArray(null);
  }

  function drawGL(L) {
    const gl = S.gl;
    if (!gl) return;
    gl.viewport(0, 0, glCanvas.width, glCanvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    // cosmic dust flowing in from behind the disc, then the disc, then
    // the wisps already caught by the foreground plane
    buildInflow(L);
    drawInflowLayer("behind");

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

    drawInflowLayer("front");
    gl.disable(gl.BLEND);
  }

  /* --------------------- celestial astrolabe charts ------------------- */

  function drawCompassRing(x, y, r, fade, t) {
    const op = CONFIG.constellationOpacity * fade;
    octx.save();
    octx.translate(x, y);
    // static geometry: any creeping rotation makes hairline dashes crawl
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

  function drawConstellation(ch, fade, t) {
    const op = CONFIG.constellationOpacity * fade;
    const pulse = 0.92;
    octx.save();
    octx.lineWidth = 0.55;
    octx.strokeStyle = "rgba(63,63,70," + (op * 0.75 * pulse).toFixed(3) + ")";
    octx.beginPath();
    for (let i = 0; i < ch.nodes.length; i++) {
      const n = ch.nodes[i];
      if (i === 0) octx.moveTo(ch.x + n.dx, ch.y + n.dy);
      else octx.lineTo(ch.x + n.dx, ch.y + n.dy);
    }
    octx.stroke();
    // one crimson segment for an editorial accent
    const first = ch.nodes[0];
    const last = ch.nodes[ch.nodes.length - 1];
    octx.strokeStyle = "rgba(217,35,35," + (op * 0.8 * pulse).toFixed(3) + ")";
    octx.beginPath();
    octx.moveTo(ch.x + first.dx, ch.y + first.dy);
    octx.lineTo(ch.x + last.dx, ch.y + last.dy);
    octx.stroke();
    // star vertices
    octx.fillStyle = "rgba(24,24,27," + (op * 0.9).toFixed(3) + ")";
    for (const n of ch.nodes) {
      octx.beginPath();
      octx.arc(ch.x + n.dx, ch.y + n.dy, 1.1, 0, MATH_TAU);
      octx.fill();
    }
    octx.restore();
  }

  function drawCharts(L) {
    const op = CONFIG.constellationOpacity;
    if (op <= 0.01 || !octx) return;
    const t = S.time;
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
      if (ch.type === "ring") drawCompassRing(ch.x, ch.y, ch.r, fade, t);
      else drawConstellation(ch, fade, t);
    }
    octx.restore();
  }

  // 100% randomized living constellation webs between open-space stars
  function drawConstellations(liveStars) {
    const op = CONFIG.constellationOpacity;
    if (op <= 0.01) return;
    const now = S.time;
    let c = S.constellation;
    const stale =
      !c ||
      now - c.born > c.duration ||
      c.members.some((m) => m.mode !== "hold" && m.mode !== "in");
    if (stale) {
      const pool = liveStars.filter(
        (e) => e.alpha > 0.25 && zoneFade(e.st.x, e.st.y) > 0.55 && e.st.mode !== "delay"
      );
      if (pool.length >= 3 && Math.random() < 0.85) {
        for (let i = pool.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          const t = pool[i];
          pool[i] = pool[j];
          pool[j] = t;
        }
        const n = Math.min(3 + Math.floor(Math.random() * 4), pool.length);
        S.constellation = {
          members: pool.slice(0, n).map((e) => e.st),
          born: now,
          duration: 8 + Math.random() * 6,
        };
      } else {
        S.constellation = null;
      }
      c = S.constellation;
    }
    if (!c) return;
    const age = now - c.born;
    const base =
      smoothstep(clamp(age / 1.6, 0, 1)) * smoothstep(clamp((c.duration - age) / 1.6, 0, 1));
    if (base <= 0.01) return;
    octx.save();
    octx.lineWidth = 0.8;
    for (let i = 0; i < c.members.length; i++) {
      const a = c.members[i];
      const b = c.members[(i + 1) % c.members.length];
      const alpha = base * op * (0.35 + Math.min(starAlpha(a), starAlpha(b)) * 0.75);
      if (alpha <= 0.012) continue;
      octx.strokeStyle =
        i % 2 === 0
          ? "rgba(200,35,44," + alpha.toFixed(3) + ")"
          : "rgba(63,63,70," + (alpha * 0.75).toFixed(3) + ")";
      octx.beginPath();
      octx.moveTo(a.x, a.y);
      octx.lineTo(b.x, b.y);
      octx.stroke();
    }
    octx.restore();
  }

  function drawOverlay(L, dt) {
    if (!octx) return;
    octx.clearRect(0, 0, S.width, S.height);
    const live = !reduceMQ.matches;

    drawCharts(L);

    // ---- accretion feeding flashes (swallowed dust reaction) ----------
    if (S.feeds.length) {
      for (let i = S.feeds.length - 1; i >= 0; i--) {
        const f = S.feeds[i];
        const age = S.time - f.born;
        if (age > 1.1) {
          S.feeds.splice(i, 1);
          continue;
        }
        if (age < 0) continue;
        const k = 1 - age / 1.1;
        const R = L.discScalePx * 0.35;
        octx.save();
        octx.lineWidth = 0.5 + 2.2 * k;
        octx.strokeStyle = "rgba(255,120,82," + (0.38 * k).toFixed(3) + ")";
        octx.beginPath();
        octx.ellipse(L.cx, L.cy, R, R * L.squash, L.tiltRad, f.phi - 0.14, f.phi + 0.14);
        octx.stroke();
        octx.restore();
      }
    }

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

    // ---- respawning grainy sparkle stars (3 parallax depths) ----------
    const liveStars = [];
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
    }

    // living constellations drawn beneath their stars
    drawConstellations(liveStars);

    for (let i = 0; i < liveStars.length; i++) {
      const { st, alpha } = liveStars[i];
      const s = st.size;
      octx.globalAlpha = alpha;
      octx.drawImage(st.sprite, st.x - s / 2, st.y - s / 2, s, s);
    }
    octx.globalAlpha = 1;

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
      spawnOpeningStream();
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
