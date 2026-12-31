import { request } from '@/api/client'

// Validate retail GTINs as strings, including the leading zeros of UPC-A numbers.
export function retailCode(value: string): string | null {
  const code = value.replace(/[\s-]/g, '')
  if (!/^(?:\d{8}|\d{12,13})$/.test(code) || /^0+$/.test(code)) return null
  let sum = 0
  for (let i = code.length - 1; i >= 0; i--) {
    sum += Number(code[i]) * ((code.length - i) % 2 === 0 ? 3 : 1)
  }
  return sum % 10 === 0 ? code : null
}

export interface PackageReference {
  name: string
  brand: string
  quantity: string
  ingredients: string
  code: string
}

// Only the signed-in site's API can call the isolated catalog gateway.
export async function lookupPackage(value: string, signal: AbortSignal): Promise<PackageReference | null> {
  const code = retailCode(value)
  if (!code) throw new Error('Invalid GTIN')
  const result = await request.get<PackageReference | null>('/cross-hazard/package/' + code, {
    signal, timeout: 15000, silentError: true,
  })
  if (result === null) return null
  if (result?.code !== code || ![result.name, result.brand, result.quantity, result.ingredients]
    .every(field => typeof field === 'string')) throw new Error('Unverified product')
  return result
}
