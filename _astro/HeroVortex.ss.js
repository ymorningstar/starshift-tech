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
  crimsonIntensity: 0.0, // 0 = pure charcoal ink (red disabled in the vortex)
  crimsonEmberGlow: 0.0, // ember highlights disabled with the crimson layer

  // Atmosphere
  grainOpacity: 0.05,

  // Readability veil behind the monospace paragraph / CTA
  paragraphVeilStrength: 0.7,
  veilColor: "#ffffff",

  // Canvas 2D layer budgets (fc10dfc procedural star system)
  starCount: 24,
  mobileStarCount: 16,
  dustCount: 80,
  glintCount: 26,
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
    fallbackGlow: null,
    fallbackImg: null,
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
    S.gl = null;
    S.tex = null;
    S.program = null;
    S.webgl = false;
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

  // shared fine film-grain noise tile: dark + light specks stamped onto every
  // star so each sparkle carries visible stipple noise, not a flat vector fill
  let starGrainTile = null;
  function getStarGrainTile() {
    if (starGrainTile) return starGrainTile;
    const tile = document.createElement("canvas");
    tile.width = 64;
    tile.height = 64;
    const c = tile.getContext("2d");
    const rr = mulberry32(90210);
    for (let i = 0; i < 560; i++) {
      const x = rr() * 64;
      const y = rr() * 64;
      const r = rr();
      if (r < 0.55) {
        c.fillStyle = "rgba(6,6,8," + (0.28 + rr() * 0.5).toFixed(3) + ")";
      } else {
        c.fillStyle = "rgba(255,255,255," + (0.22 + rr() * 0.5).toFixed(3) + ")";
      }
      const sz = rr() < 0.72 ? 1 : 2;
      c.fillRect(x, y, sz, sz);
    }
    starGrainTile = tile;
    return tile;
  }

  // pre-rendered sparkle sprite: long tapered 4-point arms with a hand-drawn
  // lean, subtle diagonal shimmer arms, soft halo with a dust ring, and a
  // stamped film-grain noise + punched stipple so every star reads like ink
  function makeStarSprite(size) {
    const SS = 4; // supersample so the grain stays crisp when scaled down
    const px = Math.max(28, Math.ceil(size * SS));
    const c = document.createElement("canvas");
    c.width = px;
    c.height = px;
    const g = c.getContext("2d");
    const half = px / 2;
    const arm = half * (0.92 + rng() * 0.06);
    const waist = arm * (0.045 + rng() * 0.02);
    const lean = 0;

    // soft halo
    const halo = g.createRadialGradient(half, half, 0, half, half, half);
    halo.addColorStop(0, "rgba(24,24,27,0.16)");
    halo.addColorStop(0.46, "rgba(24,24,27,0.05)");
    halo.addColorStop(1, "rgba(24,24,27,0)");
    g.fillStyle = halo;
    g.fillRect(0, 0, px, px);

    // surrounding stipple dust around the tips
    g.fillStyle = "#18181b";
    const surround = Math.round(px * 0.3);
    for (let i = 0; i < surround; i++) {
      const a2 = rng() * MATH_TAU;
      const r = arm * (0.62 + rng() * 0.48);
      g.globalAlpha = 0.05 + rng() * 0.13;
      g.fillRect(half + Math.cos(a2) * r, half + Math.sin(a2) * r, rng() < 0.6 ? 1 : 2, 1);
    }
    g.globalAlpha = 1;

    // main 4-point silhouette: long tapered arms, thin waist, slight lean
    g.beginPath();
    g.moveTo(half + lean, half - arm);
    g.quadraticCurveTo(half + waist, half - waist, half + arm, half - lean);
    g.quadraticCurveTo(half + waist, half + waist, half - lean, half + arm);
    g.quadraticCurveTo(half - waist, half + waist, half - arm, half + lean);
    g.quadraticCurveTo(half - waist, half - waist, half + lean, half - arm);
    g.closePath();
    g.fill();

    // diagonal shimmer arms (8-point feel on larger stars)
    if (px >= 32) {
      const d = arm * (0.38 + rng() * 0.12);
      g.save();
      g.globalAlpha = 0.36;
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

    // film-grain noise stamped only onto the inked silhouette
    g.globalCompositeOperation = "source-atop";
    g.save();
    const tile = getStarGrainTile();
    g.translate(-Math.floor(rng() * tile.width), -Math.floor(rng() * tile.height));
    g.fillStyle = g.createPattern(tile, "repeat");
    g.globalAlpha = 0.85;
    g.fillRect(0, 0, px + tile.width, px + tile.height);
    g.restore();

    // punched stipple holes: coarse enough to stay visible at render size
    g.globalCompositeOperation = "destination-out";
    const specks = Math.round(px * 1.15);
    for (let i = 0; i < specks; i++) {
      const a3 = rng() * MATH_TAU;
      const r = Math.pow(rng(), 0.5) * half;
      g.globalAlpha = 0.24 + rng() * 0.5;
      const sz = rng() < 0.28 ? 3 : rng() < 0.55 ? 2 : 1;
      g.fillRect(half + Math.cos(a3) * r, half + Math.sin(a3) * r, sz, sz);
    }
    // tiny soft bright core
    const core = g.createRadialGradient(half, half, 0, half, half, arm * 0.16);
    core.addColorStop(0, "rgba(255,255,255,0.62)");
    core.addColorStop(1, "rgba(255,255,255,0)");
    g.globalAlpha = 1;
    g.fillStyle = core;
    g.beginPath();
    g.arc(half, half, arm * 0.16, 0, MATH_TAU);
    g.fill();
    g.globalCompositeOperation = "source-over";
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
    const size = 9 + rng() * 16;
    return {
      x,
      y,
      size,
      rot: 0,
      sprite: makeStarSprite(size),
      maxAlpha: 0.42 + rng() * 0.52,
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
      });
    }

    // pre-rendered soft glint sprite
    const s = document.createElement("canvas");
    s.width = 32;
    s.height = 32;
    const g = s.getContext("2d");
    const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    grad.addColorStop(0, "rgba(24,24,27,0.9)");
    grad.addColorStop(0.35, "rgba(24,24,27,0.35)");
    grad.addColorStop(1, "rgba(24,24,27,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 32, 32);
    S.glintSprite = s;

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
        st.rot = fresh.rot;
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

  function drawGL(L) {
    const gl = S.gl;
    if (!gl) return;
    gl.viewport(0, 0, glCanvas.width, glCanvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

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
    gl.disable(gl.BLEND);
  }

  function drawOverlay(L, dt) {
    if (!octx) return;
    octx.clearRect(0, 0, S.width, S.height);
    const live = !reduceMQ.matches;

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
      octx.fillStyle = "rgba(24,24,27," + (d.alpha * zf * tw).toFixed(3) + ")";
      octx.fillRect(d.x, d.y, d.size, d.size);
    }

    // ---- inner glints orbiting the dark rings ------------------------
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
        octx.drawImage(S.glintSprite, x - s / 2, y - s / 2, s, s);
      }
      octx.globalAlpha = 1;
    }

    // ---- respawning grainy sparkle stars ------------------------------
    for (let i = 0; i < S.stars.length; i++) {
      const st = S.stars[i];
      if (live) {
        advanceStar(st, dt);
        if (st.mode === "hold" || st.mode === "in") {
          st.x += st.vx * dt;
          st.y += st.vy * dt;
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
      const s = st.size;
      octx.globalAlpha = alpha;
      octx.save();
      octx.translate(st.x, st.y);
      if (st.rot) octx.rotate(st.rot);
      octx.drawImage(st.sprite, -s / 2, -s / 2, s, s);
      octx.restore();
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
