interface ProofStripProps {
  verifiedCount: number;
  attemptedCount: number;
  gapsAskedCount: number;
}

export function ProofStrip({
  verifiedCount,
  attemptedCount,
  gapsAskedCount,
}: ProofStripProps) {
  const stats = [
    {
      value: `${verifiedCount} of ${attemptedCount}`,
      label: 'quotes verified',
    },
    {
      value: '0',
      label: 'invented facts',
    },
    {
      value: '<10s',
      label: 'per brief',
    },
    {
      value: String(gapsAskedCount),
      label: gapsAskedCount === 1 ? 'gap asked about' : 'gaps asked about',
    },
  ];

  return (
    <section
      aria-label="BriefReady accuracy proof"
      className="bg-[var(--bg-card)] border-y border-[var(--ink)]"
    >
      <div className="max-w-[1100px] mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-[var(--ink)] border-x border-[var(--ink)]">
          {stats.map((stat) => (
            <div key={stat.label} className="px-5 py-7 sm:px-7 sm:py-9">
              <div className="font-serif text-[52px] sm:text-[72px] text-[var(--ink)] tabular-nums leading-[0.95] tracking-[-0.03em]">
                {stat.value}
              </div>
              <div className="mt-2.5 text-xs sm:text-sm font-medium text-[var(--ink-muted)]">
                {stat.label}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
