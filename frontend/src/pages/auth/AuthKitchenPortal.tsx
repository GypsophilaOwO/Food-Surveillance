import { CodeReceipt, type Receipt } from './PasswordCenter'
import { usePasswords } from '@/context/PasswordContext'
import { publicSite } from '@/lib/publicSite'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import {
  ArrowRight,
  Eye,
  EyeOff,
  Fingerprint,
  Moon,
  RefreshCw,
  Sun,
  UserPlus,
} from 'lucide-react'
import sunlitKitchenHero from '@/assets/sunlit-kitchen-hero.jpg'
import { ApiError, request } from '@/api/client'
import {
  activationExpired, beginOwnerEnrollment, DevicePromptInterrupted,
  passkeyMessage, type OwnerActivation,
} from '@/api/passkeys'
import { BrandSeal } from '@/components/brand/BrandLogo'
import { useAuth } from '@/context/AuthContext'
import { useTheme } from '@/context/ThemeContext'
import { notify } from '@/lib/notify'
import { cn } from '@/lib/utils'
import {
  createFoliageBreezeRenderer,
  type FoliageBreezeRenderer,
} from '@/pages/auth/kitchenFoliageBreeze'
import type { DlHealthStatus, EarlyWarningBulletin, KnowledgeSummaryVO, OverviewStatsVO } from '@/types'

type AuthMode = 'login' | 'register'

const minimumLength = publicSite ? 10 : 6

const emptyRegistration = { username: '', password: '', realName: '', phone: '', email: '', department: '' }
const normalizePhone = (value: string) => value.trim().replace(/[\s-]+/g, '')

function registrationIssues({ username, password, realName, phone, email, department }: typeof emptyRegistration,
  invalidEmail: boolean) {
  const name = username.trim()
  return {
    username: name.length < 3 || name.length > 50 ? '用户名需为 3 到 50 个字符' : '',
    password: !password ? '请设置登录密码' : !password.trim() ? '密码不能全为空格'
      : password.length < minimumLength ? `密码至少 ${minimumLength} 个字符，还差 ${minimumLength - password.length} 个`
      : publicSite && new TextEncoder().encode(password).length > 72 ? '密码超过 72 个 UTF-8 字节，请缩短' : '',
    realname: realName.trim().length > 50 ? '姓名或称呼最多 50 个字符' : '',
    phone: phone.trim() && !/^1[3-9]\d{9}$/.test(normalizePhone(phone)) ? '请填写有效的 11 位手机号，或留空' : '',
    email: email.trim().length > 100 ? '邮箱最多 100 个字符' : invalidEmail ? '请填写有效的邮箱，或留空' : '',
    dept: department.trim().length > 100 ? '单位或部门最多 100 个字符' : '',
  }
}

function ConfirmationTime({ expiresAt }: { expiresAt: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const seconds = Math.max(0, Math.ceil((expiresAt - now) / 1000))
  return <span role="timer" className="shrink-0 font-mono text-xs tabular-nums">
    {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
  </span>
}

interface DiningStory {
  tag: string
  badge: string
  text: string
  tone: 'terracotta' | 'pine' | 'teal'
}

const DEFAULT_STORIES: DiningStory[] = [
  {
    tag: '餐盘示例',
    badge: '含花生提醒',
    text: '选择宫保鸡丁后，可查看配方中的花生与个人档案是否匹配。',
    tone: 'terracotta',
  },
  {
    tag: '份量示例',
    badge: '按克估算',
    text: '在餐盘中填写本次食用的克数，可重新估算全餐营养。',
    tone: 'pine',
  },
  {
    tag: '配料示例',
    badge: '核对原包装',
    text: '看到“不含花生”时，也要核对配料表和共用产线提示。',
    tone: 'teal',
  },
]



interface PublicStats {
  dishCount: number | null
  knowledgeCount: number | null
  dlOnline: boolean | null
  liveBulletin: EarlyWarningBulletin | null
}

interface TyndallShaft {
  x0: number
  y0: number
  wTop: number
  wBot: number
  dx: number
  dy: number
  intensity: number
  phase: number
}

interface SteamParticle {
  baseX: number
  life: number
  speed: number
  r0: number
  drift: number
  wobbleFreq: number
  wobbleAmp: number
  phase: number
  alpha: number
}

interface DustMote {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  phase: number
  twinkleSpeed: number
}

const TYNDALL_SHAFTS: readonly TyndallShaft[] = [
  { x0: 0.0, y0: 0.06, wTop: 0.09, wBot: 0.2, dx: 0.44, dy: 0.78, intensity: 0.21, phase: 0.0 },
  { x0: 0.07, y0: 0.0, wTop: 0.07, wBot: 0.17, dx: 0.5, dy: 0.84, intensity: 0.25, phase: 1.1 },
  { x0: 0.15, y0: 0.0, wTop: 0.1, wBot: 0.23, dx: 0.54, dy: 0.86, intensity: 0.27, phase: 2.3 },
  { x0: 0.22, y0: 0.03, wTop: 0.06, wBot: 0.15, dx: 0.52, dy: 0.8, intensity: 0.18, phase: 3.4 },
  { x0: 0.03, y0: 0.18, wTop: 0.08, wBot: 0.19, dx: 0.42, dy: 0.68, intensity: 0.16, phase: 4.5 },
  { x0: 0.18, y0: 0.1, wTop: 0.05, wBot: 0.14, dx: 0.56, dy: 0.75, intensity: 0.15, phase: 5.2 },
]

const STEAM_LANES = [0.102, 0.128, 0.154] as const
const STEAM_COUNT = 36
const DUST_COUNT = 48

function makeSoftGlowSprite(size: number, r: number, g: number, b: number): HTMLCanvasElement {
  const off = document.createElement('canvas')
  off.width = size
  off.height = size
  const octx = off.getContext('2d')
  if (!octx) return off
  const half = size / 2
  const grad = octx.createRadialGradient(half, half, size * 0.04, half, half, half)
  grad.addColorStop(0.0, `rgba(${r}, ${g}, ${b}, 0.92)`)
  grad.addColorStop(0.35, `rgba(${r}, ${g}, ${b}, 0.45)`)
  grad.addColorStop(0.72, `rgba(${r}, ${g}, ${b}, 0.12)`)
  grad.addColorStop(1.0, `rgba(${r}, ${g}, ${b}, 0)`)
  octx.fillStyle = grad
  octx.fillRect(0, 0, size, size)
  return off
}

function getSunbeamFactor(nx: number, ny: number): number {
  const dist = Math.abs(ny - (1.18 * nx + 0.06))
  const coneWidth = 0.22 + nx * 0.34
  if (nx < 0 || nx > 0.78 || ny > 0.88) return 0
  return Math.max(0, 1 - dist / coneWidth)
}

function spawnSteam(initLife = 0): SteamParticle {
  const lane = STEAM_LANES[Math.floor(Math.random() * STEAM_LANES.length)]
  return {
    baseX: lane + (Math.random() - 0.5) * 0.016,
    life: initLife,
    speed: 0.11 + Math.random() * 0.07,
    r0: 0.014 + Math.random() * 0.01,
    drift: 0.02 + Math.random() * 0.024,
    wobbleFreq: 2.1 + Math.random() * 1.8,
    wobbleAmp: 0.009 + Math.random() * 0.01,
    phase: Math.random() * Math.PI * 2,
    alpha: 0.19 + Math.random() * 0.15,
  }
}

function createDustMotes(): DustMote[] {
  return Array.from({ length: DUST_COUNT }, () => ({
    x: 0.02 + Math.random() * 0.72,
    y: 0.04 + Math.random() * 0.76,
    vx: 0.003 + Math.random() * 0.006,
    vy: -0.003 + Math.random() * 0.006,
    size: 2.8 + Math.random() * 4.2,
    phase: Math.random() * Math.PI * 2,
    twinkleSpeed: 1.2 + Math.random() * 2.0,
  }))
}

/**
 * 方案 B · 宣纸晨雾羽化渐融 × 东方朱泥印章 × 全幅自然晨光厨房（60fps 离屏贴片版）
 * 统一承载 /login 与 /register，切换登录/注册时厨房画面与光影零闪烁衔接。
 */
const brandLine = '用心看清每一味食材 · 温柔守护全家三餐'

export function AuthKitchenPortal() {
  const passwords = usePasswords()
  const { isAuthenticated, loading, login, loginOwner, register } = useAuth()
  const { theme, toggleTheme } = useTheme()
  const location = useLocation()
  const navigate = useNavigate()

  const isDark = theme === 'dark'
  const mode: AuthMode = location.pathname === '/register' ? 'register' : 'login'

  // 登录表单状态
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [pairing, setPairing] = useState(false)
  const [permit, setPermit] = useState('')
  const [activation, setActivation] = useState<OwnerActivation>()
  const [ownerNotice, setOwnerNotice] = useState('')
  const ownerLogin = publicSite && username.trim().toLowerCase() === 'admin'
  const [showLoginPwd, setShowLoginPwd] = useState(false)
  const [loginSubmitting, setLoginSubmitting] = useState(false)
  const loginBusy = useRef(false)

  const resetOwner = (begin = false) => {
    setPairing(begin)
    setPermit('')
    setActivation(undefined)
    setOwnerNotice('')
  }

  useEffect(() => {
    if (!activation || loginSubmitting) return
    const timer = window.setTimeout(() => {
      setActivation(undefined)
      setOwnerNotice(activationExpired)
    }, Math.max(0, activation.expiresAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [activation, loginSubmitting])

  // 注册表单状态
  const [regForm, setRegForm] = useState(emptyRegistration)
  const [invalidEmail, setInvalidEmail] = useState(false)
  const registerBusy = useRef(false)
  const [showRegPwd, setShowRegPwd] = useState(false)
  const [regSubmitting, setRegSubmitting] = useState(false)
  const [regChecked, setRegChecked] = useState(false)
  const [created, setCreated] = useState(false)
  const [registrationReceipt, setRegistrationReceipt] = useState<Receipt>()
  const issues = regChecked ? registrationIssues(regForm, invalidEmail) : null
  const fieldHint = 'text-xs leading-5 text-red-800 dark:text-red-300'

  // 接口未就绪时保留缺省状态，避免把演示数据量当作当前库的统计。
  const [stats, setStats] = useState<PublicStats>({
    dishCount: null,
    knowledgeCount: null,
    dlOnline: null,
    liveBulletin: null,
  })
  const [storyIdx, setStoryIdx] = useState(0)

  // 全幅厨房拉远视野 + 60fps 离屏贴片大气光影 + 窗台绿植微风引用（直接操作 DOM / Canvas，避免高频 React 重渲染）
  const stageRef = useRef<HTMLDivElement | null>(null)
  const bgViewportRef = useRef<HTMLDivElement | null>(null)
  const worldLayerRef = useRef<HTMLDivElement | null>(null)
  const heroImgRef = useRef<HTMLImageElement | null>(null)
  const foliageCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const isDarkRef = useRef(isDark)

  useEffect(() => {
    isDarkRef.current = isDark
  }, [isDark])

  const stories = useMemo<DiningStory[]>(() => {
    if (!stats.liveBulletin?.title) return DEFAULT_STORIES
    return [
      {
        tag: '实时食安播报',
        badge:
          stats.liveBulletin.level === 'URGENT'
            ? '紧急提醒'
            : stats.liveBulletin.level === 'WARNING'
              ? '重点提醒'
              : '平台通告',
        text: stats.liveBulletin.title,
        tone: 'terracotta',
      },
      ...DEFAULT_STORIES,
    ]
  }, [stats.liveBulletin])

  // 各项独立显示，慢请求不阻塞已有的结果。离开登录页时取消其余请求。
  useEffect(() => {
    if (loading || isAuthenticated) return
    const controller = new AbortController()
    const { signal } = controller
    async function load<T>(url: string, pick: (data: T) => Partial<PublicStats>) {
      const data = await request.get<T>(url, { silentError: true, signal }).catch(() => null)
      if (data == null || signal.aborted) return
      const patch = pick(data)
      setStats(prev => ({ ...prev, ...patch }))
    }
    void load<OverviewStatsVO>('/ml-inspection/overview-stats', overview => ({
      dishCount: overview.totalDishes ?? null,
    }))
    void load<KnowledgeSummaryVO>('/cross-hazard/knowledge-summary', kb => ({
      knowledgeCount: (kb.crossRuleCount ?? 0) + (kb.additiveCount ?? 0)
        + (kb.drugConflictCount ?? 0) + (kb.hazardGuideCount ?? 0),
    }))
    void load<DlHealthStatus>('/ml-inspection/dl-health', health => ({
      dlOnline: health.status === 'UP' && !health.forceRuleFallback
        && (!publicSite || Boolean(health.cudaAvailable && health.device?.startsWith('cuda')))
        && Boolean(health.cnFoodModelLoaded && health.usFoodModelLoaded && health.inspectionModelLoaded),
    }))
    void load<EarlyWarningBulletin[]>('/bulletin/active', bulletins => ({
      liveBulletin: Array.isArray(bulletins) ? bulletins[0] ?? null : null,
    }))
    return () => controller.abort()
  }, [loading, isAuthenticated])

  // 左侧餐桌轻提示自动轮播
  useEffect(() => {
    const timer = window.setInterval(() => {
      setStoryIdx((i) => (i + 1) % stories.length)
    }, 5800)
    return () => window.clearInterval(timer)
  }, [stories.length])

  // 拉远开阔视野 + 帧率无关临界阻尼延迟跟随 + 60fps 离屏柔雾贴片（零 ctx.filter，尊重 prefers-reduced-motion）
  useEffect(() => {
    const stageEl = stageRef.current
    const viewportEl = bgViewportRef.current
    const worldEl = worldLayerRef.current
    const canvasEl = canvasRef.current
    if (!stageEl || !viewportEl || !worldEl || !canvasEl) return

    const ctx = canvasEl.getContext('2d', { alpha: true })
    if (!ctx) return

    let vw = 0
    let vh = 0
    let worldW = 1360
    let worldH = 1020
    let cw = 760
    let ch = 570
    let maxPanX = 46
    let maxPanY = 140

    const layoutWorld = () => {
      const rect = viewportEl.getBoundingClientRect()
      vw = rect.width
      vh = rect.height
      if (vw < 10 || vh < 10) return

      // 拉远视野：最小 1.075× 开阔构图，完整保留 4:3 实景比例且四向漫游不露黑边
      const overscan = 1.075
      const imgRatio = 4 / 3
      let w = vw * overscan
      let h = w / imgRatio
      if (h < vh * overscan) {
        h = vh * overscan
        w = h * imgRatio
      }

      worldW = w
      worldH = h
      maxPanX = Math.max(0, (worldW - vw) * 0.48)
      maxPanY = Math.max(0, (worldH - vh) * 0.48)

      worldEl.style.width = `${worldW.toFixed(1)}px`
      worldEl.style.height = `${worldH.toFixed(1)}px`
      worldEl.style.left = `${((vw - worldW) / 2).toFixed(1)}px`
      worldEl.style.top = `${((vh - worldH) / 2).toFixed(1)}px`

      // 柔焦大气层用 0.56× 内部分辨率 + GPU 双线性平滑放大，降低约 12 倍像素填充耗费
      cw = Math.max(320, Math.round(worldW * 0.56))
      ch = Math.max(240, Math.round(worldH * 0.56))
      canvasEl.width = cw
      canvasEl.height = ch
    }

    layoutWorld()

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(layoutWorld) : null
    resizeObserver?.observe(viewportEl)
    window.addEventListener('resize', layoutWorld)

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    if (reduced) {
      worldEl.style.transform = 'translate3d(0, 0, 0)'
      return () => {
        resizeObserver?.disconnect()
        window.removeEventListener('resize', layoutWorld)
      }
    }

    // 启动时一次性预烘焙 4 张轻量柔光贴片，彻底消除每帧高斯模糊卡顿
    const steamWhiteSprite = makeSoftGlowSprite(96, 253, 250, 244)
    const steamWarmSprite = makeSoftGlowSprite(96, 255, 241, 208)
    const dustSprite = makeSoftGlowSprite(32, 255, 247, 214)
    const winGlowSprite = makeSoftGlowSprite(160, 255, 244, 204)

    // 左上角窗台绿植轻风浮动 WebGL 渲染器（底图加载完毕后一次性分离前景叶片与静态窗框）
    const heroImgEl = heroImgRef.current
    const foliageCanvasEl = foliageCanvasRef.current
    let foliageRenderer: FoliageBreezeRenderer | null = null
    let effectDisposed = false

    const initFoliageBreeze = () => {
      if (effectDisposed || foliageRenderer || !heroImgEl || !foliageCanvasEl) return
      if (!heroImgEl.complete || heroImgEl.naturalWidth === 0) return
      const renderer = createFoliageBreezeRenderer(foliageCanvasEl, heroImgEl)
      if (!renderer) return
      foliageRenderer = renderer
      renderer.render(performance.now() * 0.001)
      foliageCanvasEl.style.opacity = '1'
    }

    if (heroImgEl) {
      if (heroImgEl.complete && heroImgEl.naturalWidth > 0) {
        initFoliageBreeze()
      } else {
        heroImgEl.addEventListener('load', initFoliageBreeze, { once: true })
      }
    }

    const steamParticles: SteamParticle[] = Array.from({ length: STEAM_COUNT }, (_, i) =>
      spawnSteam(i / STEAM_COUNT),
    )
    const dustMotes = createDustMotes()

    let hovering = false
    let targetNx = -0.1
    let targetNy = 0.05
    let curNx = -0.1
    let curNy = 0.05
    let velNx = 0
    let velNy = 0
    let prevTime = performance.now()
    let rafId = 0

    const clampUnit = (v: number) => Math.max(-1, Math.min(1, v))

    const handleMove = (e: MouseEvent) => {
      const rect = stageEl.getBoundingClientRect()
      const px = (e.clientX - rect.left) / Math.max(1, rect.width)
      const py = (e.clientY - rect.top) / Math.max(1, rect.height)
      hovering = true
      targetNx = clampUnit((px - 0.5) * 2)
      targetNy = clampUnit((py - 0.5) * 2)
    }

    const handleLeave = () => {
      hovering = false
    }

    const animate = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000))
      prevTime = now

      if (document.hidden || vw < 10 || vh < 10) {
        rafId = window.requestAnimationFrame(animate)
        return
      }

      const t = now * 0.001
      const night = isDarkRef.current

      // 1) 轻柔延迟跟随（临界阻尼弹簧：omega = 4.6 rad/s，约 0.30s 柔和拖尾）
      if (!hovering) {
        targetNx = -0.08 + Math.sin(t * 0.36) * 0.22
        targetNy = 0.04 + Math.cos(t * 0.28) * 0.16
      }
      const omega = 4.6
      const forceX = (targetNx - curNx) * omega * omega - velNx * 2 * omega
      const forceY = (targetNy - curNy) * omega * omega - velNy * 2 * omega
      velNx += forceX * dt
      velNy += forceY * dt
      curNx += velNx * dt
      curNy += velNy * dt

      const drawNx = Math.max(-1.02, Math.min(1.02, curNx))
      const drawNy = Math.max(-1.02, Math.min(1.02, curNy))
      worldEl.style.transform = `translate3d(${(-drawNx * maxPanX).toFixed(2)}px, ${(-drawNy * maxPanY).toFixed(2)}px, 0)`

      // 2) 清屏 + 6 道清晨丁达尔阳光光束 + 窗边暖光晕
      ctx.clearRect(0, 0, cw, ch)

      ctx.save()
      ctx.globalCompositeOperation = 'screen'
      const rayBias = drawNx * 0.03

      for (let i = 0; i < TYNDALL_SHAFTS.length; i++) {
        const s = TYNDALL_SHAFTS[i]
        const sway = Math.sin(t * 0.55 + s.phase) * 0.012 + rayBias
        const pulse = 0.76 + 0.24 * Math.sin(t * 0.72 + s.phase * 1.4)
        const alpha = s.intensity * pulse * (night ? 0.76 : 1.0)

        const xTopL = s.x0 * cw
        const xTopR = (s.x0 + s.wTop) * cw
        const yTop = s.y0 * ch
        const xBotL = (s.x0 + s.dx + sway) * cw
        const xBotR = (s.x0 + s.dx + s.wBot + sway) * cw
        const yBot = (s.y0 + s.dy) * ch

        const grad = ctx.createLinearGradient(xTopL, yTop, (xBotL + xBotR) * 0.5, yBot)
        if (night) {
          grad.addColorStop(0.0, `rgba(255, 224, 158, ${(alpha * 0.95).toFixed(3)})`)
          grad.addColorStop(0.45, `rgba(255, 210, 130, ${(alpha * 0.5).toFixed(3)})`)
          grad.addColorStop(0.85, `rgba(248, 198, 118, ${(alpha * 0.14).toFixed(3)})`)
          grad.addColorStop(1.0, 'rgba(248, 198, 118, 0)')
        } else {
          grad.addColorStop(0.0, `rgba(255, 250, 226, ${(alpha * 1.05).toFixed(3)})`)
          grad.addColorStop(0.42, `rgba(255, 243, 200, ${(alpha * 0.54).toFixed(3)})`)
          grad.addColorStop(0.82, `rgba(255, 238, 185, ${(alpha * 0.14).toFixed(3)})`)
          grad.addColorStop(1.0, 'rgba(255, 238, 185, 0)')
        }

        ctx.beginPath()
        ctx.moveTo(xTopL, yTop)
        ctx.lineTo(xTopR, yTop)
        ctx.lineTo(xBotR, yBot)
        ctx.lineTo(xBotL, yBot)
        ctx.closePath()
        ctx.fillStyle = grad
        ctx.fill()
      }

      ctx.globalAlpha = night ? 0.22 : 0.3
      const wgSize = cw * 0.62
      ctx.drawImage(
        winGlowSprite,
        cw * 0.12 - wgSize * 0.45,
        ch * 0.14 - wgSize * 0.45,
        wgSize,
        wgSize,
      )
      ctx.restore()

      // 3) 预烘焙贴片丝缕热气
      ctx.save()
      for (let i = 0; i < STEAM_COUNT; i++) {
        const p = steamParticles[i]
        p.life += p.speed * dt
        if (p.life >= 1) {
          steamParticles[i] = spawnSteam(0)
          continue
        }
        const rise = p.life
        const nx =
          p.baseX +
          rise * p.drift +
          Math.sin(rise * p.wobbleFreq * Math.PI + p.phase + t * 0.9) *
            p.wobbleAmp *
            (0.35 + rise)
        const ny = 0.658 - Math.pow(rise, 0.9) * 0.35

        const env = rise < 0.18 ? rise / 0.18 : Math.pow(1 - (rise - 0.18) / 0.82, 1.5)
        const sunLit = getSunbeamFactor(nx, ny)
        const alpha = p.alpha * env * (0.72 + sunLit * 0.62)
        if (alpha <= 0.005) continue

        const rad = (p.r0 + rise * 0.036) * cw
        const px = nx * cw
        const py = ny * ch
        const sprite = sunLit > 0.35 ? steamWarmSprite : steamWhiteSprite

        ctx.globalAlpha = Math.min(0.65, alpha)
        ctx.drawImage(sprite, px - rad * 0.88, py - rad * 1.18, rad * 1.76, rad * 2.36)
      }
      ctx.restore()

      // 4) 丁达尔光束内部浮尘
      ctx.save()
      ctx.globalCompositeOperation = 'screen'
      for (let i = 0; i < DUST_COUNT; i++) {
        const m = dustMotes[i]
        m.x += (m.vx + Math.sin(t * 0.6 + m.phase) * 0.002) * dt
        m.y += (m.vy + Math.cos(t * 0.5 + m.phase) * 0.002) * dt
        if (m.x > 0.78) m.x = 0.02
        if (m.y < 0.02) m.y = 0.78
        if (m.y > 0.82) m.y = 0.05

        const beamHit = getSunbeamFactor(m.x, m.y)
        if (beamHit <= 0.08) continue

        const twinkle = 0.42 + 0.58 * Math.sin(t * m.twinkleSpeed + m.phase)
        ctx.globalAlpha = beamHit * twinkle * 0.82
        const sz = m.size * (cw / 760)
        ctx.drawImage(dustSprite, m.x * cw - sz, m.y * ch - sz, sz * 2, sz * 2)
      }
      ctx.restore()

      // 5) 窗台三盆绿植轻柔风吹浮动（单次 WebGL drawCall，CPU < 0.05ms）
      foliageRenderer?.render(t)

      rafId = window.requestAnimationFrame(animate)
    }

    stageEl.addEventListener('mousemove', handleMove)
    stageEl.addEventListener('mouseleave', handleLeave)
    rafId = window.requestAnimationFrame(animate)

    return () => {
      effectDisposed = true
      heroImgEl?.removeEventListener('load', initFoliageBreeze)
      foliageRenderer?.dispose()
      foliageRenderer = null
      if (foliageCanvasEl) foliageCanvasEl.style.opacity = '0'
      resizeObserver?.disconnect()
      window.removeEventListener('resize', layoutWorld)
      stageEl.removeEventListener('mousemove', handleMove)
      stageEl.removeEventListener('mouseleave', handleLeave)
      window.cancelAnimationFrame(rafId)
    }
  }, [])

  if (!loading && isAuthenticated) {
    return <Navigate to="/" replace />
  }

  const switchMode = (next: AuthMode) => {
    if (next === mode) return
    resetOwner()
    setCreated(false)
    setShowRegPwd(false)
    setShowLoginPwd(false)
    navigate(next === 'login' ? '/login' : '/register', { replace: true })
  }

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (loginBusy.current || loginSubmitting || regSubmitting) return
    if (!username.trim() || (!ownerLogin && !password.trim())) {
      notify('请填写用户名和密码', { variant: 'warning' })
      return
    }
    if (ownerLogin && pairing && !activation && !/^[a-f0-9]{32}$/.test(permit)) {
      setOwnerNotice('请完整粘贴站主工具生成的 32 位一次性授权码。')
      return
    }
    loginBusy.current = true
    setLoginSubmitting(true)
    setOwnerNotice('')
    setPermit('')
    try {
      if (ownerLogin && pairing && !activation) {
        setActivation(await beginOwnerEnrollment(permit))
        return
      }
      const user = ownerLogin
        ? await loginOwner(activation)
        : await login({ username: username.trim(), password })
      notify('登录成功', {
        description: `欢迎回来，${user.realName || user.username}`,
        variant: 'success',
      })
      navigate('/', { replace: true })
    } catch (error) {
      if (!ownerLogin) return
      const message = passkeyMessage(error)
      if (error instanceof DevicePromptInterrupted) {
        setOwnerNotice(message)
      } else {
        setActivation(undefined)
        if (activation && (!(error instanceof ApiError) || error.code >= 500)) {
          // The server may already have accepted the one-time proof. Do not submit it twice.
          if (message === activationExpired) setOwnerNotice(message)
          else {
            setPairing(false)
            setOwnerNotice('未能确认绑定结果。请先用刚保存的密钥登录，若仍失败再重新绑定。')
          }
        } else if (pairing) {
          setOwnerNotice(message + '。请从站主工具获取新授权码后重试。')
        } else {
          setOwnerNotice(message + '。若只在 Windows 保存过密钥，请先完成网站绑定。')
        }
      }
    } finally {
      loginBusy.current = false
      setLoginSubmitting(false)
    }
  }

  function returnToLogin() {
    setRegistrationReceipt(undefined)
    setCreated(true)
    navigate('/login', { replace: true })
  }

  const handleRegisterSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (loginBusy.current || registerBusy.current || registrationReceipt) return
    const invalid = Object.entries(registrationIssues(regForm, invalidEmail)).find(([, message]) => message)
    setRegChecked(true)
    if (invalid) {
      e.currentTarget.querySelector<HTMLInputElement>('#reg-' + invalid[0])?.focus()
      return
    }
    registerBusy.current = true
    setRegSubmitting(true)
    setShowRegPwd(false)
    try {
      const account = await register({
        username: regForm.username.trim(),
        password: regForm.password,
        realName: regForm.realName.trim() || undefined,
        phone: normalizePhone(regForm.phone) || undefined,
        email: regForm.email.trim() || undefined,
        department: regForm.department.trim() || undefined,
      })
      setRegChecked(false)
      setShowRegPwd(false)
      setShowLoginPwd(false)
      setUsername(account.username)
      setPassword('')
      setRegForm(emptyRegistration)
      setInvalidEmail(false)
      if (publicSite && account.recoveryCode) {
        setRegistrationReceipt({ username: account.username, recoveryCode: account.recoveryCode })
      } else {
        returnToLogin()
      }
    } catch {
      // 错误提示由 Axios 拦截器统一展示
    } finally {
      registerBusy.current = false
      setRegSubmitting(false)
    }
  }

  const currentStory = stories[storyIdx % stories.length]

  const inputBaseClass = cn(
    'w-full rounded-xl border px-3.5 py-2 text-sm outline-none transition-colors duration-300',
    isDark
      ? 'border-[#E2F0E4]/[0.18] bg-[#0A130D]/60 text-[#F4F7F3] placeholder:text-[#8CA396] focus:border-[#34D399]/60 focus:ring-2 focus:ring-[#34D399]/25'
      : 'border-[#1C3827]/[0.16] bg-white/[0.82] text-[#1B2F22] placeholder:text-[#78887D] focus:border-[#1E563B]/55 focus:bg-white focus:ring-2 focus:ring-[#1E563B]/[0.18]',
  )

  return (
    <div
      ref={stageRef}
      className={cn(
        'relative min-h-screen w-full overflow-hidden transition-colors duration-300',
        isDark ? 'bg-[#0E1812] text-[#F3F6F1]' : 'bg-[#FAF7F0] text-[#1B2F22]',
      )}
    >
      {/* ==================== 桌面端全屏自然晨光厨房画布（60fps 离屏柔雾 + 拉远延迟漫游） ==================== */}
      <div
        ref={bgViewportRef}
        className="pointer-events-none fixed inset-0 hidden overflow-hidden bg-gradient-to-br from-[#455944] to-[#1c3529] lg:block"
      >
        <div ref={worldLayerRef} className="absolute will-change-transform">
          {/* 底图与左上角轻风绿植共享同一层明暗滤镜，确保昼夜切换与贴片边缘零接缝 */}
          <div
            className="relative h-full w-full transition-[filter] duration-300"
            style={{
              filter: isDark
                ? 'brightness(0.75) contrast(1.06) saturate(0.96) sepia(0.11)'
                : 'brightness(1.0) contrast(1.02) saturate(1.04)',
            }}
          >
            <img
              ref={heroImgRef}
              src={sunlitKitchenHero}
              decoding="async"
              alt="自然晨光里的居家厨房：慢炖红烧肉与青菜砂锅、胡桃木砧板新鲜时蔬、竹篮土鸡蛋、橡木层板杂粮罐与窗台迷迭香"
              className="h-full w-full object-cover"
            />
            <canvas
              ref={foliageCanvasRef}
              aria-hidden="true"
              className="pointer-events-none absolute"
              style={{ opacity: 0 }}
            />
          </div>
          <canvas
            ref={canvasRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full"
          />
        </div>

        {/* 上下极轻的文字可读性保护暗角 */}
        <div
          className="absolute inset-x-0 top-0 h-40"
          style={{
            background:
              'linear-gradient(180deg, rgba(16,32,21,0.54) 0%, rgba(16,32,21,0.14) 60%, transparent 100%)',
          }}
        />
        <div
          className="absolute inset-x-0 bottom-0 h-36"
          style={{
            background:
              'linear-gradient(0deg, rgba(18,28,20,0.64) 0%, rgba(18,28,20,0.16) 60%, transparent 100%)',
          }}
        />

        {/* ==================== 方案 B 核心：双层宣纸晨雾羽化幕（opacity 交叉淡入，零闪帧） ==================== */}
        <div
          className={cn(
            'absolute inset-0 transition-opacity duration-300',
            isDark ? 'opacity-0' : 'opacity-100',
          )}
          style={{
            background:
              'linear-gradient(90deg, rgba(250,247,240,0) 32%, rgba(250,247,240,0.46) 53%, rgba(250,247,240,0.90) 68%, rgba(250,247,240,0.98) 85%)',
          }}
        />
        <div
          className={cn(
            'absolute inset-0 transition-opacity duration-300',
            isDark ? 'opacity-100' : 'opacity-0',
          )}
          style={{
            background:
              'linear-gradient(90deg, rgba(14,24,18,0) 32%, rgba(14,24,18,0.46) 53%, rgba(15,25,19,0.90) 68%, rgba(15,25,19,0.98) 85%)',
          }}
        />
      </div>

      {/* ==================== 移动端顶部晨光厨房羽化头图 ==================== */}
      <div className="relative h-56 w-full overflow-hidden bg-[#39543f] lg:hidden">
        <img
          src={sunlitKitchenHero}
          decoding="async"
          alt="晨光厨房"
          className="absolute inset-0 h-full w-full object-cover object-center transition-[filter] duration-300"
          style={{
            filter: isDark
              ? 'brightness(0.72) contrast(1.06) sepia(0.14)'
              : 'brightness(0.98) contrast(1.02)',
          }}
        />
        <div
          className={cn(
            'absolute inset-0 transition-opacity duration-300',
            isDark ? 'opacity-0' : 'opacity-100',
          )}
          style={{
            background:
              'linear-gradient(180deg, rgba(16,32,21,0.52) 0%, rgba(250,247,240,0.18) 48%, #FAF7F0 100%)',
          }}
        />
        <div
          className={cn(
            'absolute inset-0 transition-opacity duration-300',
            isDark ? 'opacity-100' : 'opacity-0',
          )}
          style={{
            background:
              'linear-gradient(180deg, rgba(14,24,18,0.52) 0%, rgba(14,24,18,0.18) 45%, #0E1812 100%)',
          }}
        />
        <div className="relative z-10 flex items-center justify-between p-5">
          <div className="flex items-center gap-3">
            <BrandSeal className="h-10 w-10 drop-shadow-md" />
            <div>
              <div className="text-base font-bold tracking-tight text-white drop-shadow-sm">
                FoodSurveillance
              </div>
              <div className="text-xs text-white/90 drop-shadow-sm">
                {brandLine}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? '切换晨光浅色主题' : '切换暮光深色主题'}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/30 bg-black/25 text-white backdrop-blur-md transition hover:bg-black/40"
          >
            {isDark ? <Sun className="h-4 w-4 text-amber-300" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* ==================== 前景双栏主体 ==================== */}
      <div className="relative z-10 grid min-h-[calc(100vh-14rem)] grid-cols-1 lg:min-h-screen lg:grid-cols-12">
        {/* 左 7 份（桌面端）：东方朱泥印章 + 呼吸感诗意标语 + 单枚餐桌轻提示 + 真实指标长栏 */}
        <div className="hidden flex-col justify-between p-7 lg:col-span-7 lg:flex xl:p-10">
          {/* 左上品牌印章抬头 */}
          <div className="flex items-center gap-3.5">
            <BrandSeal className="h-12 w-12 drop-shadow-[0_6px_14px_rgba(12,30,19,0.36)]" />
            <div>
              <div className="text-lg font-bold tracking-tight text-white drop-shadow-[0_2px_8px_rgba(12,26,18,0.45)]">
                FoodSurveillance
              </div>
              <div className="text-xs text-white/90 drop-shadow-[0_1px_6px_rgba(12,26,18,0.45)]">
                {brandLine}
              </div>
            </div>
          </div>

          {/* 左中：克制留白的主标语 + 1 枚轻盈悬浮餐桌轻提示（固定高度防跳动、无孤字换行） */}
          <div className="my-auto max-w-lg space-y-5 pb-10 pt-3">
            <h1 className="text-3xl font-bold leading-[1.3] tracking-tight text-white drop-shadow-[0_3px_14px_rgba(14,28,19,0.5)] xl:text-[36px]">
              一蔬一饭皆有来处，
              <br />
              让家人的每一餐都吃得安心。
            </h1>

            <div className="kitchen-bob inline-block">
              <button
                type="button"
                onClick={() => setStoryIdx((i) => (i + 1) % stories.length)}
                title="点击切换下一条餐桌轻提示"
                className={cn(
                  'group w-[356px] max-w-full cursor-pointer rounded-2xl border px-4 py-2.5 text-left shadow-[0_14px_32px_rgba(14,26,18,0.24)] backdrop-blur-md transition-colors duration-300',
                  isDark
                    ? 'border-[#E8B094]/[0.34] bg-[#122118]/[0.84] text-[#F2F6F1] hover:bg-[#122118]/[0.92]'
                    : 'border-white/80 bg-[#FFFDF8]/[0.88] text-[#1A3122] hover:bg-[#FFFDF8]/95',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={cn(
                      'inline-flex items-center gap-1.5 text-xs font-semibold',
                      isDark ? 'text-[#F0C6AE]' : 'text-[#1B4D32]',
                    )}
                  >
                    <span
                      className={cn(
                        'h-2 w-2 shrink-0 rounded-full',
                        currentStory.tone === 'terracotta'
                          ? 'bg-[#C95E38]'
                          : currentStory.tone === 'pine'
                            ? 'bg-[#1E563B]'
                            : 'bg-[#0D9488]',
                      )}
                    />
                    {currentStory.tag}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 text-[11px] font-medium',
                        currentStory.tone === 'terracotta'
                          ? isDark
                            ? 'bg-[#C95E38]/[0.28] text-[#FFD8C4]'
                            : 'bg-[#C95E38]/[0.14] text-[#A44624]'
                          : currentStory.tone === 'pine'
                            ? isDark
                              ? 'bg-[#1E563B]/[0.45] text-[#BBF7D0]'
                              : 'bg-[#1E563B]/[0.14] text-[#18452E]'
                            : isDark
                              ? 'bg-[#0D9488]/[0.35] text-[#CCFBF1]'
                              : 'bg-[#0D9488]/[0.14] text-[#0F766E]',
                      )}
                    >
                      {currentStory.badge}
                    </span>
                    <RefreshCw
                      aria-hidden="true"
                      className="h-3 w-3 opacity-50 transition-transform duration-300 group-hover:rotate-180 group-hover:opacity-90"
                    />
                  </span>
                </div>
                <div
                  className={cn(
                    'mt-1.5 line-clamp-2 min-h-[2.45rem] text-xs font-medium leading-relaxed',
                    isDark ? 'text-[#F2F6F1]' : 'text-[#243B2C]',
                  )}
                >
                  {currentStory.text}
                </div>
              </button>
            </div>
          </div>

          {/* 左下：一条轻透玻璃长栏展示真实平台底座数据 */}
          <div className="inline-flex flex-wrap items-center gap-x-5 gap-y-2 self-start rounded-2xl border border-white/20 bg-black/30 px-5 py-3 text-white backdrop-blur-md">
            <div>
              <span className="text-base font-bold tabular-nums">{stats.dishCount ?? '—'} 道</span>
              <span className="ml-1.5 text-xs text-white/85">现烹与进口餐食</span>
            </div>
            <span className="h-3.5 w-px bg-white/25" />
            <div>
              <span className="text-base font-bold tabular-nums">8 大类</span>
              <span className="ml-1.5 text-xs text-white/85">常见过敏原守护</span>
            </div>
            <span className="h-3.5 w-px bg-white/25" />
            <div>
              <span className="text-base font-bold tabular-nums">{stats.knowledgeCount ?? '—'} 条</span>
              <span className="ml-1.5 text-xs text-white/85">膳食药食安心指南</span>
            </div>
            {stats.dlOnline !== null && (
              <>
                <span className="hidden h-3.5 w-px bg-white/25 xl:inline" />
                <div className="hidden items-center gap-1.5 text-xs text-white/90 xl:inline-flex">
                  <span
                    className={cn(
                      'h-2 w-2 rounded-full',
                      stats.dlOnline ? 'bg-emerald-400' : 'bg-amber-300',
                    )}
                  />
                  <span>{stats.dlOnline ? '智能护航在线' : 'AI 引擎暂未就绪'}</span>
                </div>
              </>
            )}
          </div>
        </div>

        {/* 右 5 份（方案 B 无框宣纸羽化区）：紧凑单屏节奏 + 固定表单区最小高度防 Tab 跳动 */}
        <div className="flex items-center justify-center px-6 pb-8 pt-2 sm:px-10 lg:col-span-5 lg:py-5 lg:pr-12 xl:py-8">
          <div className="w-full max-w-[400px]">
            {/* 顶部东方温润抬头 + 桌面端明暗主题切换 */}
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <div
                  className={cn(
                    'inline-flex items-center gap-1.5 text-xs font-medium tracking-wide transition-colors duration-300',
                    isDark ? 'text-[#E8B094]' : 'text-[#A44624]',
                  )}
                >
                  <span className="inline-block h-1.5 w-1.5 rounded-full bg-[#C95E38]" />
                  <span>食安手札 · 安心入厨</span>
                </div>
                <h2 className="mt-1 text-2xl font-bold tracking-tight">
                  {mode === 'login' ? '欢迎回家用膳' : '建立专属食安档案'}
                </h2>
                <p
                  className={cn(
                    'mt-0.5 text-xs leading-relaxed transition-colors duration-300',
                    isDark ? 'text-[#9CB2A5]' : 'text-[#5A6C60]',
                  )}
                >
                  {mode === 'login'
                    ? '登录账号，开启每日三餐的食材溯源与温柔守护'
                    : '1 分钟创建账号，轻松管理自己与家人的过敏原与饮食忌口'}
                </p>
              </div>

              <button
                type="button"
                onClick={toggleTheme}
                title={isDark ? '切换晨光暖白模式' : '切换暮光深森模式'}
                className={cn(
                  'hidden h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-colors duration-300 lg:inline-flex',
                  isDark
                    ? 'border-white/15 bg-white/5 text-amber-300 hover:bg-white/10'
                    : 'border-[#1C3827]/15 bg-white/70 text-[#243B2C] hover:bg-white',
                )}
              >
                {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
            </div>

            {/* 丝滑胶囊式「账号登录 / 注册食安档案」原地切换 */}
            <div
              className={cn(
                'mb-4 grid grid-cols-2 rounded-xl p-1 text-xs font-semibold transition-colors duration-300',
                isDark ? 'bg-white/[0.07]' : 'bg-[#18452E]/[0.08]',
              )}
            >
              <button
                type="button"
                onClick={() => switchMode('login')}
                disabled={regSubmitting}
                className={cn(
                  'rounded-lg py-1.5 transition-all duration-300',
                  mode === 'login'
                    ? isDark
                      ? 'bg-[#1E563B] text-white shadow-sm'
                      : 'bg-white text-[#18452E] shadow-sm'
                    : 'opacity-70 hover:opacity-100',
                )}
              >
                账号登录
              </button>
              <button
                type="button"
                onClick={() => switchMode('register')}
                disabled={loginSubmitting}
                className={cn(
                  'rounded-lg py-1.5 transition-all duration-300',
                  mode === 'register'
                    ? isDark
                      ? 'bg-[#1E563B] text-white shadow-sm'
                      : 'bg-white text-[#18452E] shadow-sm'
                    : 'opacity-70 hover:opacity-100',
                )}
              >
                注册食安档案
              </button>
            </div>

            {/* 固定最小高度表单区：确保登录/注册来回切换时上方 Tab 栏纹丝不动 */}
            <div className="lg:min-h-[346px]">
              {/* ==================== 视图 1：登录表单 ==================== */}
              {mode === 'login' ? (
                <form
                  key="login-form"
                  onSubmit={handleLoginSubmit}
                  className="kitchen-form-enter space-y-3"
                >
                  {created && <p role="status" className="rounded-lg bg-emerald-500/10 px-3 py-2 text-sm">
                    注册成功，账号已填好。请输入刚设置的密码登录。
                  </p>}
                  <div className="space-y-1">
                    <label className="block text-xs font-medium opacity-85" htmlFor="auth-username">
                      登录账号
                    </label>
                    <input
                      id="auth-username"
                      disabled={loginSubmitting || !!activation}
                      type="text"
                      value={username}
                      onChange={(e) => {
                        if (e.target.value === username) return
                        setCreated(false)
                        setUsername(e.target.value)
                        resetOwner()
                        if (publicSite && e.target.value.trim().toLowerCase() === 'admin') setPassword('')
                      }}
                      placeholder="请输入用户名或账号"
                      autoComplete="username"
                      className={inputBaseClass}
                    />
                  </div>

                  {ownerLogin ? <div className="space-y-3 rounded-xl border border-current/15 bg-emerald-600/5 p-4">
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <Fingerprint className="size-5" aria-hidden />
                      <span className="flex-1" role="status">
                        {activation ? '2 / 2　确认网站绑定' : pairing ? '1 / 2　保存通行密钥' : '站主通行密钥'}
                      </span>
                      {activation && <ConfirmationTime expiresAt={activation.expiresAt} />}
                    </div>
                    {activation ? <div className="space-y-1 text-xs leading-5">
                      <p className="font-semibold">密钥已保存，还差一次验证。</p>
                      <p>保持站主工具开启，点击下方「确认绑定并登录」，使用刚保存的密钥再次验证。进入工作台后再关闭工具。</p>
                    </div> : pairing ? <>
                      <p className="text-xs leading-5 opacity-80">
                        从站点主机的开始菜单打开「FoodSurveillance 站主设备」，选择「添加设备」。通过 Windows Hello 后复制授权码，工具先别关。
                      </p>
                      <label className="block text-xs font-medium" htmlFor="owner-permit">本机一次性授权码</label>
                      <input id="owner-permit" type="text" autoComplete="one-time-code" spellCheck={false}
                        disabled={loginSubmitting} required autoCapitalize="none" autoCorrect="off"
                        placeholder="粘贴 32 位授权码，5 分钟有效" className={inputBaseClass}
                        value={'•'.repeat(permit.length)}
                        onPaste={e => {
                          e.preventDefault()
                          const value = e.clipboardData.getData('text').trim()
                          const valid = /^[a-f0-9]{32}$/.test(value)
                          setPermit(valid ? value : '')
                          setOwnerNotice(valid ? '' : '请从站主工具复制完整的 32 位授权码。')
                        }}
                        onChange={e => {
                          // Preserve only the masked prefix/suffix for keyboard edits. Never put a
                          // complete pasted permit into a password field or a browser form value.
                          const match = /^(•*)([a-f0-9]*)(•*)$/.exec(e.target.value.trim())
                          if (!match) return
                          const [, left, chars, right] = match
                          const next = permit.slice(0, left.length) + chars + permit.slice(permit.length - right.length)
                          if (next.length <= 32) setPermit(next)
                        }} />
                    </> : <p className="text-xs leading-5 opacity-80">
                      使用已绑定的 Windows Hello 或硬件安全密钥。登录后，其他站主会话将下线。
                    </p>}
                    {ownerNotice && <p role="alert" className="text-xs font-medium leading-5 text-amber-900 dark:text-amber-200">{ownerNotice}</p>}
                    <button type="button" disabled={loginSubmitting} className="text-xs font-medium underline underline-offset-4"
                      onClick={() => resetOwner(!pairing)}>
                      {activation ? '取消本次绑定' : pairing ? '返回通行密钥登录' : '首次绑定或恢复设备'}
                    </button>
                  </div> : (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <label className="block text-xs font-medium opacity-85" htmlFor="auth-password">登录密码</label>
                        {publicSite && <button type="button" className="py-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
                          disabled={loading || loginSubmitting} onClick={() => {
                            setPassword('')
                            setShowLoginPwd(false)
                            passwords('reset', username.trim())
                          }}>忘记密码？</button>}
                      </div>
                      <div className="relative">
                        <input
                          id="auth-password"
                          type={showLoginPwd ? 'text' : 'password'}
                          value={password}
                          onChange={(e) => {
                            setPassword(e.target.value)
                          }}
                          placeholder="请输入登录密码"
                          autoComplete="current-password"
                          className={cn(inputBaseClass, 'pr-10')}
                        />
                        <button
                          type="button"
                          onClick={() => setShowLoginPwd((v) => !v)}
                          aria-label={showLoginPwd ? '隐藏密码' : '显示密码'}
                          className="absolute right-3 top-1/2 -translate-y-1/2 opacity-55 transition hover:opacity-100"
                        >
                          {showLoginPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>
                  )}
                  <button
                    type="submit"
                    disabled={loginSubmitting}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-[#FAF8F2] shadow-lg transition hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
                    style={{
                      background: 'linear-gradient(135deg, #1E563B 0%, #143D29 100%)',
                      boxShadow: '0 10px 24px rgba(20, 61, 41, 0.24)',
                    }}
                  >
                    <span>{loginSubmitting ? '正在验证身份…'
                      : !ownerLogin ? '进入食安厨房'
                      : activation ? '确认绑定并登录'
                      : pairing ? '保存通行密钥' : '使用通行密钥登录'}</span>
                    <ArrowRight className="h-4 w-4 text-[#F3C89A]" />
                  </button>

                  <p className="text-xs leading-5 opacity-75">{ownerLogin ? '仅支持设备绑定的密钥。请勿选择同步到云端的通行密钥。' : '注册后可使用个人检测与预警。店家账号由管理员绑定门店。'}</p>
                </form>
              ) : (
                /* ==================== 视图 2：原地融合注册表单 ==================== */
                <form
                  key="register-form"
                  noValidate
                  onSubmit={handleRegisterSubmit}
                  className="kitchen-form-enter space-y-2.5"
                >
                  {issues && Object.values(issues).some(Boolean) && <p role="alert" className={fieldHint}>
                    还没有创建账号。请修改下方标出的内容后再提交。
                  </p>}
                  <div className="grid gap-2.5 min-[380px]:grid-cols-2">
                    <div className="space-y-1">
                      <label className="block text-xs font-medium opacity-85" htmlFor="reg-username">
                        用户名 *
                      </label>
                      <input
                        id="reg-username"
                        aria-invalid={!!issues?.username}
                        aria-describedby={issues?.username ? 'reg-username-error' : undefined}
                        autoComplete="username"
                        type="text"
                        value={regForm.username}
                        onChange={(e) => setRegForm({ ...regForm, username: e.target.value })}
                        placeholder="3-50位字符"
                        required
                        className={cn(inputBaseClass, 'px-3 py-1.5')}
                      />
                      {issues?.username && <p id="reg-username-error" className={fieldHint}>{issues.username}</p>}
                    </div>
                    <div className="space-y-1">
                      <label className="block text-xs font-medium opacity-85" htmlFor="reg-password">
                        设置密码 *
                      </label>
                      <div className="relative">
                        <input
                          id="reg-password"
                          aria-invalid={!!issues?.password}
                          aria-describedby="reg-password-hint"
                          autoComplete="new-password"
                          type={showRegPwd ? 'text' : 'password'}
                          value={regForm.password}
                          onChange={(e) => setRegForm({ ...regForm, password: e.target.value })}
                          placeholder={publicSite ? '至少 10 个字符' : '至少 6 个字符'}
                          required
                          className={cn(inputBaseClass, 'px-3 py-1.5 pr-9')}
                        />
                        <button
                          type="button"
                          onClick={() => setShowRegPwd((v) => !v)}
                          aria-label={showRegPwd ? '隐藏密码' : '显示密码'}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 opacity-55 transition hover:opacity-100"
                        >
                          {showRegPwd ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                      <p id="reg-password-hint" className={issues?.password ? fieldHint : 'text-xs leading-5 opacity-75'}>
                        {issues?.password || `至少 ${minimumLength} 个字符${publicSite ? '，最多 72 个 UTF-8 字节' : ''}`}
                      </p>
                    </div>
                  </div>

                  <div className="grid gap-2.5 min-[380px]:grid-cols-2">
                    <div className="space-y-1">
                      <label className="block text-xs font-medium opacity-85" htmlFor="reg-realname">
                        姓名 / 称呼
                      </label>
                      <input
                        id="reg-realname"
                        aria-invalid={!!issues?.realname}
                        aria-describedby={issues?.realname ? 'reg-realname-error' : undefined}
                        autoComplete="name"
                        type="text"
                        value={regForm.realName}
                        onChange={(e) => setRegForm({ ...regForm, realName: e.target.value })}
                        placeholder="选填"
                        className={cn(inputBaseClass, 'px-3 py-1.5')}
                      />
                      {issues?.realname && <p id="reg-realname-error" className={fieldHint}>{issues.realname}</p>}
                    </div>
                    <div className="space-y-1">
                      <label className="block text-xs font-medium opacity-85" htmlFor="reg-phone">
                        手机号码（选填）
                      </label>
                      <input
                        id="reg-phone"
                        aria-invalid={!!issues?.phone}
                        aria-describedby={issues?.phone ? 'reg-phone-error' : undefined}
                        type="tel"
                        autoComplete="tel-national"
                        value={regForm.phone}
                        onChange={(e) => setRegForm({ ...regForm, phone: e.target.value })}
                        placeholder="11 位手机号"
                        className={cn(inputBaseClass, 'px-3 py-1.5')}
                      />
                      {issues?.phone && <p id="reg-phone-error" className={fieldHint}>{issues.phone}</p>}
                    </div>
                  </div>

                  <div className="grid gap-2.5 min-[380px]:grid-cols-2">
                    <div className="space-y-1">
                      <label className="block text-xs font-medium opacity-85" htmlFor="reg-email">
                        电子邮箱
                      </label>
                      <input
                        id="reg-email"
                        aria-invalid={!!issues?.email}
                        aria-describedby={issues?.email ? 'reg-email-error' : undefined}
                        autoComplete="email"
                        type="email"
                        value={regForm.email}
                        onChange={(e) => {
                          setInvalidEmail(e.currentTarget.validity.typeMismatch)
                          setRegForm({ ...regForm, email: e.currentTarget.value })
                        }}
                        placeholder="选填"
                        className={cn(inputBaseClass, 'px-3 py-1.5')}
                      />
                      {issues?.email && <p id="reg-email-error" className={fieldHint}>{issues.email}</p>}
                    </div>
                    <div className="space-y-1">
                      <label className="block text-xs font-medium opacity-85" htmlFor="reg-dept">
                        所属单位 / 部门
                      </label>
                      <input
                        id="reg-dept"
                        aria-invalid={!!issues?.dept}
                        aria-describedby={issues?.dept ? 'reg-dept-error' : undefined}
                        autoComplete="organization"
                        type="text"
                        value={regForm.department}
                        onChange={(e) => setRegForm({ ...regForm, department: e.target.value })}
                        placeholder="选填"
                        className={cn(inputBaseClass, 'px-3 py-1.5')}
                      />
                      {issues?.dept && <p id="reg-dept-error" className={fieldHint}>{issues.dept}</p>}
                    </div>
                  </div>

                  <div
                    className={cn(
                      'rounded-xl border px-3 py-2 text-xs leading-relaxed transition-colors duration-300',
                      isDark
                        ? 'border-[#C95E38]/30 bg-[#C95E38]/[0.12] text-[#F0C8B6]'
                        : 'border-[#C95E38]/25 bg-[#C95E38]/[0.08] text-[#6D331B]',
                    )}
                  >
                    注册后可为自己与家人建立最多 <strong>10 份</strong> 独立过敏原与慢病饮食档案，点餐自动守护。
                  </div>

                  <button
                    type="submit"
                    disabled={regSubmitting}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-[#FAF8F2] shadow-lg transition hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
                    style={{
                      background: 'linear-gradient(135deg, #C95E38 0%, #A24626 100%)',
                      boxShadow: '0 10px 24px rgba(162, 70, 38, 0.24)',
                    }}
                  >
                    <UserPlus className="h-4 w-4" />
                    <span>{regSubmitting ? '正在创建档案...' : '创建我的食安档案'}</span>
                  </button>
                </form>
              )}
            </div>

            {registrationReceipt && <CodeReceipt receipt={registrationReceipt} mode="register" close={returnToLogin} />}

            {/* 右下角安全健康整句标语 */}
            <div
              className={cn(
                'mt-4 border-t pt-3 text-center text-xs tracking-wide opacity-75 transition-colors duration-300',
                isDark ? 'border-white/[0.12]' : 'border-[#18452E]/[0.12]',
              )}
            >
              守护每一口安全，让健康饮食成为日常习惯
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
