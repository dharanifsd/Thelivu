import React from 'react';
import { StatusBadge } from './StatusBadge';
import { EmptyState, ErrorState, LoadingState } from './FeedbackStates';
import { handleJiraLinkClick, resolveJiraBrowseUrl } from '../utils/jiraNavigation';

/**
 * Live Jira Projects directory view backed by `GET /rest/api/3/project/search`.
 */
export function ProjectsView({
  projects,
  loading,
  error,
  onRetry,
  selectedProjectKey,
  onSelectProject,
  onNavigateOverview,
  siteUrl,
}) {
  return (
    <section className="tl-card" aria-labelledby="tl-projects-heading">
      <div className="tl-card__header">
        <div className="tl-card__title-group">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <h3 id="tl-projects-heading" className="tl-card__title">
              Accessible Jira Projects
            </h3>
            {!loading && !error ? (
              <StatusBadge label="LIVE JIRA DATA" tone="LIVE JIRA DATA" />
            ) : null}
          </div>
          <p className="tl-card__subtitle">
            Discovered via <code>/rest/api/3/project/search</code> using your Jira user permissions.
          </p>
        </div>
      </div>

      <div className="tl-card__body">
        {loading ? (
          <LoadingState
            message="Loading accessible Jira projects..."
            detail="Querying Jira Cloud project search."
          />
        ) : error ? (
          <ErrorState
            code={error.code}
            title="Unable to retrieve Jira projects"
            message={error.message}
            onRetry={onRetry}
          />
        ) : projects.length === 0 ? (
          <EmptyState
            title="No accessible projects"
            message="Your Jira account does not currently have Browse access to any projects on this site."
          />
        ) : (
          <div className="tl-projects-grid">
            {projects.map((project) => {
              const isActive = project.key === selectedProjectKey;
              const browseUrl = resolveJiraBrowseUrl(project.url, project.key, siteUrl);

              return (
                <article
                  key={project.id}
                  className="tl-release-card"
                  style={
                    isActive
                      ? { borderColor: 'var(--thelivu-accent)', boxShadow: '0 0 0 1px var(--thelivu-accent)' }
                      : undefined
                  }
                >
                  <div className="tl-release-card__head">
                    <div>
                      <h4 className="tl-release-card__name">
                        <span className="tl-issue-key" style={{ marginRight: 8 }}>
                          {project.key}
                        </span>
                        {project.name}
                      </h4>
                      <p className="tl-release-card__project">
                        Type: {project.projectType}
                      </p>
                    </div>
                    {isActive ? <StatusBadge label="Selected" tone="Accent" /> : null}
                  </div>

                  <p style={{ margin: 0, fontSize: 12, color: 'var(--thelivu-text-secondary)' }}>
                    {project.description || 'No project description configured in Jira.'}
                  </p>

                  <div className="tl-release-card__foot">
                    {browseUrl ? (
                      <a
                        href={browseUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="tl-btn tl-btn--sm"
                        style={{ textDecoration: 'none' }}
                        onClick={(event) => handleJiraLinkClick(event, browseUrl)}
                      >
                        Open in Jira
                      </a>
                    ) : (
                      <span />
                    )}

                    <button
                      type="button"
                      className="tl-btn tl-btn--primary tl-btn--sm"
                      onClick={() => {
                        onSelectProject(project.key);
                        onNavigateOverview();
                      }}
                    >
                      Analyse Project
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * Settings & Forge Runtime diagnostics view.
 * Surfaces the real response from `getText` and active Jira integration parameters.
 */
export function SettingsView({ bridgeStatus, onRetryBridge }) {
  return (
    <section className="tl-card" aria-labelledby="tl-settings-heading">
      <div className="tl-card__header">
        <div className="tl-card__title-group">
          <h3 id="tl-settings-heading" className="tl-card__title">
            Forge Environment &amp; Integration Status
          </h3>
          <p className="tl-card__subtitle">
            Active Custom UI modules, Jira Cloud REST API scopes, and resolver connectivity.
          </p>
        </div>
      </div>

      <div className="tl-card__body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {bridgeStatus.state === 'loading' ? (
          <LoadingState message="Checking Forge resolver bridge..." />
        ) : bridgeStatus.state === 'error' ? (
          <ErrorState
            title="Forge resolver check failed"
            message={bridgeStatus.error}
            onRetry={onRetryBridge}
          />
        ) : null}

        <div className="tl-kv-list">
          <div className="tl-kv-row">
            <span>
              Admin Page Resolver (<code>getText</code>)
            </span>
            <StatusBadge
              label={
                bridgeStatus.state === 'connected'
                  ? `Responded: "${bridgeStatus.message}"`
                  : bridgeStatus.state === 'loading'
                  ? 'Checking'
                  : 'Unavailable'
              }
              tone={bridgeStatus.state === 'connected' ? 'Ready' : 'At Risk'}
            />
          </div>
          <div className="tl-kv-row">
            <span>Configured Scopes</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              <span className="tl-issue-key">read:jira-work</span>
              <span className="tl-issue-key">read:graph:user:atlassian</span>
              <span className="tl-issue-key">read:graph:team:atlassian</span>
              <span className="tl-issue-key">read:graph:issue:jira</span>
            </div>
          </div>
          <div className="tl-kv-row">
            <span>Jira Integration Mode</span>
            <StatusBadge label="LIVE JIRA DATA" tone="LIVE JIRA DATA" />
          </div>
          <div className="tl-kv-row">
            <span>Risk Analysis Engine</span>
            <StatusBadge label="Deterministic (5 Rules)" tone="Info" />
          </div>
          <div className="tl-kv-row">
            <span>Teamwork Graph Integration</span>
            <StatusBadge label="Live Curated Queries" tone="Accent" />
          </div>
          <div className="tl-kv-row">
            <span>AI Release Analyst</span>
            <StatusBadge label="Forge LLMs (@forge/llm)" tone="Accent" />
          </div>
        </div>
      </div>
    </section>
  );
}
