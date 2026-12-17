import type { FormEvent } from 'react'
import { useSave } from './useSave'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { actionLabels, type Detail, type Change, type Evidence } from '@/api/incidents'
import type { Ledger } from '@/api/trace'
import { control, Field, muted, Tag } from '@/pages/trace/shared'

const hints = {
  DISPATCH:'立即暂停所选批次的新增领用和调拨，并为每家接收门店创建一张任务。不会扣库存、扣分或发布公告。',
  REFRESH:'保存新版本并保留旧快照。处置中的任务将按新范围重新派发，所有门店须重新核对。',
  SIGN:'确认已收到任务，并按验收单清点结余和核实供餐去向。',
  SUBMIT:'每张单据均须清点。若实际使用了候选批次，请联系监管员在影响范围中补录历史用量并更新范围。退货请先在追溯台账中登记，回执本身不扣库存。',
  RECONCILE:'仅限首次派发时已有的锅次。按原始领料凭证补录实际用量，将扣除对应结余，保留所有暂停限制。保存后需确认范围差异并重新派发。',
  APPROVE:'请对照原单、现场清点和候选锅次核查依据，确认差异已经解释。',
  RETURN:'说明缺失的凭据或需要门店重新核对的数量，保留历次回执。',
  CLOSE:'结案会保留每个批次的限制。核实后可逐批解除本事件的限制。',
  CANCEL:'撤销尚未派发的事件，保留立案与撤销记录。',
  REOPEN:'按最新台账生成新范围，恢复本事件限制并重新派发全部门店任务。',
  RELEASE:'只解除该事件对所选批次的限制。其他事件与手动暂停仍然有效。',
  HOLD:'恢复该批次在本事件下的限制，禁止新增领用与调拨。',
  NOTICE:'填写消费者可以看到的文稿及咨询渠道，勿写入内部单号、供应商资料或个人信息。保存草稿后还需审核。',
  PUBLISH:'仅在本版已确认使用的正式餐次下显示，取代先前版本。不会向站外发送消息。',
  WITHDRAW:'撤回后不再公开显示，历史文稿和审核记录将保留。',
}

function imageData(file:File) {
  return new Promise<string>((resolve,reject)=>{
    if(file.size>2*1024*1024) return reject(new Error('请使用 2 MB 以内的 JPG 或 PNG 图片'))
    const reader=new FileReader()
    reader.onload=()=>resolve(String(reader.result).split(',')[1])
    reader.onerror=()=>reject(new Error('读取图片失败，请重新选择'))
    reader.readAsDataURL(file)
  })
}

export function ActionDialog({source,info,change,close,saved}:{
  source:Ledger;info:Detail;change:Change;close:()=>void;saved:()=>void
}) {
  const {busy,error,save}=useSave(source,saved)
  const {action,stallId,lotId,noticeId,runId}=change
  const run=info.scope.runs.find(r=>r.runId===runId)
  const candidates=run ? info.scope.receipts.filter(r=>r.stallId===run.stallId && r.receivedAt<=run.startsAt &&
    run.matches.some(m=>!m.receiptId && r.lotId===m.lotId)) : []
  const site=info.tasks.find(t=>t.stallId===stallId)
  const lot=info.holds?.find(h=>h.lotId===lotId)
  const notice=info.notices?.find(n=>n.id===noticeId)
  const receipts=info.scope.receipts.filter(r=>r.stallId===stallId)
  const pending=info.scope.runs.filter(r=>r.stallId===stallId && r.matches.some(m=>!m.receiptId))
  const dispatch=action==='DISPATCH'||action==='REOPEN'||(action==='REFRESH' && info.state==='ACTIVE')
  const label=actionLabels[action]
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    const form=new FormData(e.currentTarget)
    const text=(key:string)=>String(form.get(key)??'').trim()
    void save(info.id,async ()=>{
      let evidence:Evidence|undefined
      if(action==='SUBMIT') {
        const photo=form.get('photo') as File
        evidence={
          lines:receipts.map(r=>({receiptId:r.receiptId,counted:Number(text('count'+r.receiptId)),isolated:Number(text('iso'+r.receiptId)),difference:text('diff'+r.receiptId)})),
          excluded:pending.map(r=>({runId:r.runId,basis:text('basis'+r.runId)})),
          image:photo?.size ? await imageData(photo) : undefined,
        }
      }
      const history=run ? {runId:run.runId,receiptId:Number(text('receipt')),quantity:Number(text('quantity'))} : undefined
      return {action,stallId,lotId,noticeId,history,version:info.version,digest:info.digest,reason:text('reason'),evidence,
        content:text('content')||undefined,contact:text('contact')||undefined,dueHours:dispatch?Number(text('hours')):undefined}
    })
  }
  return <Dialog open onOpenChange={v=>{if(!v&&!busy)close()}}>
    <DialogContent className="max-w-xl overflow-x-hidden">
      <DialogHeader>
        <DialogTitle className="flex flex-wrap items-center gap-2 pr-4">{label}<Tag warn={source==='DEMO'}>{source==='DEMO'?'模拟演练':'正式账本'}</Tag></DialogTitle>
        <DialogDescription className="break-all leading-relaxed">#{info.id} · {info.title}　{site?.stallName || lot?.code}</DialogDescription>
      </DialogHeader>
      <form onSubmit={submit} className="min-w-0 space-y-4">
        <p className="rounded-xl bg-muted/70 p-3 text-sm leading-6">{hints[action]}</p>
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          {dispatch && <Field label="门店处理时限（小时）"><input className={control} name="hours" type="number" min="1" max="720" defaultValue="24" required/></Field>}
          {action==='RECONCILE' && run && <>
            <p className="break-all text-sm">{run.stallName} · {run.pot} · {run.dishName} · {run.startsAt}</p>
            <Field label="已查实的验收单"><select className={control} name="receipt" defaultValue="" required>
              <option value="" disabled>选择原始凭证对应的批次和单据</option>
              {candidates.map(r=><option key={r.receiptId} value={r.receiptId} disabled={r.available<=0}>{r.code} · #{r.receiptId} {r.ticket} · 余 {r.available} {r.unit}</option>)}
            </select></Field>
            <Field label="该单历史用量（按所选单据单位）"><input className={control} name="quantity" type="number" min="0.001" step="0.001" required/></Field>
          </>}
          {action==='SUBMIT' && <>
            {receipts.map(r=>{
              const step=['枚','件','袋'].includes(r.unit)?1:0.001
              return <div key={r.receiptId} className="space-y-2 rounded-xl border p-3">
                <div className="break-all text-sm font-semibold">{r.ingredient} · {r.code} · 单 #{r.receiptId}</div>
                <p className={muted}>凭证 {r.ticket} · 结余 {r.available} {r.unit} · 台账已退 {r.returned} {r.unit}</p>
                <div className="grid grid-cols-2 gap-2">
                  <Field label={'实际清点（'+r.unit+'）'}><input className={control} type="number" name={'count'+r.receiptId} min="0" step={step} required/></Field>
                  <Field label={'现场隔离（'+r.unit+'）'}><input className={control} type="number" name={'iso'+r.receiptId} min="0" step={step} required/></Field>
                </div>
                <Field label="差异或未隔离去向"><input className={control} name={'diff'+r.receiptId} maxLength={300} placeholder="有差异时必填"/></Field>
              </div>
            })}
            {pending.map(r=><Field key={r.runId} label={r.pot+' · 排除候选批次的依据'}>
              <textarea className={control} name={'basis'+r.runId} maxLength={300} required placeholder="填写已核对的领料凭证和实际来源，无法确认时请暂缓提交"/>
            </Field>)}
            <Field label="现场凭据图片（可选，PNG / JPG，最大 2 MB）"><input type="file" name="photo" className={control} accept="image/png,image/jpeg"/></Field>
          </>}
          {action==='NOTICE' && <>
            <Field label="公开文稿"><textarea className={control} name="content" maxLength={600} required rows={4} defaultValue={info.notices?.[0]?.content}/></Field>
            <Field label="咨询渠道"><input className={control} name="contact" maxLength={100} required defaultValue={info.notices?.[0]?.contact}/></Field>
          </>}
          {notice && <blockquote className="whitespace-pre-wrap break-all rounded-lg border p-3 text-sm">{notice.content}<br/>咨询渠道　{notice.contact}</blockquote>}
          <Field label={action==='SUBMIT'?'处置经过与凭证编号':'操作依据与说明'}>
            <textarea className={control} name="reason" rows={3} maxLength={run?160:600} required placeholder={run?'请记录领料凭证号和核查依据':'请记录实际核实内容，供后续复盘'}/>
          </Field>
        </fieldset>
        {error && <div role="alert" className="text-sm text-destructive">{error}</div>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={close}>取消</Button>
          <Button type="submit" disabled={busy}>{busy?'正在保存…':label}</Button>
        </div>
      </form>
    </DialogContent>
  </Dialog>
}
