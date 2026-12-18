import { request } from '@/api/client'

export type Ledger = 'FIELD' | 'DEMO'
export const scenes = {
  RESTAURANT: '社会餐厅', DELIVERY: '外卖 / 快餐', COMMUNITY: '社区助餐',
  CATERING: '企业团餐', CENTRAL: '中央厨房', RETAIL: '商超熟食',
  CAMPUS: '校园餐饮', OTHER: '其他业态',
}
export const meals = ['早餐', '午餐', '晚餐', '夜宵', '全天', '加餐', '配送']
export const units = ['枚', '克', '千克', '毫升', '升', '件', '袋']
export type Scene = keyof typeof scenes
export interface Site { id: number; name: string; venue: string; status: number }
export interface Material { id: number; name: string; unit?: string }
export interface Supplier { id: number; name: string; code: string; active: number }
export interface Options { sites: Site[]; materials: Material[]; suppliers: Supplier[] }
export interface Stats {
  lots: number; paused: number; unverified: number; receipts: number
  distribution: {supplierId: number; lots: number; receipts: number; sites: number; missing: number}[]
  scenes: { scene: Scene; sites: number; runs: number; pending: number; linked: number
    reviewed: number; falsePositive: number; falseNegative: number }[]
}
export interface Lot {
  lotId: number; ingredientId: number; ingredient: string; code: string; externalCode?: string
  supplier: string; supplierCode: string; unit: string; paused: number; manualPaused: number; held: number
}
export interface LotRow extends Lot { sites: string; available: number; deliveries: number; acceptedDeliveries: number; lastReceived: string }
export interface Receipt {
  receiptId: number; stallId: number; stallName: string; ticket: string; quantity: number
  available: number; returned: number; accepted: number; parentId?: number; receivedAt: string
}
export type Stock = Lot & Receipt
export interface Kitchen { recipes: {dishId: number; dishName: string; id?: number; name?: string}[]; stock: Stock[] }
export interface Run {
  runId: number; stallId: number; stallName: string; dishId: number; dishName: string
  scene: Scene; meal: string; pot: string; startsAt: string; endsAt: string; complete: number
  revision: number; inspectionId?: number; used?: number
}
export interface HistoryRow {
  action: string; operatorId: number; resultId: number; createdAt: string; reason?: string
  items?: string; quantity?: string; ticket?: string
  occurredAt?: string; targetId?: number
}
export interface LotTrace extends Lot {
  receipts: Receipt[]; hits: Run[]; pending: Run[]; history: HistoryRow[]
  incidents: {id:number;title:string;state:'DRAFT'|'ACTIVE'|'CLOSED'|'CANCELLED';held:number}[]
}
export interface RunTrace extends Run { recipe: string; items: (Stock & {used: number})[]; history: HistoryRow[] }
export interface Page<T> { rows: T[]; total: number }
export interface Summary extends Pick<Run, 'stallName'|'dishName'|'scene'|'meal'|'pot'|'startsAt'|'endsAt'|'complete'> {
  ingredients?: string; paused: number; lots: number
  notices?: {content: string; contact: string; publishedAt: string}[]
}
export function localTime(date = new Date()) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

export const traceApi = {
  query<T>(url: string, signal: AbortSignal) {
    return request.get<T>('/trace/' + url, {signal, silentError: true})
  },
  submit(source: Ledger, path: string, body: object, key: string) {
    return request.post<number>(`/trace/${source}/${path}`, body, {
      headers: {'Idempotency-Key': key}, silentError: true,
    })
  },
}
