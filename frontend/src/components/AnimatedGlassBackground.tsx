import Aurora from './reactbits/Aurora';

export function AnimatedGlassBackground() {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-[#07090f]">
      <div
        className="absolute inset-0 opacity-35"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(255,255,255,0.03) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.03) 1px, transparent 1px)',
          backgroundSize: '52px 52px',
        }}
      />
      <div className="absolute inset-0">
        <Aurora colorStops={['#0ea5e9', '#6366f1', '#10b981']} amplitude={1.1} blend={0.6} speed={0.45} />
      </div>
    </div>
  );
}
