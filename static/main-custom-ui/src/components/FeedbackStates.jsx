import React from 'react';
import { CheckCircleIcon, InfoIcon, RefreshIcon, RiskIcon } from './Icons';
import { StatusBadge } from './StatusBadge';

/**
 * Visible data-source banner indicating live Jira Cloud data vs error/loading states.
 * Never displays demonstration data alongside live Jira data.
 */
export function DataSourceBanner({ status, projectKey, releaseName, onRefresh }) {
  if (status === 'error') {
    return (
      <div className="tl-state-box tl-state-box--error" style={{ padding: '10px 14px', flexDirection: 'row', justifyContent: 'space-between', textAlign: 'left' }} role="alert">
        <div className="tl-demo-banner__left">
          <RiskIcon size={16} />
          <span className="tl-demo-banner__title">Unable to retrieve live Jira data.</span>
          <span>Fix or retry the failed request below.</span>
        </div>
        {onRefresh ? (
          <button type="button" className="tl-btn tl-btn--sm" onClick={onRefresh}>
            <RefreshIcon size={13} />
            Retry
          </button>
        ) : null}
      </div>
    );
  }

  if (status === 'live') {
    return (
      <div className="tl-live-banner" role="status">
        <div className="tl-demo-banner__left">
          <CheckCircleIcon size={16} />
          <span className="tl-demo-banner__title">LIVE JIRA DATA</span>
          <span>
            Scoped to {projectKey ? `project ${projectKey}` : 'your accessible Jira projects'}
            {releaseName ? ` · release "${releaseName}"` : ''} via Forge user context.
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <StatusBadge label="LIVE JIRA DATA" tone="LIVE JIRA DATA" />
          {onRefresh ? (
            <button type="button" className="tl-btn tl-btn--sm" onClick={onRefresh}>
              <RefreshIcon size={13} />
              Refresh
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="tl-demo-banner" role="status">
      <div className="tl-demo-banner__left">
        <InfoIcon size={16} />
        <span className="tl-demo-banner__title">Connecting to Jira Cloud...</span>
        <span>Retrieving accessible projects, versions, and issues via Forge resolvers.</span>
      </div>
      <StatusBadge label="Syncing" tone="Info" />
    </div>
  );
}

/**
 * Standard loading box (used only for genuine async Forge bridge calls, never fake delays).
 */
export function LoadingState({
  message = 'Loading Forge context...',
  detail = 'Communicating with the Atlassian Forge resolver.',
}) {
  return (
    <div className="tl-state-box" role="status" aria-live="polite">
      <div className="tl-spinner" style={{ marginBottom: 10 }} />
      <p className="tl-state-box__title">{message}</p>
      <p className="tl-state-box__message">{detail}</p>
    </div>
  );
}

/**
 * Standard empty state for projects, releases, issues, or zero detected risks.
 */
export function EmptyState({ title, message, actionLabel, onAction, tone = 'neutral' }) {
  const IconComp = tone === 'success' ? CheckCircleIcon : InfoIcon;
  return (
    <div className="tl-state-box">
      <div
        className="tl-state-box__icon"
        style={tone === 'success' ? { color: 'var(--thelivu-ready-text)' } : undefined}
      >
        <IconComp size={22} />
      </div>
      <h4 className="tl-state-box__title">{title}</h4>
      <p className="tl-state-box__message">{message}</p>
      {actionLabel && onAction ? (
        <button type="button" className="tl-btn tl-btn--sm" onClick={onAction}>
          {actionLabel}
        </button>
      ) : null}
    </div>
  );
}

const ERROR_CODE_LABELS = {
  PERMISSION_DENIED: 'Permission Denied',
  NOT_FOUND: 'Resource Not Found',
  RATE_LIMITED: 'Rate Limit Reached',
  API_UNAVAILABLE: 'API Unavailable',
  NETWORK_ERROR: 'Network Failure',
  INVALID_INPUT: 'Invalid Request',
  CONTEXT_MISMATCH: 'Context Changed',
  INSUFFICIENT_EVIDENCE: 'Insufficient Evidence',
  MODEL_UNAVAILABLE: 'LLM Unavailable',
  INVALID_MODEL_RESPONSE: 'Invalid AI Response',
  OUTPUT_LIMIT_REACHED: 'Output Limit Reached',
  TOKEN_LIMIT_REACHED: 'Token Limit Reached',
  TIMEOUT: 'Request Timed Out',
};

/**
 * Standard error state when a Forge resolver invocation fails or rejects.
 * Clearly differentiates permission denied, API unavailable, and network failures.
 */
export function ErrorState({
  code,
  title = 'Unable to reach Forge resolver',
  message,
  onRetry,
}) {
  const codeLabel = code ? ERROR_CODE_LABELS[code] || code : null;
  return (
    <div className="tl-state-box tl-state-box--error" role="alert">
      <div className="tl-state-box__icon">
        <RiskIcon size={22} />
      </div>
      {codeLabel ? (
        <div style={{ marginBottom: 6 }}>
          <StatusBadge label={codeLabel} tone="Blocked" />
        </div>
      ) : null}
      <h4 className="tl-state-box__title">{title}</h4>
      <p className="tl-state-box__message">{message}</p>
      {onRetry ? (
        <button type="button" className="tl-btn tl-btn--sm" onClick={onRetry}>
          <RefreshIcon size={14} />
          Retry
        </button>
      ) : null}
    </div>
  );
}
