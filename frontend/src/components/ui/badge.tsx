import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'

const badgeVariants = cva(
  'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors',
  {
    variants: {
      variant: {
        default: 'border-transparent bg-primary text-primary-foreground',
        secondary: 'border-transparent bg-secondary text-secondary-foreground',
        outline: 'border-border text-foreground bg-card',
        ai: 'border-[#C7D2FE] bg-[#EEF2FF] text-[#4338CA] dark:border-[#4338CA]/50 dark:bg-[#312E81]/50 dark:text-[#C7D2FE]',
        safe: 'border-[#A7F3D0] bg-[#DCFCE7] text-[#14532D] dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
        care: 'border-[#FDE68A] bg-[#FEF3C7] text-[#92400E] dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
        warn: 'border-[#FED7AA] bg-[#FFEDD5] text-[#9A3412] dark:border-orange-700 dark:bg-orange-950/60 dark:text-orange-300',
        danger: 'border-[#FECACA] bg-[#FEE2E2] text-[#991B1B] dark:border-red-700 dark:bg-red-950/60 dark:text-red-300',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
)

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />
}
