import { useCallback, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  ArrowRight, BookHeart, ChevronDown, ChevronRight, CookingPot, Leaf, Megaphone,
  ScanLine, Search, ShoppingBag, Soup, Utensils, LibraryBig,
} from 'lucide-react'
import { bulletinApi, dishApi } from '@/api'
import { useLatestQuery } from '@/hooks/useLatestQuery'
import bowl from '@/assets/discover-bowl.webp'
import { FoodEmblem } from './FoodEmblem'
import './discover.css'

const filters = [
  ['GB_ALLERGEN', '常见过敏原', 'peanut'],
  ['HIGH_SODIUM', '高钠', 'salt'],
  ['HIGH_SUGAR', '高糖 / 高 GI', 'cake'],
  ['HIGH_PURINE', '高嘌呤', 'fish'],
  ['ALCOHOL', '含酒精', 'bottle'],
  ['VITAMIN_K', '含维生素 K', 'leaf'],
] as const

const tools = [
  { title: '食安知识库', description: '查添加剂、搭配和存放指南', to: '/cross-hazard?tab=rules', icon: LibraryBig },
  { title: '点餐前查一查', description: '搭配一餐，核对饮食提醒', to: '/personal-warning', icon: Utensils },
  { title: '家庭饮食档案', description: '为家人记录过敏原和偏好', to: '/personal-warning?tab=profile', icon: BookHeart },
]

function CatalogPreview() {
  const [domain, setDomain] = useState<'CN' | 'US'>('CN')
  const menu = useLatestQuery(useCallback((signal: AbortSignal) =>
    dishApi.page({ dataDomain: domain, page: 1, size: 4, status: 1, latest: true }, signal), [domain]))
  const items = menu.data?.records ?? []
  const Icon = domain === 'US' ? ShoppingBag : Soup
  return <section className="discover-section" aria-labelledby="menu-title">
    <div className="discover-heading">
      <h2 id="menu-title">逛逛食品库</h2>
      <Link to={'/dishes?status=1&domain=' + domain}>查看全部<ArrowRight size={16} /></Link>
    </div>
    <div className="catalog-toggle" role="group" aria-label="浏览食品类型">
      <button aria-pressed={domain === 'CN'} onClick={() => setDomain('CN')}><CookingPot size={17} />现烹中餐</button>
      <button aria-pressed={domain === 'US'} onClick={() => setDomain('US')}><ShoppingBag size={17} />进口包装食品</button>
    </div>
    {menu.error ? <p role="alert">食品库暂时无法加载。<button className="underline" onClick={menu.reload}>重试</button></p>
      : !items.length ? <p role="status">{menu.loading ? '正在读取食品…' : '该分类还没有在售食品'}</p>
      : <div className="preview-grid">{items.map(item => {
        const params = new URLSearchParams({ domain, keyword: item.dishName, stallId: String(item.stallId), status: '1' })
        return <Link key={item.id} to={'/dishes?' + params}>
          <span><Icon size={17} /> {item.category || (domain === 'US' ? '包装食品' : '现烹中餐')}</span>
          <h3>{item.dishName}</h3>
          <small>查看配料与详情<ChevronRight size={16} /></small>
        </Link>
      })}</div>}
  </section>
}

export default function DiscoverPage() {
  const navigate = useNavigate()
  const [domain, setDomain] = useState('ALL')
  const [keyword, setKeyword] = useState('')
  const notices = useLatestQuery(bulletinApi.getActive)
  const notice = notices.data?.find(n => n.level === 'URGENT') ?? notices.data?.[0]
  function search(query: string) {
    if (/^(?:\d{8}|\d{12,13})$/.test(query.trim().replace(/[\s-]/g, ''))) {
      navigate('/cross-hazard?tab=ocr', { state: { barcode: query.trim().replace(/[\s-]/g, '') } })
      return
    }
    const params = new URLSearchParams({ domain })
    if (query.trim()) params.set('keyword', query.trim())
    navigate('/dishes?' + params)
  }

  return <>
    <section className="discover-hero">
      <div className="discover-wrap hero-inner">
        <div className="hero-copy">
          <div className="hero-kicker"><Leaf size={16} /> 食品发现</div>
          <h1>这款食品，<span>适合我吗</span>？</h1>
          <p>搜菜品、看营养，或拍下包装核对自己的过敏原。</p>
        </div>
        <img src={bowl} width="1080" height="720" fetchPriority="high" alt="" />
        <div className="hero-lookup">
          <form role="search" aria-label="查找食品" onSubmit={event => { event.preventDefault(); search(keyword) }}>
            <label>
              <select aria-label="食品范围" value={domain} onChange={e => setDomain(e.target.value)}>
                <option value="ALL">全部食品</option>
                <option value="CN">现烹中餐</option>
                <option value="US">进口包装</option>
              </select>
              <ChevronDown aria-hidden size={16} />
            </label>
            <input aria-label="食品关键词" type="search" placeholder="菜名、配料或条码" value={keyword}
              onChange={event => setKeyword(event.target.value)} />
            <button type="submit" aria-label="搜索"><Search size={21} /><span>搜索</span></button>
          </form>
          <div className="hero-actions">
            <Link to="/cross-hazard?tab=ocr"><ScanLine size={21} />扫条码 · 查配料</Link>
            <Link to="/personal-warning?tab=profile"><BookHeart size={18} />我的饮食档案</Link>
          </div>
          <div className="hero-suggestions">
            <span>试试</span>
            {(domain === 'US' ? ['牛奶', '巧克力', '燕麦'] : ['鸡蛋', '牛肉', '花生']).map(word =>
              <button key={word} onClick={() => search(word)}>{word}</button>)}
          </div>
        </div>
      </div>
      <svg className="hero-wave" viewBox="0 0 1440 28" preserveAspectRatio="none" aria-hidden>
        <path d="M0 12 Q190 32 434 14 T823 14 T1250 10 Q1350 0 1440 10 V28 H0Z" />
      </svg>
    </section>
    <div className="discover-wrap discover-content">
      <section className="discover-section" aria-labelledby="filter-title">
        <div className="discover-heading">
          <h2 id="filter-title">按饮食关注点查找</h2>
          <Link to="/dishes?domain=ALL">全部食品<ArrowRight size={16} /></Link>
        </div>
        <p>选择标签，查看含有相关成分的食品。</p>
        <div className="discover-tags">
          {filters.map(([code, label, icon]) => (
            <Link key={code} to={'/dishes?domain=ALL&clinicalTag=' + code}>
              <FoodEmblem kind={icon} />
              <span>{label}</span>
            </Link>
          ))}
        </div>
      </section>
      <section className="discover-section" aria-labelledby="tools-title">
        <div className="discover-heading"><h2 id="tools-title">我的饮食助手</h2></div>
        <div className="discover-tools">
          {tools.map(({ title, description, icon: Icon, to }) => <Link key={to} to={to}>
            <span><Icon size={23} /></span>
            <div><h3>{title}</h3><p>{description}</p></div>
            <ChevronRight size={19} />
          </Link>)}
        </div>
      </section>
      <CatalogPreview />
      <Link className="discover-notice" to="/management?tab=bulletins">
        <Megaphone size={20} /><strong>预警通告</strong>
        <span>{notice?.title ?? (notices.error ? '通告暂时无法加载，进入查看' : notices.loading ? '加载中…' : '当前暂无生效通告')}</span>
        <ArrowRight size={18} />
      </Link>
    </div>
  </>
}
