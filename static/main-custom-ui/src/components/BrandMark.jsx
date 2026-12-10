import React from 'react';
import { ThelivuEmblem } from './Icons';

/**
 * Reusable THELIVU (தெளிவு) brand wordmark.
 * Supports dark sidebar ("dark") and light surface ("light") variants, plus compact sizing for Issue Panel.
 */
export function BrandMark({ variant = 'dark', compact = false }) {
  const rootClass = variant === 'light' ? 'tl-brand tl-brand--light' : 'tl-brand';
  const emblemClass = compact ? 'tl-brand__emblem tl-brand__emblem--sm' : 'tl-brand__emblem';

  return (
    <div className={rootClass}>
      <div className={emblemClass}>
        <ThelivuEmblem size={compact ? 15 : 18} />
      </div>
      <div>
        <div className="tl-brand__title-row">
          <span className="tl-brand__name">THELIVU</span>
          <span className="tl-brand__tamil" lang="ta">
            தெளிவு
          </span>
        </div>
        <div className="tl-brand__category">Release Intelligence</div>
      </div>
    </div>
  );
}
