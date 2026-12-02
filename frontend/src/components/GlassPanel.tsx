import { ReactNode, MouseEvent } from 'react';
import { Glass } from 'glisse';

interface GlassPanelProps {
  children: ReactNode;
  className?: string;
}

export function GlassPanel({ children, className = '' }: GlassPanelProps) {
  const handleMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--mx', `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty('--my', `${e.clientY - rect.top}px`);
  };

  return (
    <Glass
      variant="regular"
      onMouseMove={handleMouseMove}
      className={`glass-panel min-w-0 ${className}`}
    >
      <div className="relative z-10 min-w-0">{children}</div>
    </Glass>
  );
}
