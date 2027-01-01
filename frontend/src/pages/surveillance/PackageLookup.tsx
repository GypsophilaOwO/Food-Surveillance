import { useEffect, useRef, useState } from 'react'
import { Camera, ExternalLink, ImagePlus } from 'lucide-react'
import { ApiError } from '@/api/client'
import { FoodEmblem } from '../discover/FoodEmblem'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { lookupPackage, retailCode, type PackageReference } from './packageReference'

interface Props {
  initialCode: string
  onChangeProduct: () => void
}

export function PackageLookup({ initialCode, onChangeProduct }: Props) {
  const [value, setValue] = useState(initialCode)
  const [product, setProduct] = useState<PackageReference | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => {
    request.current?.abort()
    request.current = null
  }, [])

  function changeProduct(next: string) {
    request.current?.abort()
    request.current = null
    setBusy(false)
    setProduct(null)
    setMessage('')
    setValue(next)
    onChangeProduct()
  }

  async function readPhoto(file: File) {
    changeProduct('')
    if (file.size > 20 * 1024 * 1024) {
      setMessage('照片超过 20 MB，请裁剪至条码区域或输入数字。')
      return
    }
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setMessage('正在本机识别条码…')
    let code: string | null = null
    try {
      const { readBarcode } = await import('./barcodeReader')
      code = await readBarcode(file)
    } catch {
      // Some mobile browsers cannot decode HEIC or lack createImageBitmap.
    }
    if (controller.signal.aborted) return
    setValue(code || '')
    setMessage(code ? '请比对包装上的数字，确认后点击查询。' : '没读清条码，请输入条码下方的数字，或直接核对配料表。')
    setBusy(false)
  }

  async function search() {
    if (busy) return
    const code = retailCode(value)
    if (!code) {
      setMessage('条码位数或校验位有误，请核对包装上的 8、12 或 13 位数字。')
      return
    }
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setProduct(null)
    setMessage('正在查询公开商品资料…')
    try {
      const result = await lookupPackage(code, controller.signal)
      if (controller.signal.aborted) return
      setProduct(result)
      setMessage(result ? '' : '公开库暂未收录这个条码。数字无误就不用重扫，点下方「拍配料表」继续核对。')
    } catch (error) {
      if (controller === request.current) setMessage(error instanceof ApiError && error.code === 429
        ? '查询繁忙，请稍后再试，或直接拍配料表。'
        : '暂时无法核实条码资料，请直接核对实物配料表。')
    } finally {
      if (controller === request.current) setBusy(false)
    }
  }

  return <Card className="barcode-lookup">
    <CardHeader>
      <div>
        <CardTitle>查商品条码</CardTitle>
        <p>核对配料可跳过这一步。</p>
      </div>
      <FoodEmblem kind="carton" />
    </CardHeader>
    <CardContent className="space-y-3">
      <div className="barcode-pick flex gap-2">
        {(['camera', 'album'] as const).map(mode =>
          <label key={mode} className="flex h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border border-border text-sm font-medium hover:bg-muted/60 focus-within:ring-2 focus-within:ring-ring">
            {mode === 'camera' ? <><Camera size={17} />拍条码</> : <><ImagePlus size={17} />条码照片</>}
            <input className="sr-only" type="file" accept="image/*" capture={mode === 'camera' ? 'environment' : undefined}
              onChange={event => {
                const file = event.target.files?.[0]
                if (file) void readPhoto(file)
                event.target.value = ''
              }} />
          </label>)}
      </div>
      <form className="flex gap-2" onSubmit={event => { event.preventDefault(); void search() }}>
        <input type="text" inputMode="numeric" aria-label="商品条码" placeholder="或输入条码数字"
          className="h-11 min-w-0 flex-1 rounded-xl border border-border bg-background px-3 text-base tabular-nums"
          autoComplete="off" maxLength={25} value={value} onChange={event => changeProduct(event.target.value)} />
        <Button className="h-11" type="submit" disabled={busy || !value.trim()}>查询</Button>
      </form>
      <p className="text-xs leading-relaxed text-muted-foreground">本机识别条码。点击查询后，本站只向 Open Food Facts 提交条码，不会发送照片或个人档案。</p>
      <div role="status" className="text-sm leading-relaxed empty:hidden">
        {message && <p className="rounded-xl bg-muted p-3">{message}</p>}
        {product && <div className="space-y-2 rounded-xl border border-border bg-muted/40 p-3 [overflow-wrap:anywhere]">
          <strong>{product.name || '品名缺失'}</strong>
          <p className="text-xs">{product.brand || '品牌缺失'} · {product.quantity || '规格缺失'} · {product.code}</p>
          {product.ingredients ? <details>
            <summary className="cursor-pointer font-medium">公开库配料原文</summary>
            <p className="mt-1 whitespace-pre-line">{product.ingredients}</p>
          </details> : <p>公开库缺少配料表。</p>}
          <p>请对照品牌、规格和版本。公开资料可能过期，个人核对只使用你提交的实物标签。</p>
          <div className="flex flex-wrap gap-3 text-xs text-primary underline">
            <a href={'https://world.openfoodfacts.org/product/' + product.code} target="_blank" rel="noreferrer">Open Food Facts <ExternalLink className="inline" size={12} /></a>
            <a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noreferrer">ODbL</a>
            <a href="https://opendatacommons.org/licenses/dbcl/1-0/" target="_blank" rel="noreferrer">DbCL</a>
          </div>
        </div>}
      </div>
    </CardContent>
  </Card>
}
