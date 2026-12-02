import { motion } from 'motion/react';

export function AnimatedGlassBackground() {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-[#07090f]">
      {/* Subtle architectural grid */}
      <div
        className="absolute inset-0 opacity-40"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(255,255,255,0.03) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.03) 1px, transparent 1px)',
          backgroundSize: '52px 52px',
        }}
      />

      {/* Drifting ambient light orbs for real Liquid Glass refraction */}
      <motion.div
        animate={{
          x: [0, 70, -40, 0],
          y: [0, 45, -30, 0],
          scale: [1, 1.12, 0.96, 1],
        }}
        transition={{ duration: 22, repeat: Infinity, ease: 'easeInOut' }}
        className="absolute -top-36 -left-24 h-[34rem] w-[34rem] rounded-full bg-sky-500/20 blur-[120px]"
      />
      <motion.div
        animate={{
          x: [0, -80, 50, 0],
          y: [0, 60, -40, 0],
          scale: [1, 0.92, 1.1, 1],
        }}
        transition={{ duration: 26, repeat: Infinity, ease: 'easeInOut' }}
        className="absolute top-1/4 -right-28 h-[32rem] w-[32rem] rounded-full bg-indigo-500/18 blur-[130px]"
      />
      <motion.div
        animate={{
          x: [0, 55, -60, 0],
          y: [0, -50, 35, 0],
          scale: [1, 1.08, 0.94, 1],
        }}
        transition={{ duration: 28, repeat: Infinity, ease: 'easeInOut' }}
        className="absolute -bottom-32 left-1/3 h-[30rem] w-[30rem] rounded-full bg-emerald-500/14 blur-[125px]"
      />
    </div>
  );
}
