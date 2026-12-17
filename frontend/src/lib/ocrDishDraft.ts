import type { OcrIngredientMatchResultVO, User } from '@/types'

const draftKey = 'foodsurveillance:ocr_dish_draft'

export function clearOcrDraft() {
  sessionStorage.removeItem(draftKey)
}

export function saveOcrDraft(user: User, draft: OcrIngredientMatchResultVO) {
  sessionStorage.setItem(draftKey, JSON.stringify({
    ownerId: user.id, role: user.role, stallId: user.stallId ?? null, draft,
  }))
}

// Read once, after both directories are available. Older unscoped drafts are discarded.
export function takeOcrDraft(user: User | null): OcrIngredientMatchResultVO | null {
  const raw = sessionStorage.getItem(draftKey)
  if (!raw) return null
  clearOcrDraft()
  if (!user || !['ADMIN', 'STALL_STAFF'].includes(user.role)) return null
  try {
    const value = JSON.parse(raw)
    if (value?.ownerId !== user.id || value.role !== user.role || value.stallId !== (user.stallId ?? null)
      || !Array.isArray(value.draft?.matched)) return null
    return value.draft
  } catch {
    return null
  }
}
