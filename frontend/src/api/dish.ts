import { http, request } from './client'
import type {
  CsvDishImportCommitResultVO,
  CsvDishImportPreviewVO,
  DishCreateDTO,
  DishDetailJoinItem,
  DishSingleDetailVO,
  DishValidationResultVO,
  FoodDish,
  OcrIngredientMatchResultVO,
  PageResultVO,
} from '@/types'

export interface DishDetailQuery {
  dishId?: number
  stallId?: number
  category?: string
  isRaw?: number
  keyword?: string
  dataDomain?: string
  ingredientId?: number
  clinicalTag?: string
  status?: number
}

export const dishApi = {
  list: (stallId?: number, dataDomain?: string) =>
    request.get<FoodDish[]>('/dish/list', {
      params: {
        ...(stallId ? { stallId } : {}),
        ...(dataDomain ? { dataDomain } : {}),
      },
    }),
  getDetail: (id: number, signal?: AbortSignal) => request.get<DishSingleDetailVO>(`/dish/${id}`, { signal }),
  listDetails: (params?: DishDetailQuery) =>
    request.get<DishDetailJoinItem[]>('/dish/detail-list', { params }),
  page: (params?: {
    page?: number
    size?: number
    stallId?: number
    category?: string
    keyword?: string
    status?: number
    dataDomain?: string
    latest?: boolean
  }, signal?: AbortSignal) => request.get<PageResultVO<FoodDish>>('/dish/page', { params, signal }),
  pageDetails: (params?: DishDetailQuery & { page?: number; size?: number }, signal?: AbortSignal) =>
    request.get<PageResultVO<DishDetailJoinItem>>('/dish/detail-page', { params, signal }),
  validate: (dto: DishCreateDTO, editingDishId?: number | null, signal?: AbortSignal) =>
    request.post<DishValidationResultVO>('/dish/validate', dto, {
      signal,
      params: editingDishId ? { editingDishId } : undefined,
      silentError: true,
    }),
  create: (dto: DishCreateDTO) => request.post<FoodDish>('/dish/create', dto),
  update: (id: number, dto: DishCreateDTO) => request.put<FoodDish>(`/dish/${id}`, dto),
  updateStatus: (id: number, status: number) =>
    request.post<boolean>(`/dish/${id}/status`, null, { params: { status } }),
  matchIngredientsFromOcr: (dto: {
    ingredientNames: string[]
    extractedText?: string
    extractedNutrition?: Record<string, unknown>
    dishName?: string
  }) => request.post<OcrIngredientMatchResultVO>('/dish/match-ingredients', dto),
  downloadCsvTemplate: async () => {
    const res = await http.get<Blob>('/dish/import-template', { responseType: 'blob' })
    const url = URL.createObjectURL(res.data)
    const a = document.createElement('a')
    a.href = url
    a.download = 'FoodSurveillance_菜品批量导入模板.csv'
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  },
  previewCsvImport: (file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return request.post<CsvDishImportPreviewVO>('/dish/import-csv/preview', fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
  },
  commitCsvImport: (items: DishCreateDTO[]) =>
    request.post<CsvDishImportCommitResultVO>('/dish/import-csv/commit', items),
}
