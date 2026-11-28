import { request } from './client'
import type { JobPosition, JobPositionCreateDTO } from '@/types'

export const jobPositionApi = {
  list: (silentError = false) =>
    request.get<JobPosition[]>('/job-position/list', { silentError }),
  create: (dto: JobPositionCreateDTO) => request.post<JobPosition>('/job-position', dto),
  remove: (id: number) => request.delete<void>(`/job-position/${id}`),
}
