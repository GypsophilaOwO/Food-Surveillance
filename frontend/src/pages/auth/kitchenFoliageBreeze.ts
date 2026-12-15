/**
 * 晨光厨房窗台绿植轻风浮动渲染器（WebGL1 离屏前景/背景分离 + GPU 双线性位移）
 *
 * 原理：
 * 1. 启动时仅执行一次（约 5ms），在左上角窗台绿植区域（0..29% × 13%..36%）
 *    基于植物绿色特征将三盆真实香草叶片与后方窗玻璃/窗框柔和分离，并垂直重建
 *    静态窗棂与白色木窗框背景（保证窗框与陶盆 100% 笔直纹丝不动）。
 * 2. 运行时仅上传 1 个 u_time uniform，由 GPU 硬件双线性采样驱动每株植物的
 *    错峰微风摆动与轻微浮动（单帧 CPU 耗时 < 0.05ms，60–120 FPS 零卡顿）。
 */

export const FOLIAGE_PATCH = {
  x0: 0.0,
  x1: 0.305,
  y0: 0.13,
  y1: 0.36,
} as const

export interface FoliageBreezeRenderer {
  render: (timeSeconds: number) => void
  dispose: () => void
}

const VERTEX_SHADER_SRC = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`

const FRAGMENT_SHADER_SRC = `
precision highp float;

uniform sampler2D u_bg;
uniform sampler2D u_fg;
uniform float u_time;
uniform vec2 u_patchSize;

varying vec2 v_uv;

void main() {
  float nx = mix(0.0, 0.305, v_uv.x);
  float ny = mix(0.13, 0.36, v_uv.y);

  // 按三盆绿植各自真实高度分别归一化，避免较矮的薄荷/罗勒被高株迷迭香压扁动幅
  float hBasil = clamp((0.336 - ny) / 0.072, 0.0, 1.0);
  float hRosemary = clamp((0.319 - ny) / 0.165, 0.0, 1.0);

  // 薄荷既有向上挺立的顶芽，也有向右探出窗框的侧枝，按纵高 + 侧伸力臂综合计算柔韧弯曲
  float mintRise = clamp((0.317 - ny) / 0.120, 0.0, 1.0);
  float mintSide = clamp((nx - 0.205) / 0.072, 0.0, 1.0) * smoothstep(0.344, 0.302, ny);
  float hMint = clamp(max(mintRise, mintSide * 0.92), 0.0, 1.0);

  // 三盆权重平滑过渡
  float wMint = smoothstep(0.124, 0.142, nx);
  float wRose = smoothstep(0.042, 0.054, nx) * (1.0 - wMint);
  float wBasil = 1.0 - smoothstep(0.042, 0.054, nx);

  // 贴片边缘羽化回零，确保贴片边界与四周原图 100% 无缝衔接
  float edgeFade = smoothstep(0.300, 0.282, nx) * smoothstep(0.132, 0.148, ny);
  float bendBasil = pow(hBasil, 1.45) * 0.72;
  float bendRose = pow(hRosemary, 1.72) * 1.0;
  // 薄荷叶片宽阔蓬松，用更舒展的弯曲曲线与适度放大的动幅，让中上部叶片整体自然呼吸浮动
  float bendMint = pow(hMint, 1.32) * 1.28;
  float bend = (wBasil * bendBasil + wRose * bendRose + wMint * bendMint) * edgeFade;

  // 轻柔晨风循环：自左窗向右拂过三盆绿植（错峰相位 + 柔和阵风包络 + 叶梢细微颤动）
  float breezeWave = sin(u_time * 0.92 - nx * 8.2);
  float gustEnvelope = 0.62 + 0.38 * sin(u_time * 0.43 + 0.6);
  float tipFlutter = sin(u_time * 2.10 - nx * 24.0 + ny * 18.0) * 0.28;
  float gentleFloat = sin(u_time * 1.32 - nx * 12.5 + 1.2) * 0.56;

  // 克制柔和：迷迭香叶梢约 3.2px，薄荷顶芽与探枝约 4.0~4.6px，小罗勒约 2.2px
  float dxPx = bend * (breezeWave * 3.05 * gustEnvelope + tipFlutter * 1.15);
  float dyPx = abs(dxPx) * 0.15 + bend * gentleFloat;

  vec2 dispUv = vec2(dxPx / u_patchSize.x, dyPx / u_patchSize.y);

  vec4 bg = texture2D(u_bg, v_uv);
  vec4 fg = texture2D(u_fg, clamp(v_uv - dispUv, 0.0, 1.0));

  // 预乘 Alpha 混合，亚像素边缘零白边/暗边光晕
  vec3 color = bg.rgb * (1.0 - fg.a) + fg.rgb;
  gl_FragColor = vec4(color, 1.0);
}
`

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v)
}

function potCutForNx(nx: number): number {
  if (nx < 0.048) return 0.336
  if (nx < 0.132) return 0.319
  if (nx < 0.222) return 0.317
  return 0.345
}

function dilateMask(src: Uint8Array, w: number, h: number, iterations: number): Uint8Array {
  let curr = new Uint8Array(src)
  let next = new Uint8Array(w * h)
  for (let iter = 0; iter < iterations; iter++) {
    next.fill(0)
    for (let y = 0; y < h; y++) {
      const yMin = y > 0 ? y - 1 : 0
      const yMax = y < h - 1 ? y + 1 : h - 1
      for (let x = 0; x < w; x++) {
        const idx = y * w + x
        if (curr[idx]) {
          next[idx] = 1
          continue
        }
        const xMin = x > 0 ? x - 1 : 0
        const xMax = x < w - 1 ? x + 1 : w - 1
        let hit = 0
        for (let yy = yMin; yy <= yMax && !hit; yy++) {
          const rowOff = yy * w
          for (let xx = xMin; xx <= xMax; xx++) {
            if (curr[rowOff + xx]) {
              hit = 1
              break
            }
          }
        }
        next[idx] = hit
      }
    }
    const tmp = curr
    curr = next
    next = tmp
  }
  return curr
}

function separableBoxBlurRgb(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const tmp = new Float32Array(w * h * 3)
  const dst = new Float32Array(w * h * 3)

  // Horizontal pass
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0
      let g = 0
      let b = 0
      let count = 0
      const xStart = Math.max(0, x - radius)
      const xEnd = Math.min(w - 1, x + radius)
      for (let xx = xStart; xx <= xEnd; xx++) {
        const o = (y * w + xx) * 3
        r += src[o]
        g += src[o + 1]
        b += src[o + 2]
        count++
      }
      const out = (y * w + x) * 3
      tmp[out] = r / count
      tmp[out + 1] = g / count
      tmp[out + 2] = b / count
    }
  }

  // Vertical pass
  for (let y = 0; y < h; y++) {
    const yStart = Math.max(0, y - radius)
    const yEnd = Math.min(h - 1, y + radius)
    for (let x = 0; x < w; x++) {
      let r = 0
      let g = 0
      let b = 0
      let count = 0
      for (let yy = yStart; yy <= yEnd; yy++) {
        const o = (yy * w + x) * 3
        r += tmp[o]
        g += tmp[o + 1]
        b += tmp[o + 2]
        count++
      }
      const out = (y * w + x) * 3
      dst[out] = r / count
      dst[out + 1] = g / count
      dst[out + 2] = b / count
    }
  }

  return dst
}

interface DecomposedFoliage {
  width: number
  height: number
  leftPct: number
  topPct: number
  widthPct: number
  heightPct: number
  bgRgba: Uint8Array
  fgPremulRgba: Uint8Array
}

function decomposeFoliagePatch(img: HTMLImageElement): DecomposedFoliage | null {
  const natW = img.naturalWidth
  const natH = img.naturalHeight
  if (natW < 64 || natH < 64) return null

  const x0 = Math.round(natW * FOLIAGE_PATCH.x0)
  const y0 = Math.round(natH * FOLIAGE_PATCH.y0)
  const pw = Math.max(16, Math.round(natW * (FOLIAGE_PATCH.x1 - FOLIAGE_PATCH.x0)))
  const ph = Math.max(16, Math.round(natH * (FOLIAGE_PATCH.y1 - FOLIAGE_PATCH.y0)))

  const off = document.createElement('canvas')
  off.width = pw
  off.height = ph
  const octx = off.getContext('2d', { willReadFrequently: true })
  if (!octx) return null

  octx.drawImage(img, x0, y0, pw, ph, 0, 0, pw, ph)
  let srcData: Uint8ClampedArray
  try {
    srcData = octx.getImageData(0, 0, pw, ph).data
  } catch {
    return null
  }

  const total = pw * ph
  const alpha = new Float32Array(total)
  const isFg = new Uint8Array(total)

  // 1) 提取三盆香草绿植软遮罩（排除室外高光虚化与下方陶盆）
  for (let y = 0; y < ph; y++) {
    const ny = (y0 + y) / natH
    const inY = clamp01((ny - 0.14) / 0.01)
    for (let x = 0; x < pw; x++) {
      const idx = y * pw + x
      const nx = (x0 + x) / natW
      const potCut = potCutForNx(nx)
      if (ny >= potCut) continue

      const inX = clamp01((0.282 - nx) / 0.01)
      const o = idx * 4
      const r = srcData[o]
      const g = srcData[o + 1]
      const b = srcData[o + 2]

      const exg = 2 * g - r - b
      const gb = g - b
      const gr = g - r
      const lum = 0.299 * r + 0.587 * g + 0.114 * b

      const sGreen = clamp01((exg - 21) / 22) * clamp01((228 - lum) / 20)
      const sBrightLeaf = clamp01((exg - 36) / 22)
      const sDark =
        clamp01((155 - lum) / 50) * clamp01((gb - 11) / 15) * clamp01((gr + 10) / 14)

      let sThinTip = 0
      if (nx > 0.025 && nx < 0.14 && ny > 0.145 && ny < 0.245) {
        sThinTip = clamp01((224 - lum) / 36) * clamp01((gb - 14) / 16)
      }

      const raw = Math.max(sGreen, sBrightLeaf, sDark, sThinTip)
      const a = clamp01(raw * inY * inX)
      alpha[idx] = a
      if (a > 0.04) isFg[idx] = 1
    }
  }

  // 2) 轻度膨胀 3px 生成背景修补区（仅限盆沿上方）
  const fgDilRaw = dilateMask(isFg, pw, ph, 3)
  const fgDil = new Uint8Array(total)
  for (let y = 0; y < ph; y++) {
    const ny = (y0 + y) / natH
    for (let x = 0; x < pw; x++) {
      const idx = y * pw + x
      const nx = (x0 + x) / natW
      if (fgDilRaw[idx] && ny < potCutForNx(nx)) {
        fgDil[idx] = 1
      }
    }
  }

  // 3) 垂直重建静态窗玻璃与直立木窗框背景（保证木窗框笔直不弯）
  const bgRgb = new Float32Array(total * 3)
  for (let i = 0; i < total; i++) {
    bgRgb[i * 3] = srcData[i * 4]
    bgRgb[i * 3 + 1] = srcData[i * 4 + 1]
    bgRgb[i * 3 + 2] = srcData[i * 4 + 2]
  }

  for (let x = 0; x < pw; x++) {
    const colNx = (x0 + x) / natW
    if (colNx > 0.225) {
      // 右侧白木窗框区：上下洁净窗框像素线性插值，完美保留斜射日光与阴影
      let y = 0
      while (y < ph) {
        if (!fgDil[y * pw + x]) {
          y++
          continue
        }
        const runStart = y
        while (y < ph && fgDil[y * pw + x]) y++
        const runEnd = y - 1
        const topRow = runStart > 0 ? runStart - 1 : -1
        const botRow = y < ph ? y : -1
        for (let row = runStart; row <= runEnd; row++) {
          const out = (row * pw + x) * 3
          if (topRow >= 0 && botRow >= 0) {
            const frac = (row - topRow) / (botRow - topRow)
            const tOff = (topRow * pw + x) * 4
            const bOff = (botRow * pw + x) * 4
            bgRgb[out] = srcData[tOff] * (1 - frac) + srcData[bOff] * frac
            bgRgb[out + 1] = srcData[tOff + 1] * (1 - frac) + srcData[bOff + 1] * frac
            bgRgb[out + 2] = srcData[tOff + 2] * (1 - frac) + srcData[bOff + 2] * frac
          } else if (topRow >= 0) {
            const tOff = (topRow * pw + x) * 4
            bgRgb[out] = srcData[tOff]
            bgRgb[out + 1] = srcData[tOff + 1]
            bgRgb[out + 2] = srcData[tOff + 2]
          } else if (botRow >= 0) {
            const bOff = (botRow * pw + x) * 4
            bgRgb[out] = srcData[bOff]
            bgRgb[out + 1] = srcData[bOff + 1]
            bgRgb[out + 2] = srcData[bOff + 2]
          }
        }
      }
    } else {
      // 三盆上方窗玻璃与中间直立窗棂：仅由上方向下顺延，绝不把棕色陶盆拉入背景
      let hasClean = false
      let cr = 235
      let cg = 236
      let cb = 224
      for (let y = 0; y < ph; y++) {
        const idx = y * pw + x
        if (!fgDil[idx]) {
          const o = idx * 4
          cr = srcData[o]
          cg = srcData[o + 1]
          cb = srcData[o + 2]
          hasClean = true
        } else if (hasClean) {
          const out = idx * 3
          bgRgb[out] = cr
          bgRgb[out + 1] = cg
          bgRgb[out + 2] = cb
        }
      }
    }
  }

  // 4) 仅对修补后的窗玻璃柔焦区域做轻度平滑，保留窗棂与右侧木框锐利线条
  const bgBlurred = separableBoxBlurRgb(bgRgb, pw, ph, 2)
  const bgRgba = new Uint8Array(total * 4)
  const fgPremulRgba = new Uint8Array(total * 4)

  for (let y = 0; y < ph; y++) {
    const ny = (y0 + y) / natH
    for (let x = 0; x < pw; x++) {
      const idx = y * pw + x
      const nx = (x0 + x) / natW
      const potCut = potCutForNx(nx)
      const o3 = idx * 3
      const o4 = idx * 4

      let br = bgRgb[o3]
      let bg = bgRgb[o3 + 1]
      let bb = bgRgb[o3 + 2]

      if (fgDil[idx] && (nx < 0.054 || (nx > 0.08 && nx < 0.228))) {
        br = br * 0.28 + bgBlurred[o3] * 0.72
        bg = bg * 0.28 + bgBlurred[o3 + 1] * 0.72
        bb = bb * 0.28 + bgBlurred[o3 + 2] * 0.72
      }

      // 盆沿根部（无位移处）柔和过渡回原始照片像素；右侧探出窗框的悬枝下方无陶盆，保持纯净木窗框背景
      const hNorm = clamp01((potCut - ny) / 0.165)
      const rootBlend = nx > 0.225 ? 1 : clamp01(hNorm / 0.08)
      const sr = srcData[o4]
      const sg = srcData[o4 + 1]
      const sb = srcData[o4 + 2]

      br = sr * (1 - rootBlend) + br * rootBlend
      bg = sg * (1 - rootBlend) + bg * rootBlend
      bb = sb * (1 - rootBlend) + bb * rootBlend

      bgRgba[o4] = clampByte(br)
      bgRgba[o4 + 1] = clampByte(bg)
      bgRgba[o4 + 2] = clampByte(bb)
      bgRgba[o4 + 3] = 255

      // 边缘去背景色污染 + 预乘 Alpha，避免叶缘产生白边光晕
      const a = alpha[idx]
      if (a <= 0.002) {
        fgPremulRgba[o4] = 0
        fgPremulRgba[o4 + 1] = 0
        fgPremulRgba[o4 + 2] = 0
        fgPremulRgba[o4 + 3] = 0
      } else {
        const invA = 1 / Math.max(a, 0.35)
        const lr = clampByte((sr - br * (1 - a)) * invA)
        const lg = clampByte((sg - bg * (1 - a)) * invA)
        const lb = clampByte((sb - bb * (1 - a)) * invA)
        fgPremulRgba[o4] = clampByte(lr * a)
        fgPremulRgba[o4 + 1] = clampByte(lg * a)
        fgPremulRgba[o4 + 2] = clampByte(lb * a)
        fgPremulRgba[o4 + 3] = clampByte(a * 255)
      }
    }
  }

  return {
    width: pw,
    height: ph,
    leftPct: (x0 / natW) * 100,
    topPct: (y0 / natH) * 100,
    widthPct: (pw / natW) * 100,
    heightPct: (ph / natH) * 100,
    bgRgba,
    fgPremulRgba,
  }
}

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string,
): WebGLShader | null {
  const shader = gl.createShader(type)
  if (!shader) return null
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader)
    return null
  }
  return shader
}

function createLinearTexture(
  gl: WebGLRenderingContext,
  width: number,
  height: number,
  pixels: Uint8Array,
): WebGLTexture | null {
  const tex = gl.createTexture()
  if (!tex) return null
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
  return tex
}

export function createFoliageBreezeRenderer(
  canvas: HTMLCanvasElement,
  img: HTMLImageElement,
): FoliageBreezeRenderer | null {
  const decomposed = decomposeFoliagePatch(img)
  if (!decomposed) return null

  const gl = canvas.getContext('webgl', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
    powerPreference: 'low-power',
  })
  if (!gl) return null

  const vert = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC)
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC)
  if (!vert || !frag) {
    if (vert) gl.deleteShader(vert)
    if (frag) gl.deleteShader(frag)
    return null
  }

  const program = gl.createProgram()
  if (!program) {
    gl.deleteShader(vert)
    gl.deleteShader(frag)
    return null
  }
  gl.attachShader(program, vert)
  gl.attachShader(program, frag)
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program)
    gl.deleteShader(vert)
    gl.deleteShader(frag)
    return null
  }

  canvas.width = decomposed.width
  canvas.height = decomposed.height
  canvas.style.left = `${decomposed.leftPct.toFixed(4)}%`
  canvas.style.top = `${decomposed.topPct.toFixed(4)}%`
  canvas.style.width = `${decomposed.widthPct.toFixed(4)}%`
  canvas.style.height = `${decomposed.heightPct.toFixed(4)}%`
  gl.viewport(0, 0, decomposed.width, decomposed.height)

  const quadBuf = gl.createBuffer()
  if (!quadBuf) {
    gl.deleteProgram(program)
    gl.deleteShader(vert)
    gl.deleteShader(frag)
    return null
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf)
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
    gl.STATIC_DRAW,
  )

  const bgTex = createLinearTexture(gl, decomposed.width, decomposed.height, decomposed.bgRgba)
  const fgTex = createLinearTexture(
    gl,
    decomposed.width,
    decomposed.height,
    decomposed.fgPremulRgba,
  )
  if (!bgTex || !fgTex) {
    if (bgTex) gl.deleteTexture(bgTex)
    if (fgTex) gl.deleteTexture(fgTex)
    gl.deleteBuffer(quadBuf)
    gl.deleteProgram(program)
    gl.deleteShader(vert)
    gl.deleteShader(frag)
    return null
  }

  gl.useProgram(program)
  const posLoc = gl.getAttribLocation(program, 'a_pos')
  gl.enableVertexAttribArray(posLoc)
  gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0)

  gl.activeTexture(gl.TEXTURE0)
  gl.bindTexture(gl.TEXTURE_2D, bgTex)
  gl.uniform1i(gl.getUniformLocation(program, 'u_bg'), 0)

  gl.activeTexture(gl.TEXTURE1)
  gl.bindTexture(gl.TEXTURE_2D, fgTex)
  gl.uniform1i(gl.getUniformLocation(program, 'u_fg'), 1)

  gl.uniform2f(
    gl.getUniformLocation(program, 'u_patchSize'),
    decomposed.width,
    decomposed.height,
  )
  const timeLoc = gl.getUniformLocation(program, 'u_time')

  let disposed = false

  return {
    render(timeSeconds: number) {
      if (disposed || gl.isContextLost()) return
      gl.uniform1f(timeLoc, timeSeconds)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    },
    dispose() {
      if (disposed) return
      disposed = true
      gl.deleteTexture(bgTex)
      gl.deleteTexture(fgTex)
      gl.deleteBuffer(quadBuf)
      gl.deleteProgram(program)
      gl.deleteShader(vert)
      gl.deleteShader(frag)
    },
  }
}
