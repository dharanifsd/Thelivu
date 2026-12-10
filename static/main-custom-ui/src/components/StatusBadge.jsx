import React from 'react';

const STATUS_CLASS_MAP = {
  Ready: 'tl-badge--ready',
  Released: 'tl-badge--ready',
  Complete: 'tl-badge--ready',
  Low: 'tl-badge--ready',
  LOW: 'tl-badge--ready',
  Lowest: 'tl-badge--neutral',
  ON_TRACK: 'tl-badge--ready',
  READY: 'tl-badge--ready',
  MONITOR: 'tl-badge--info',
  ATTENTION_REQUIRED: 'tl-badge--at-risk',
  BLOCKED: 'tl-badge--blocked',
  INSUFFICIENT_DATA: 'tl-badge--neutral',
  INSUFFICIENT_EVIDENCE: 'tl-badge--neutral',
  'LIVE JIRA DATA': 'tl-badge--ready',
  'LIVE TEAMWORK GRAPH': 'tl-badge--ready',
  'PARTIAL GRAPH DATA': 'tl-badge--at-risk',
  'TEAMWORK GRAPH UNAVAILABLE': 'tl-badge--blocked',
  'TEAMWORK GRAPH NOT CONFIGURED': 'tl-badge--neutral',
  JIRA_REST: 'tl-badge--info',
  TEAMWORK_GRAPH: 'tl-badge--accent',
  'Hypothetical Scenario': 'tl-badge--at-risk',
  'At Risk': 'tl-badge--at-risk',
  High: 'tl-badge--at-risk',
  HIGH: 'tl-badge--at-risk',
  Medium: 'tl-badge--info',
  MEDIUM: 'tl-badge--info',
  Info: 'tl-badge--info',
  Mitigating: 'tl-badge--info',
  Monitoring: 'tl-badge--neutral',
  Archived: 'tl-badge--neutral',
  'In Progress': 'tl-badge--info',
  Pending: 'tl-badge--at-risk',
  Blocked: 'tl-badge--blocked',
  Critical: 'tl-badge--blocked',
  CRITICAL: 'tl-badge--blocked',
  Highest: 'tl-badge--blocked',
  Blocker: 'tl-badge--blocked',
  Open: 'tl-badge--at-risk',
  Demo: 'tl-badge--demo',
  Neutral: 'tl-badge--neutral',
  Accent: 'tl-badge--accent',
};

/**
 * Semantic status pill shared across Release Readiness, Risk Overview, Issue Table, and Issue Panel.
 */
export function StatusBadge({ label, tone }) {
  const modifier = STATUS_CLASS_MAP[tone || label] || 'tl-badge--neutral';
  return <span className={`tl-badge ${modifier}`}>{label}</span>;
}
