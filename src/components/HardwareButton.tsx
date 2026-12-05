import type { ButtonHTMLAttributes, ReactNode } from 'react'

type Props = ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean; children: ReactNode }

export function HardwareButton({ active = false, children, className = '', ...props }: Props) {
  return <button {...props} className={`hardware-button ${active ? 'hardware-button-active' : ''} ${className}`}>
    {children}
  </button>
}
