import Aurora from './reactbits/Aurora';

export function AnimatedGlassBackground() {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-[#06080d]">
      <div
        className="absolute inset-0 opacity-15"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(255,255,255,0.03) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.03) 1px, transparent 1px)',
          backgroundSize: '64px 64px',
        }}
      />
      <div className="absolute inset-0 opacity-35">
        <Aurora colorStops={['#0c4a6e', '#1e1b4b', '#064e3b']} amplitude={0.65} blend={0.75} speed={0.14} />
      </div>
    </div>
  );
}
