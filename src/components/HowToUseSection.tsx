import { motion, useReducedMotion } from 'motion/react';

export function HowToUseSection() {
  const prefersReducedMotion = useReducedMotion();

  const cards = [
    {
      num: '01. Quote-verified markup',
      title: 'Facts backed by exact client words',
      body: 'BriefReady checks every sentence and verifies each Clear or Unclear point word-for-word against the original message. Unverified quotes automatically drop to Missing.',
    },
    {
      num: '02. Printed brief with open blanks',
      title: 'Keep open gaps visibly unassumed',
      body: 'Missing slots stay outlined in dashed red and unconfirmed fields stay underlined until you type an answer or your client replies.',
    },
    {
      num: '03. Questions & v1 → v2 comparison',
      title: 'Close gaps before work begins',
      body: 'Copy prioritised questions for WhatsApp or email. Paste your client’s reply to generate Version 2 and see old wording struck through beside confirmed terms.',
    },
  ];

  return (
    <motion.section
      id="how-it-works"
      aria-labelledby="how-to-use-heading"
      initial={prefersReducedMotion ? false : { opacity: 0, y: 14 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 'some' }}
      transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
      className="pt-16 border-t border-[var(--ink)]"
    >
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-2 mb-8">
        <div>
          <h2
            id="how-to-use-heading"
            className="font-serif text-3xl sm:text-4xl text-[var(--ink)]"
          >
            How BriefReady works
          </h2>
          <p className="text-sm text-[var(--ink-muted)] mt-1">
            Built around one rule: never turn an assumption into a project fact.
          </p>
        </div>
        <span className="text-xs text-[var(--ink-muted)]">
          No accounts · Nothing stored · Websites, design, events, video &amp; translation
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {cards.map((card, idx) => (
          <motion.div
            key={card.num}
            initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 'some' }}
            transition={{
              duration: 0.3,
              delay: prefersReducedMotion ? 0 : idx * 0.06,
              ease: [0.16, 1, 0.3, 1],
            }}
            className="neo-card p-6"
          >
            <div className="text-xs font-semibold text-[var(--accent-text)] mb-2">
              {card.num}
            </div>
            <h3 className="font-serif text-2xl text-[var(--ink)]">{card.title}</h3>
            <p className="text-sm text-[var(--ink-muted)] leading-relaxed mt-2">
              {card.body}
            </p>
          </motion.div>
        ))}
      </div>
    </motion.section>
  );
}
