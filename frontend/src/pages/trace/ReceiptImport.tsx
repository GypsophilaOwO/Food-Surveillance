import { useState, type FormEvent } from 'react'
import { Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { localTime, units, type Ledger, type Options } from '@/api/trace'
import { control, Field, muted, Tag } from './shared'

const columns = ['账本','外部行号','门店ID','供应商编号','原料名称','外包装批号','凭证编号','到货时间','验收结果','数量','单位']

// 模板要求一张验收单占一个物理行，支持 Excel 转义双引号和逗号。
function cells(line: string) {
  const fields: string[] = []
  const token = /(?:^|,)(?:"((?:[^"]|"")*)"|([^",]*))(?=,|$)/gy
  let offset = 0
  while (offset <= line.length) {
    // 每列都从首字符开始匹配，显式消费分隔符，空的批号不会错位。
    token.lastIndex = offset
    const match = token.exec(line)
    if (!match) throw new Error('CSV 双引号或分隔符不规范')
    fields.push((match[1]?.replaceAll('""','"') ?? match[2]).trim())
    if (token.lastIndex===line.length) break
    if (token.lastIndex===offset) throw new Error('首列需填写账本')
    offset = token.lastIndex
  }
  if (fields.length!==columns.length) throw new Error('列数与模板不符')
  return fields
}

function preview(text: string, options: Options, source: Ledger) {
  const rows = text.trim().split(/\r?\n/)
  if (cells(rows.shift() || '').join(',')!==columns.join(',')) throw new Error('请使用下载的模板表头，并保存为 UTF-8 CSV')
  if (!rows.length || rows.length>100) throw new Error('每次导入 1 至 100 行')
  const seen = new Set<string>()
  const unitMap = new Map(options.materials.map(i=>[i.id,i.unit]))
  return rows.map((row,index) => {
    try {
      const [ledger,lineKey,siteId,code,name,externalCode,ticket,date,verdict,amount,unit] = cells(row)
      if (ledger!==source) throw new Error('所属账本与页面不一致')
      if (!/^[A-Za-z0-9_.:-]{1,60}$/.test(lineKey) || seen.has(lineKey)) throw new Error('行号缺失、格式错误或重复')
      seen.add(lineKey)
      const site = options.sites.find(s=>String(s.id)===siteId && s.status===1)
      const supplier = options.suppliers.find(s=>s.code===code && s.active)
      const ingredient = options.materials.find(i=>i.name===name)
      if (!site || !supplier || !ingredient) throw new Error('门店、供应商或原料未匹配，请先核对基础档案')
      if (!ticket || ticket.length>120 || externalCode.length>100) throw new Error('缺少凭证号或编号过长')
      if (!units.includes(unit) || (unitMap.get(ingredient.id) && unitMap.get(ingredient.id)!==unit)) throw new Error('单位不支持或与既有记录不一致')
      unitMap.set(ingredient.id,unit)
      if (!/^\d{1,12}(?:\.\d{1,3})?$/.test(amount) || Number(amount)<=0 ||
         (['枚','件','袋'].includes(unit) && !Number.isInteger(Number(amount)))) throw new Error('数量无效')
      if (!['通过','拒收'].includes(verdict)) throw new Error('验收结果请填通过或拒收')
      const receivedAt = date.replace(' ','T')
      if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/.test(receivedAt) ||
          !Number.isFinite(Date.parse(receivedAt)) || localTime(new Date(receivedAt))!==receivedAt.slice(0,16)
          || Date.parse(receivedAt)>Date.now()) throw new Error('到货时间无效或晚于当前时间')
      return {site, supplier, ingredient, lineKey, receipt:{stallId:site.id,supplierId:supplier.id,
        ingredientId:ingredient.id, externalCode,ticket,receivedAt,accepted:verdict==='通过',quantity:Number(amount),unit}}
    } catch(e) {
      throw new Error(`第 ${index+2} 行 · ${e instanceof Error ? e.message : '内容异常'}`)
    }
  })
}

export function ReceiptImport({source, options, send}: {
  source: Ledger; options: Options; send: (path: string, body: object) => void
}) {
  const [rows, setRows] = useState<ReturnType<typeof preview>>([])
  const [error, setError] = useState('')
  const template = 'data:text/csv;charset=utf-8,'+encodeURIComponent('\uFEFF'+columns.join(',')+'\r\n')
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!rows.length) { setError('请先选择填写完成的 CSV 文件'); return }
    send('receipts/import',{ledger:source,lines:rows.map(({lineKey,receipt})=>({lineKey,receipt}))})
  }
  return <form id="trace-write" className="min-w-0 space-y-3" onSubmit={submit}>
    <Button variant="outline" size="sm" asChild><a href={template} download="trace-receipts.csv"><Download size={15}/>下载验收模板</a></Button>
    <p className={muted}>每行一张验收单，账本填 {source}。外部行号用采购系统的唯一单据行号，重试时保持不变。到货时间按 YYYY-MM-DD HH:mm 填写，验收结果填“通过”或“拒收”。</p>
    <details className={muted}>
      <summary className="cursor-pointer">查看可用门店 ID 与供应商编号</summary>
      <div className="max-h-32 overflow-y-auto py-1">
        {options.sites.filter(s=>s.status===1).map(s=><p key={s.id}>门店 {s.id} · {s.name}</p>)}
        {options.suppliers.filter(s=>s.active).map(s=><p key={s.id}>供应商 {s.code} · {s.name}</p>)}
      </div>
    </details>
    <Field label="选择 UTF-8 CSV 文件 · 最多 100 行">
      <input required className={control} type="file" accept=".csv" onChange={async e=>{
        const input = e.currentTarget
        const file = input.files?.[0]
        setRows([]); setError('')
        if (!file) return
        if (file.size>512*1024) { setError('文件不能超过 512 KB'); return }
        try {
          const text = await file.text()
          if (file===input.files?.[0]) setRows(preview(text,options,source))
        } catch(err) { if (file===input.files?.[0]) setError(err instanceof Error ? err.message : '无法读取文件') }
      }}/>
    </Field>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {rows.length>0 && <>
      <div className="max-h-64 divide-y overflow-y-auto rounded-xl border px-3">
        {rows.map(r=><div className="space-y-1 break-all py-2 text-sm" key={r.lineKey}>
          <b>{r.site.name} · {r.ingredient.name} {r.receipt.quantity}{r.receipt.unit}</b> <Tag warn={!r.receipt.accepted || !r.receipt.externalCode}>{!r.receipt.accepted?'拒收':r.receipt.externalCode?'通过':'缺批号'}</Tag>
          <p className={muted}>{r.supplier.name} · {r.receipt.externalCode || '待补'} · 凭证 {r.receipt.ticket} · {r.receipt.receivedAt.replace('T',' ')}</p>
        </div>)}
      </div>
      <Field label={`共 ${rows.length} 行，提交失败时整批回滚`}>
        <span className="text-xs"><input required type="checkbox"/> 已核对账本、到货单据和原料单位</span>
      </Field>
    </>}
  </form>
}
