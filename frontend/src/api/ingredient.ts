import { request } from './client'
import type { FoodIngredient, PageResultVO } from '@/types'

export const ingredientApi = {
  list: (category?: string, signal?: AbortSignal) =>
    request.get<FoodIngredient[]>('/ingredient/list', {
      signal,
      params: category ? { category } : undefined,
    }),
  page: (params: {
    page?: number
    size?: number
    category?: string
    keyword?: string
    commonAllergen?: number
    minHazardLevel?: number
  }, signal?: AbortSignal) => request.get<PageResultVO<FoodIngredient>>('/ingredient/page', { params, signal }),
  getById: (id: number) => request.get<FoodIngredient>(`/ingredient/${id}`),
  create: (ingredient: FoodIngredient) =>
    request.post<FoodIngredient>('/ingredient/create', ingredient),
}
