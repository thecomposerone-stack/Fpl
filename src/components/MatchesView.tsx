import React, { useState } from 'react';
import type { BootstrapPayload } from '../types/fpl';
import { EplOracleView } from './EplOracleView';
import { FixturesView } from './FixturesView';
import { IntelligenceCenterPanel } from './IntelligenceCenterPanel';
import { Segmented } from './Segmented';

export function MatchesView({ bootstrap }: { bootstrap: BootstrapPayload }) {
  const [tab, setTab] = useState<'fixtures' | 'forecast' | 'live'>('fixtures');
  return (
    <div className="space-y-3">
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          ['fixtures', 'الجدول'],
          ['forecast', 'توقعات المباريات'],
          ['live', 'النتائج المباشرة'],
        ]}
      />
      {tab === 'fixtures' ? (
        <FixturesView bootstrap={bootstrap} />
      ) : tab === 'forecast' ? (
        <EplOracleView />
      ) : (
        <IntelligenceCenterPanel section="live" />
      )}
    </div>
  );
}
