import { motion, useReducedMotion } from 'motion/react';

export function RedPenGraphic({ active = false }: { active?: boolean }) {
  const prefersReducedMotion = useReducedMotion();

  return (
    <motion.div
      aria-hidden="true"
      initial={false}
      animate={
        prefersReducedMotion
          ? { rotate: 14, y: 0 }
          : active
            ? { rotate: 6, y: -6, scale: 1.03 }
            : { rotate: 14, y: 0, scale: 1 }
      }
      transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
      className="select-none pointer-events-none flex flex-col items-center"
    >
      <svg
        width="64"
        height="340"
        viewBox="0 0 64 340"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="drop-shadow-[4px_8px_12px_rgba(26,26,26,0.16)]"
      >
        {/* Pocket clip */}
        <path
          d="M42 46 L50 46 C53 46 54 48 54 51 L54 128 C54 131 51 133 48 131 L42 126"
          stroke="#1A1A1A"
          strokeWidth="2.5"
          fill="#E9D8A6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Top finial */}
        <rect
          x="22"
          y="16"
          width="20"
          height="14"
          rx="4"
          fill="#1A1A1A"
        />
        {/* Brass ring */}
        <rect
          x="20"
          y="29"
          width="24"
          height="7"
          rx="1.5"
          fill="#E9D8A6"
          stroke="#1A1A1A"
          strokeWidth="2"
        />
        {/* Red pen barrel */}
        <rect
          x="19"
          y="36"
          width="26"
          height="212"
          rx="3"
          fill="#D93A22"
          stroke="#1A1A1A"
          strokeWidth="2.5"
        />
        {/* Subtle highlight along barrel */}
        <line
          x1="25"
          y1="46"
          x2="25"
          y2="238"
          stroke="#F7826E"
          strokeWidth="2.5"
          strokeLinecap="round"
          opacity="0.7"
        />
        {/* Center band */}
        <rect
          x="18.5"
          y="148"
          width="27"
          height="10"
          rx="1"
          fill="#E9D8A6"
          stroke="#1A1A1A"
          strokeWidth="2"
        />
        {/* Grip collar */}
        <rect
          x="20"
          y="248"
          width="24"
          height="18"
          fill="#1A1A1A"
          rx="2"
        />
        {/* Tapered metal cone */}
        <path
          d="M21 266 L43 266 L36 306 L28 306 Z"
          fill="#FBF8F1"
          stroke="#1A1A1A"
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
        {/* Red felt-tip nib */}
        <path
          d="M29 306 L35 306 L33.5 322 C33 324 31 324 30.5 322 Z"
          fill="#D93A22"
          stroke="#1A1A1A"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        {/* Tiny ink drop dot */}
        <circle cx="32" cy="332" r="2.5" fill="#D93A22" />
      </svg>
    </motion.div>
  );
}
