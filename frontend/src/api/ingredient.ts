import { request } from './client'
import type { FoodIngredient } from '@/types'

export const ingredientApi = {
  list: (category?: string) =>
    request.get<FoodIngredient[]>('/ingredient/list', {
      params: category ? { category } : undefined,
    }),
  getById: (id: number) => request.get<FoodIngredient>(`/ingredient/${id}`),
  create: (ingredient: FoodIngredient) =>
    request.post<FoodIngredient>('/ingredient/create', ingredient),
}
