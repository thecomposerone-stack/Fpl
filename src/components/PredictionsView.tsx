import React, { useState } from 'react';
import { EplOracleView } from './EplOracleView';
import { HistoryView } from './ResearchAndOptimizerViews';

export function PredictionsView(props: React.ComponentProps<typeof HistoryView>) {
  const [tab, setTab] = useState<'squad' | 'matches'>('squad');
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-1.5">
        {(
          [
            ['squad', 'توقعات تشكيلتي'],
            ['matches', 'توقعات المباريات'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`btn-ghost min-h-[38px] text-xs font-bold ${tab === id ? 'active' : ''}`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'squad' ? <HistoryView {...props} /> : <EplOracleView />}
    </div>
  );
}
