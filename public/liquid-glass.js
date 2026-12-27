/**
 * Self-contained WebGL2 Liquid Glass refraction engine (zero dependencies).
 * Renders real refractive edges, chromatic dispersion, dynamic pointer rim highlights,
 * and deep soft shadows behind `[data-glass]` elements inside an isolated host area.
 */

const MAX_SHAPES = 12;

const DEFAULTS = {
  rimWidth: 38,
  bend: 1.4,
  dispersion: 0.22,
  zoom: 1.06,
  highlight: 0.9,
  image: null
};

const VERT_SRC = `#version 300 es
precision highp float;
in vec2 a_pos;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAG_SRC = `#version 300 es
precision highp float;

#define MAX_SHAPES 12

uniform vec2 u_resolution;
uniform float u_time;
uniform vec2 u_pointer;
uniform int u_count;
uniform vec4 u_rects[MAX_SHAPES];
uniform float u_radii[MAX_SHAPES];

uniform float u_rimWidth;
uniform float u_bend;
uniform float u_dispersion;
uniform float u_zoom;
uniform float u_highlight;

uniform int u_hasImage;
uniform sampler2D u_image;
uniform vec2 u_imageSize;

out vec4 outColor;

float sdRoundedBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + vec2(r);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

float sdShapeRounder(vec2 px, int idx) {
  vec4 rect = u_rects[idx];
  vec2 local = px - rect.xy;
  float maxR = min(rect.z, rect.w);
  float smoothR = min(maxR, u_radii[idx] + u_rimWidth * 0.35);
  return sdRoundedBox(local, rect.zw, smoothR);
}

vec3 evalGlowBg(vec2 px) {
  vec2 uv = px / max(u_resolution, vec2(1.0));
  float t = u_time * 0.45;
  vec2 p1 = vec2(0.24 + 0.18 * sin(t * 0.9), 0.35 + 0.22 * cos(t * 0.7));
  vec2 p2 = vec2(0.76 + 0.16 * cos(t * 0.8), 0.65 + 0.20 * sin(t * 1.1));
  vec2 p3 = vec2(0.50 + 0.24 * sin(t * 0.6 + 1.4), 0.45 + 0.25 * cos(t * 0.85));

  float d1 = length((uv - p1) * vec2(1.3, 1.0));
  float d2 = length((uv - p2) * vec2(1.2, 1.0));
  float d3 = length((uv - p3) * vec2(1.4, 1.0));

  vec3 base = vec3(0.035, 0.038, 0.048);
  vec3 crimson = vec3(0.58, 0.05, 0.09) * exp(-d1 * d1 * 4.2);
  vec3 slate = vec3(0.10, 0.18, 0.34) * exp(-d2 * d2 * 3.8);
  vec3 warm = vec3(0.26, 0.14, 0.22) * exp(-d3 * d3 * 4.6);

  float band = 0.04 * sin(uv.x * 5.0 + t) * cos(uv.y * 4.0 - t * 0.7);
  return clamp(base + crimson + slate + warm + vec3(band * 0.4), 0.0, 1.0);
}

vec3 sampleBackground(vec2 px) {
  if (u_hasImage == 1 && u_imageSize.x > 0.0 && u_imageSize.y > 0.0) {
    vec2 res = max(u_resolution, vec2(1.0));
    float scale = max(res.x / u_imageSize.x, res.y / u_imageSize.y);
    vec2 drawSize = u_imageSize * scale;
    vec2 uv = (px - 0.5 * (res - drawSize)) / drawSize;
    uv = clamp(uv, 0.001, 0.999);
    return texture(u_image, vec2(uv.x, 1.0 - uv.y)).rgb;
  }
  return evalGlowBg(px);
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, u_resolution.y - gl_FragCoord.y);
  vec3 bgCol = sampleBackground(px);

  if (u_count <= 0) {
    outColor = vec4(bgCol, 1.0);
    return;
  }

  float minD = 1e6;
  int bestIdx = 0;
  float shadowAccum = 0.0;

  for (int i = 0; i < MAX_SHAPES; i++) {
    if (i >= u_count) break;
    vec4 rect = u_rects[i];
    float r = min(u_radii[i], min(rect.z, rect.w));
    float d = sdRoundedBox(px - rect.xy, rect.zw, r);
    if (d < minD) {
      minD = d;
      bestIdx = i;
    }
    vec2 shadowOffset = vec2(0.0, 7.0);
    float dShad = sdRoundedBox(px - rect.xy - shadowOffset, rect.zw + vec2(2.0), r + 2.0);
    float sh = 1.0 - smoothstep(-2.0, 22.0, dShad);
    shadowAccum = max(shadowAccum, sh * 0.62);
  }

  vec3 canvasCol = bgCol * (1.0 - shadowAccum);

  if (minD > 1.5) {
    outColor = vec4(canvasCol, 1.0);
    return;
  }

  vec4 bestRect = u_rects[bestIdx];
  vec2 centre = bestRect.xy;
  vec2 localPos = px - centre;

  float distInside = max(-minD, 0.0);
  float rw = max(u_rimWidth, 1.0);
  float t = clamp(distInside / rw, 0.0, 1.0);
  float omt = 1.0 - t;
  float m = 1.0 - sqrt(max(0.0, 1.0 - omt * omt));

  float eps = 1.5;
  float gx = sdShapeRounder(px + vec2(eps, 0.0), bestIdx) - sdShapeRounder(px - vec2(eps, 0.0), bestIdx);
  float gy = sdShapeRounder(px + vec2(0.0, eps), bestIdx) - sdShapeRounder(px - vec2(0.0, eps), bestIdx);
  vec2 n = vec2(gx, gy);
  float nLen = length(n);
  n = nLen > 1e-4 ? n / nLen : vec2(0.0, -1.0);

  vec2 magPos = centre + localPos / max(u_zoom, 0.1);
  vec2 bendOffset = -n * m * rw * u_bend;

  float colR = sampleBackground(magPos + bendOffset * (1.0 - u_dispersion)).r;
  float colG = sampleBackground(magPos + bendOffset).g;
  float colB = sampleBackground(magPos + bendOffset * (1.0 + u_dispersion)).b;
  vec3 glassCol = vec3(colR, colG, colB);

  glassCol -= max(glassCol - 0.58, 0.0) * 0.7;

  float rimBand = 1.0 - smoothstep(0.0, max(6.0, rw * 0.24), distInside);
  vec2 lightVec = u_pointer - px;
  float lLen = length(lightVec);
  vec2 lightDir = lLen > 1e-3 ? lightVec / lLen : normalize(vec2(-0.4, -0.9));

  float primaryRim = pow(max(dot(n, lightDir), 0.0), 5.0);
  float oppositeRim = pow(max(dot(-n, lightDir), 0.0), 5.0) * 0.32;
  glassCol += vec3(0.95, 0.97, 1.0) * (primaryRim + oppositeRim) * rimBand * u_highlight;
  glassCol += vec3(0.04, 0.045, 0.06) * (1.0 - rimBand * 0.5);

  float edgeMask = smoothstep(0.5, -0.5, minD);
  vec3 finalCol = mix(canvasCol, clamp(glassCol, 0.0, 1.0), edgeMask);
  outColor = vec4(finalCol, 1.0);
}`;

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(sh) || "Shader compile error";
    gl.deleteShader(sh);
    throw new Error(info);
  }
  return sh;
}

function parseRadiusPx(raw, width, height) {
  if (!raw) return 0;
  const firstToken = String(raw).trim().split(/\s+/)[0].split("/")[0];
  if (!firstToken) return 0;
  if (firstToken.endsWith("%")) {
    const pct = parseFloat(firstToken);
    if (!Number.isFinite(pct)) return 0;
    return Math.min(width, height) * (pct / 100);
  }
  const px = parseFloat(firstToken);
  return Number.isFinite(px) ? px : 0;
}

function applyCssFallback(elements) {
  const saved = [];
  for (const el of elements) {
    saved.push({
      el,
      bg: el.style.background,
      bgColor: el.style.backgroundColor,
      backdrop: el.style.backdropFilter,
      webkitBackdrop: el.style.webkitBackdropFilter,
      shadow: el.style.boxShadow
    });
    el.style.background = "rgba(255, 255, 255, 0.08)";
    el.style.backdropFilter = "blur(18px) saturate(1.6)";
    el.style.webkitBackdropFilter = "blur(18px) saturate(1.6)";
    el.style.boxShadow =
      "inset 0 1px 0 rgba(255, 255, 255, 0.24), 0 10px 26px rgba(0, 0, 0, 0.82)";
  }
  return saved;
}

export function createLiquidGlass(area, initialOptions = {}) {
  if (!area || typeof window === "undefined") {
    return { set() {}, refresh() {}, destroy() {} };
  }

  let opts = { ...DEFAULTS, ...initialOptions };
  let destroyed = false;
  let rafId = 0;
  let inViewport = true;
  let tabVisible = document.visibilityState !== "hidden";
  let dirty = true;
  let bgImageEl = null;
  let bgImageReady = false;
  let bgTexture = null;

  const motionQuery = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  let reducedMotion = Boolean(motionQuery?.matches);

  const areaComputed = getComputedStyle(area);
  const prevPosition = area.style.position;
  const prevIsolation = area.style.isolation;
  const changedPos = areaComputed.position === "static";
  if (changedPos) area.style.position = "relative";
  area.style.isolation = "isolate";

  const glassStyleSaved = new Map();
  let glassEls = [];

  function syncElementStyles(useWebGlTransparency) {
    const found = Array.from(area.querySelectorAll("[data-glass]")).slice(0, MAX_SHAPES);
    for (const prevEl of glassStyleSaved.keys()) {
      if (!found.includes(prevEl)) {
        const s = glassStyleSaved.get(prevEl);
        prevEl.style.background = s.bg;
        prevEl.style.backgroundColor = s.bgColor;
        glassStyleSaved.delete(prevEl);
      }
    }
    for (const el of found) {
      if (!glassStyleSaved.has(el)) {
        glassStyleSaved.set(el, {
          bg: el.style.background,
          bgColor: el.style.backgroundColor
        });
      }
      if (useWebGlTransparency) {
        el.style.background = "transparent";
        el.style.backgroundColor = "transparent";
      }
    }
    glassEls = found;
  }

  const canvas = document.createElement("canvas");
  canvas.style.cssText =
    "position:absolute;inset:0;width:100%;height:100%;z-index:-1;pointer-events:none;display:block;border-radius:inherit;";
  canvas.setAttribute("aria-hidden", "true");

  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    powerPreference: "high-performance"
  });

  if (!gl) {
    syncElementStyles(false);
    const savedFallback = applyCssFallback(glassEls);
    const moFallback = new MutationObserver(() => {
      syncElementStyles(false);
      applyCssFallback(glassEls);
    });
    moFallback.observe(area, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-glass"] });
    return {
      set(next = {}) {
        opts = { ...opts, ...next };
      },
      refresh() {
        syncElementStyles(false);
        applyCssFallback(glassEls);
      },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        moFallback.disconnect();
        for (const s of savedFallback) {
          s.el.style.background = s.bg;
          s.el.style.backgroundColor = s.bgColor;
          s.el.style.backdropFilter = s.backdrop;
          s.el.style.webkitBackdropFilter = s.webkitBackdrop;
          s.el.style.boxShadow = s.shadow;
        }
        if (changedPos) area.style.position = prevPosition;
        area.style.isolation = prevIsolation;
      }
    };
  }

  area.prepend(canvas);
  syncElementStyles(true);

  let prog;
  let vbo;
  let vao;
  try {
    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog) || "Program link failed");
    }

    vao = gl.createVertexArray();
    vbo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );
    const posLoc = gl.getAttribLocation(prog, "a_pos");
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  } catch {
    canvas.remove();
    syncElementStyles(false);
    const savedFallback = applyCssFallback(glassEls);
    return {
      set(next = {}) {
        opts = { ...opts, ...next };
      },
      refresh() {},
      destroy() {
        for (const s of savedFallback) {
          s.el.style.background = s.bg;
          s.el.style.backgroundColor = s.bgColor;
          s.el.style.backdropFilter = s.backdrop;
          s.el.style.webkitBackdropFilter = s.webkitBackdrop;
          s.el.style.boxShadow = s.shadow;
        }
        if (changedPos) area.style.position = prevPosition;
        area.style.isolation = prevIsolation;
      }
    };
  }

  const loc = {
    resolution: gl.getUniformLocation(prog, "u_resolution"),
    time: gl.getUniformLocation(prog, "u_time"),
    pointer: gl.getUniformLocation(prog, "u_pointer"),
    count: gl.getUniformLocation(prog, "u_count"),
    rects: gl.getUniformLocation(prog, "u_rects[0]"),
    radii: gl.getUniformLocation(prog, "u_radii[0]"),
    rimWidth: gl.getUniformLocation(prog, "u_rimWidth"),
    bend: gl.getUniformLocation(prog, "u_bend"),
    dispersion: gl.getUniformLocation(prog, "u_dispersion"),
    zoom: gl.getUniformLocation(prog, "u_zoom"),
    highlight: gl.getUniformLocation(prog, "u_highlight"),
    hasImage: gl.getUniformLocation(prog, "u_hasImage"),
    image: gl.getUniformLocation(prog, "u_image"),
    imageSize: gl.getUniformLocation(prog, "u_imageSize")
  };

  const rectsUniform = new Float32Array(MAX_SHAPES * 4);
  const radiiUniform = new Float32Array(MAX_SHAPES);
  let areaWidth = Math.max(1, area.clientWidth);
  let areaHeight = Math.max(1, area.clientHeight);
  let pointerX = areaWidth * 0.35;
  let pointerY = areaHeight * 0.2;
  let pointerSet = false;

  function loadBackgroundImage(src) {
    bgImageReady = false;
    bgImageEl = null;
    if (!src) {
      dirty = true;
      return;
    }
    const uploadImg = (img) => {
      if (destroyed) return;
      if (!bgTexture) bgTexture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, bgTexture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      bgImageEl = img;
      bgImageReady = true;
      dirty = true;
      scheduleLoop();
    };
    if (typeof src === "string") {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => uploadImg(img);
      img.src = src;
    } else if (src instanceof HTMLImageElement && src.complete) {
      uploadImg(src);
    }
  }

  if (opts.image) loadBackgroundImage(opts.image);

  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(1, Math.round(area.clientWidth));
    const h = Math.max(1, Math.round(area.clientHeight));
    areaWidth = w;
    areaHeight = h;
    if (!pointerSet) {
      pointerX = w * 0.32;
      pointerY = 0;
    }
    const targetW = Math.max(1, Math.round(w * dpr));
    const targetH = Math.max(1, Math.round(h * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
      dirty = true;
    }
  }

  const startMs = performance.now();

  function drawFrame(nowMs) {
    rafId = 0;
    if (destroyed || !inViewport || !tabVisible) return;

    const isStaticMode = reducedMotion || Boolean(opts.image && bgImageReady);
    if (isStaticMode && !dirty) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const areaRect = area.getBoundingClientRect();
    if (areaRect.width <= 0 || areaRect.height <= 0) {
      if (!isStaticMode) scheduleLoop();
      return;
    }

    resizeCanvas();
    const cw = canvas.width;
    const ch = canvas.height;
    gl.viewport(0, 0, cw, ch);

    let count = 0;
    for (let i = 0; i < glassEls.length && count < MAX_SHAPES; i += 1) {
      const el = glassEls[i];
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      const cx = (r.left - areaRect.left + r.width * 0.5) * dpr;
      const cy = (r.top - areaRect.top + r.height * 0.5) * dpr;
      const hw = r.width * 0.5 * dpr;
      const hh = r.height * 0.5 * dpr;
      const base = count * 4;
      rectsUniform[base] = cx;
      rectsUniform[base + 1] = cy;
      rectsUniform[base + 2] = hw;
      rectsUniform[base + 3] = hh;

      const cs = getComputedStyle(el);
      const radPx = parseRadiusPx(cs.borderTopLeftRadius || cs.borderRadius, r.width, r.height) * dpr;
      radiiUniform[count] = Math.min(Math.min(hw, hh), Math.max(0, radPx));
      count += 1;
    }

    gl.useProgram(prog);
    gl.bindVertexArray(vao);
    gl.uniform2f(loc.resolution, cw, ch);
    gl.uniform1f(loc.time, reducedMotion ? 0.0 : (nowMs - startMs) * 0.001);
    gl.uniform2f(loc.pointer, pointerX * dpr, pointerY * dpr);
    gl.uniform1i(loc.count, count);
    gl.uniform4fv(loc.rects, rectsUniform);
    gl.uniform1fv(loc.radii, radiiUniform);
    gl.uniform1f(loc.rimWidth, (Number(opts.rimWidth) || DEFAULTS.rimWidth) * dpr);
    gl.uniform1f(loc.bend, Number(opts.bend) ?? DEFAULTS.bend);
    gl.uniform1f(loc.dispersion, Number(opts.dispersion) ?? DEFAULTS.dispersion);
    gl.uniform1f(loc.zoom, Number(opts.zoom) ?? DEFAULTS.zoom);
    gl.uniform1f(loc.highlight, Number(opts.highlight) ?? DEFAULTS.highlight);

    if (bgImageReady && bgTexture && bgImageEl) {
      gl.uniform1i(loc.hasImage, 1);
      gl.uniform2f(loc.imageSize, bgImageEl.naturalWidth || areaWidth, bgImageEl.naturalHeight || areaHeight);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, bgTexture);
      gl.uniform1i(loc.image, 0);
    } else {
      gl.uniform1i(loc.hasImage, 0);
      gl.uniform2f(loc.imageSize, 0, 0);
    }

    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);
    dirty = false;

    if (!isStaticMode && inViewport && tabVisible) {
      scheduleLoop();
    }
  }

  function scheduleLoop() {
    if (destroyed || rafId || !inViewport || !tabVisible) return;
    rafId = requestAnimationFrame(drawFrame);
  }

  const onPointerMove = (evt) => {
    const r = area.getBoundingClientRect();
    pointerX = evt.clientX - r.left;
    pointerY = evt.clientY - r.top;
    pointerSet = true;
    dirty = true;
    scheduleLoop();
  };

  const onVisibility = () => {
    tabVisible = document.visibilityState !== "hidden";
    if (tabVisible && inViewport) {
      dirty = true;
      scheduleLoop();
    } else if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  };

  const onMotionChange = (evt) => {
    reducedMotion = Boolean(evt.matches);
    dirty = true;
    scheduleLoop();
  };

  window.addEventListener("pointermove", onPointerMove, { passive: true });
  document.addEventListener("visibilitychange", onVisibility);
  motionQuery?.addEventListener?.("change", onMotionChange);

  const io = typeof IntersectionObserver !== "undefined"
    ? new IntersectionObserver(
        (entries) => {
          inViewport = entries.some((e) => e.isIntersecting);
          if (inViewport && tabVisible) {
            dirty = true;
            scheduleLoop();
          } else if (rafId) {
            cancelAnimationFrame(rafId);
            rafId = 0;
          }
        },
        { threshold: 0.01 }
      )
    : null;
  io?.observe(area);

  const ro = typeof ResizeObserver !== "undefined"
    ? new ResizeObserver(() => {
        resizeCanvas();
        dirty = true;
        scheduleLoop();
      })
    : null;
  ro?.observe(area);

  const mo = new MutationObserver(() => {
    syncElementStyles(true);
    dirty = true;
    scheduleLoop();
  });
  mo.observe(area, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-glass"] });

  resizeCanvas();
  scheduleLoop();

  return {
    set(nextOptions = {}) {
      if (destroyed) return;
      const prevImg = opts.image;
      opts = { ...opts, ...nextOptions };
      if ("image" in nextOptions && nextOptions.image !== prevImg) {
        loadBackgroundImage(nextOptions.image);
      }
      dirty = true;
      scheduleLoop();
    },
    refresh() {
      if (destroyed) return;
      syncElementStyles(true);
      resizeCanvas();
      dirty = true;
      scheduleLoop();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      io?.disconnect();
      ro?.disconnect();
      mo.disconnect();
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("visibilitychange", onVisibility);
      motionQuery?.removeEventListener?.("change", onMotionChange);

      for (const [el, s] of glassStyleSaved.entries()) {
        el.style.background = s.bg;
        el.style.backgroundColor = s.bgColor;
      }
      glassStyleSaved.clear();

      if (bgTexture) gl.deleteTexture(bgTexture);
      gl.deleteBuffer(vbo);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(prog);
      canvas.remove();
      if (changedPos) area.style.position = prevPosition;
      area.style.isolation = prevIsolation;
    }
  };
}

if (typeof window !== "undefined") {
  window.createLiquidGlass = createLiquidGlass;
}
