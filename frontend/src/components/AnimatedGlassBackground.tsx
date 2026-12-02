import Aurora from './reactbits/Aurora';

export function AnimatedGlassBackground() {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-[#070a12]">
      <div className="absolute inset-0 opacity-60">
        <Aurora colorStops={['#0284c7', '#4f46e5', '#059669']} amplitude={0.75} blend={0.75} speed={0.14} />
      </div>
    </div>
  );
}
