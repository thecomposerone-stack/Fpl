import React, { useEffect, useState } from 'react';
import { EplOracleView } from './EplOracleView';
import { IntelligenceCenterPanel, type EngineSection } from './IntelligenceCenterPanel';
import { HistoryView } from './ResearchAndOptimizerViews';

type PredictionsTab = 'squad' | 'matches' | 'intel';

export interface PredictionsViewProps extends React.ComponentProps<typeof HistoryView> {
  initialTab?: PredictionsTab;
  initialEngine?: EngineSection;
  onGoToTeam?: () => void;
  onGoToScout?: () => void;
}

export function PredictionsView({
  initialTab = 'squad',
  initialEngine = 'optimizer',
  onGoToTeam,
  onGoToScout,
  ...historyProps
}: PredictionsViewProps) {
  const [tab, setTab] = useState<PredictionsTab>(initialTab);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-1.5">
        {(
          [
            ['squad', 'توقعات تشكيلتي'],
            ['matches', 'توقعات المباريات'],
            ['intel', 'المحركات الـ 6'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`btn-ghost min-h-[38px] px-1 text-[11px] font-bold whitespace-nowrap ${tab === id ? 'active' : ''}`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'squad' ? (
        <HistoryView {...historyProps} />
      ) : tab === 'matches' ? (
        <EplOracleView />
      ) : (
        <IntelligenceCenterPanel
          initialSection={initialEngine}
          onGoToTeam={onGoToTeam}
          onGoToScout={onGoToScout}
        />
      )}
    </div>
  );
}
