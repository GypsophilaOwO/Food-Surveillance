import { request } from './client'
import type { Ledger, Run, Scene } from './trace'

export interface Delivery {
  receiptId:number; lotId:number; code:string; externalCode:string; ingredient:string; supplier:string; unit:string
  stallId:number; stallName:string; ticket:string; receivedAt:string; parentId?:number; quantity:number; available:number; returned:number
}
export interface MealRun extends Omit<Run,'complete'> {
  complete:boolean; recipe:string
  matches:{lotId:number;receiptId?:number;used?:number}[]
}
export interface Scope {
  receipts:Delivery[]; runs:MealRun[]; confirmed:number; pending:number; siteCount:number
  returns:{eventId:number;receiptId:number;ticket:string;quantity:number;occurredAt:string}[]
  totals:Record<string,{incoming:number;used:number;available:number;returned:number}>
}
export interface Preview {
  scope:Scope; digest:string
  inspection?: {inspectionId:number;runId:number;reviewId:number;level:string}
}
export interface Incident {
  id:number; title:string; state:'DRAFT'|'ACTIVE'|'CLOSED'|'CANCELLED'; version:number; revision:number
  createdAt:string; updatedAt:string
}
export interface BoardRow extends Incident {
  tasks:number; approved:number; overdue:number; taskStates?:string; rehearsalScene?:Scene
}
export interface Task {
  id:number; stallId:number; stallName:string; state:'OPEN'|'SIGNED'|'SUBMITTED'|'RETURNED'|'APPROVED'
  signedBy?:number; signedAt?:string; dueAt:string; overdue:number
}
export interface Proof {id:number; taskId:number; operatorId:number; evidence:string; details:string; mediaType?:string; createdAt:string}
export interface Evidence {
  lines:{receiptId:number; counted:number; isolated:number; difference:string}[]
  excluded:{runId:number;basis:string}[]
  image?:string
}
export interface Notice {
  id:number; revision:number; content:string; contact:string; state:'DRAFT'|'PUBLISHED'|'WITHDRAWN'|'SUPERSEDED'
  authorId:number; approvedBy?:number; publishedAt?:string
}
export const actionLabels = {
  RECONCILE:'补录历史用量',
  CREATE:'登记事件', DISPATCH:'确认暂停并派发', REFRESH:'确认更新范围', SIGN:'签收任务', SUBMIT:'提交回执',
  APPROVE:'复核通过', RETURN:'退回补证', CLOSE:'复核结案', CANCEL:'撤销立案', REOPEN:'重新立案',
  RELEASE:'解除本事件限制', HOLD:'重新限制', NOTICE:'保存公告草稿', PUBLISH:'审核并发布', WITHDRAW:'撤回公告',
}
export type Operation = Exclude<keyof typeof actionLabels,'CREATE'>
export interface Detail extends Incident,Preview {
  owner?:string; origin?:string; clue?:string; openedBy?:number; viewRevision:number; savedAt:string
  tasks:Task[]; evidence:Proof[]; stale?:boolean; current?:Scope; notices?:Notice[]
  holds?:{lotId:number;code:string;manualPaused:number;held:number;otherHolds:number}[]
  events:{version:number;revision:number;operatorId:number;action:keyof typeof actionLabels;reason:string;lotId?:number;stallId?:number;createdAt:string}[]
}
export interface Change {action:Operation;stallId?:number;lotId?:number;noticeId?:number;runId?:number}
export const incidentApi = {
  installRehearsal: ()=>request.post<{created:number;ids:number[]}>('/incidents/DEMO/rehearsal',{}, {silentError:true}),
  list: (src:Ledger,signal:AbortSignal)=>request.get<BoardRow[]>(`/incidents/${src}`,{signal,silentError:true}),
  preview: (src:Ledger,lotIds:number[],signal:AbortSignal,inspectionId?:number)=>request.post<Preview>(`/incidents/${src}/preview`,{lotIds,inspectionId},{signal,silentError:true}),
  detail: (src:Ledger,id:number,revision?:number,signal?:AbortSignal)=>
    request.get<Detail>(`/incidents/${src}/${id}`,{params:{revision},signal,silentError:true}),
  picture: (src:Ledger,id:number,receipt:number,signal?:AbortSignal)=>request.get<{mediaType:string;image:string}>(`/incidents/${src}/${id}/receipts/${receipt}/image`,{signal}),
  save: (src:Ledger,id:number|undefined,body:object,key:string)=>
    request.post<number>(`/incidents/${src}`+(id ? `/${id}/actions` : ''),body,{headers:{'Idempotency-Key':key},silentError:true}),
}
