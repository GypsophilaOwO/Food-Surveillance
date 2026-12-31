import { Link, NavLink, useLocation } from 'react-router-dom'
import { ChevronDown, Compass, HeartPulse, Menu, ScanLine, Soup } from 'lucide-react'
import { BrandSeal } from '@/components/brand/BrandLogo'

const destinations = [
  { to: '/', name: '发现', icon: Compass },
  { to: '/dishes?domain=ALL', name: '食品库', icon: Soup },
  { to: '/personal-warning', name: '饮食档案', icon: HeartPulse },
  { to: '/cross-hazard?tab=ocr', name: '智能检测', icon: ScanLine },
]

export function ReaderNavigation({ openMenu }: { openMenu: () => void }) {
  return <>
    <Link to="/" className="reader-logo" aria-label="FoodSurveillance 食品发现">
      <BrandSeal className="size-10" />
      <span>FoodSurveillance</span>
    </Link>
    <nav aria-label="饮食导航" className="reader-nav">
      {destinations.map(({ to, name, icon: Icon }) => (
        <NavLink key={to} to={to} end><Icon size={20} />{name}</NavLink>
      ))}
      <button type="button" onClick={openMenu} aria-label="打开导航">
        <Menu className="lg:hidden" size={20} />更多<ChevronDown size={14} className="hidden lg:block" />
      </button>
    </nav>
  </>
}

const headings: Record<string, [string, string]> = {
  '/dishes': ['食品库', '查找现烹菜品和进口包装食品，查看配料、营养与过敏原。'],
  '/personal-warning': ['我的饮食档案', '为自己和家人管理饮食偏好，点餐前核对整餐风险。'],
  '/cross-hazard': ['智能食安检测', '选择食品或识别包装配料，核对需要留意的成分。'],
  '/overview': ['巡检与风险总览', '查看各档口的巡检分级、整改进度与预警。'],
}

export function ReaderTitle({ title }: { title?: string }) {
  const { pathname, search } = useLocation()
  const packaging = pathname === '/cross-hazard' && new URLSearchParams(search).get('tab') === 'ocr'
  const [heading, text] = headings[pathname] ?? [title, '']
  return <div className="reader-title">
    <div>
      <h1>{packaging ? '读懂食品包装' : heading}</h1>
      {text && <p>{packaging ? '条码查商品，实物配料表核对个人饮食风险。' : text}</p>}
    </div>
    {(pathname === '/dishes' || pathname === '/personal-warning') &&
      <Link to="/cross-hazard?tab=ocr"><ScanLine size={18} />查包装食品</Link>}
  </div>
}
