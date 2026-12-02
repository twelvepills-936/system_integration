import { ReactNode } from 'react';
import { Glass } from 'glisse';

interface GlassPanelProps {
  children: ReactNode;
  className?: string;
  outerClassName?: string;
}

export function GlassPanel({ children, className = 'p-6 space-y-5', outerClassName = 'rounded-2xl' }: GlassPanelProps) {
  return (
    <Glass variant="regular" className={`glass-panel min-w-0 ${outerClassName}`}>
      <div className={`relative z-10 min-w-0 ${className}`}>{children}</div>
    </Glass>
  );
}
