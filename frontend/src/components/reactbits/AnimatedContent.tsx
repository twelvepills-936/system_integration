import { ReactNode } from 'react';
import { motion } from 'motion/react';

interface AnimatedContentProps {
  children: ReactNode;
  delay?: number;
  distance?: number;
  className?: string;
}

export default function AnimatedContent({
  children,
  delay = 0,
  distance = 14,
  className = '',
}: AnimatedContentProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: distance }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, delay, ease: [0.22, 1, 0.36, 1] }}
      className={className}
    >
      {children}
    </motion.div>
  );
}
