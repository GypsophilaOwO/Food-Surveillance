import { http, request } from './client'
import type { FileUploadResult } from '@/types'

export const fileApi = {
  preview: (filename: string) =>
    http.get<Blob>('/uploads/' + encodeURIComponent(filename), { responseType: 'blob' }),
  uploadImage: (file: File) => {
    const formData = new FormData()
    formData.append('file', file)
    return request.post<FileUploadResult>('/files/upload', formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
    })
  },
}
