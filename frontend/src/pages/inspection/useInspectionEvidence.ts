import { useCallback } from 'react'
import { aiGovernanceApi } from '@/api/aiGovernance'
import { useAuth } from '@/context/AuthContext'
import { useLatestQuery } from '@/hooks/useLatestQuery'

export function useInspectionEvidence(id: number | null) {
  const { user, isStaffOrAdmin } = useAuth()
  const load = useCallback(async (signal: AbortSignal) => {
    if (id == null || !user || !isStaffOrAdmin) throw new Error('无权查看该工单')
    const detail = await aiGovernanceApi.getInspectionEvidence(id, signal)
    if (detail?.inspectionId !== id) throw new Error('工单编号不符，请重新加载')
    return detail
  }, [id, isStaffOrAdmin, user])
  return useLatestQuery(id == null ? null : load)
}
