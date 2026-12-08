import { request } from './client'
import type {
  DishCreateDTO,
  DishDetailJoinItem,
  DishSingleDetailVO,
  FoodDish,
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
  getDetail: (id: number) => request.get<DishSingleDetailVO>(`/dish/${id}`),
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
  }) => request.get<PageResultVO<FoodDish>>('/dish/page', { params }),
  pageDetails: (params?: DishDetailQuery & { page?: number; size?: number }) =>
    request.get<PageResultVO<DishDetailJoinItem>>('/dish/detail-page', { params }),
  create: (dto: DishCreateDTO) => request.post<FoodDish>('/dish/create', dto),
  updateStatus: (id: number, status: number) =>
    request.post<boolean>(`/dish/${id}/status`, null, { params: { status } }),
}
