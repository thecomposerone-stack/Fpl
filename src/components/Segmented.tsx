import React from 'react';

/** The one in-page tab control used by every screen. */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (v: T) => void;
  options: ReadonlyArray<readonly [T, string]>;
}) {
  return (
    <div role="tablist" className="flex gap-1 p-1 rounded-2xl bg-sub">
      {options.map(([id, label]) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={value === id}
          onClick={() => onChange(id)}
          className={`flex-1 min-h-[40px] px-1 rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer transition ${
            value === id ? 'bg-card text-accent shadow-sm' : 'text-muted'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
