import { ReactNode } from 'react';
import { Glass } from 'glisse';

interface GlassPanelProps {
  children: ReactNode;
  className?: string;
}

export function GlassPanel({ children, className = '' }: GlassPanelProps) {
  return (
    <Glass variant="regular" className={`glass-panel min-w-0 ${className}`}>
      <div className="relative z-10 min-w-0">{children}</div>
    </Glass>
  );
}
