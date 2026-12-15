import { useId } from 'react'
import { cn } from '@/lib/utils'

interface BrandSealProps {
  className?: string
  title?: string
}

/**
 * FoodSurveillance 专属品牌标识：东方朱泥版画 · 陶锅暖芽留白印章
 * 深松绿印底 + 朱泥赤陶暖阳与锅身腰饰 + 暖象牙留白陶锅与舒展嫩芽
 */
export function BrandSeal({ className, title = 'FoodSurveillance 陶锅暖芽印章' }: BrandSealProps) {
  const uid = useId().replace(/:/g, '')
  const gradId = `fs_seal_bg_${uid}`

  return (
    <svg
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label={title}
      className={cn('h-10 w-10 shrink-0 select-none', className)}
    >
      <defs>
        <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#1E5238" />
          <stop offset="100%" stopColor="#113322" />
        </linearGradient>
      </defs>
      {/* 深松绿圆角方章主体 */}
      <rect x="6" y="6" width="108" height="108" rx="28" fill={`url(#${gradId})`} />
      {/* 细刻内框印边 */}
      <rect
        x="14"
        y="14"
        width="92"
        height="92"
        rx="21"
        stroke="rgba(250,246,236,0.32)"
        strokeWidth="1.9"
      />
      {/* 朱泥暖阳圆印 */}
      <circle cx="40" cy="34" r="6.3" fill="#C95E38" />
      {/* 刀刻留白嫩芽 */}
      <path d="M58 55 C57 35 71 24 88 26 C86 44 74 55 58 55 Z" fill="#FAF6EC" />
      <path
        d="M60 53 C67 44 74 37 82 31"
        stroke="#18452E"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      {/* 袅袅留白热气 */}
      <path
        d="M47 52 C44 45 50 40 48 33"
        stroke="#FAF6EC"
        strokeWidth="2.7"
        strokeLinecap="round"
        opacity="0.88"
      />
      {/* 留白双耳小砂锅 */}
      <path
        d="M29 61 H91 V72 C91 87 77 95 60 95 C43 95 29 87 29 72 V61 Z"
        fill="#FAF6EC"
      />
      {/* 朱泥赤陶腰饰 */}
      <path d="M35 71 H85" stroke="#C95E38" strokeWidth="4.7" strokeLinecap="round" />
      {/* 双耳 */}
      <path
        d="M29 65 H23 C20 65 20 74 24 74 H29"
        stroke="#FAF6EC"
        strokeWidth="3.3"
        strokeLinecap="round"
      />
      <path
        d="M91 65 H97 C100 65 100 74 96 74 H91"
        stroke="#FAF6EC"
        strokeWidth="3.3"
        strokeLinecap="round"
      />
    </svg>
  )
}
