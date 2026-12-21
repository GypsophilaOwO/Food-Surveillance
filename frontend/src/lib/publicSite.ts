// The public database and domain are separate from the development environment.
import { useAuth } from '@/context/AuthContext'

export const publicSite = import.meta.env.VITE_FOOD_PUBLIC === 'true'

// Consumers may read the sample ledger. Staff retain their assigned store scope.
export function useDemoReader() {
  const { isStaffOrAdmin } = useAuth()
  return publicSite && !isStaffOrAdmin
}
