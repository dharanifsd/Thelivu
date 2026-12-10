import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke, view } from '@forge/bridge';
import { Sidebar, NAV_ITEMS } from '../components/Sidebar';
import { TopNav } from '../components/TopNav';
import {
  DataSourceBanner,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../components/FeedbackStates';
import { MetricCards } from '../components/MetricCards';
import { OverviewScopeBar } from '../components/OverviewScopeBar';
import { ReleaseReadinessPanel } from '../components/ReleaseReadinessPanel';
import { RiskOverviewTable } from '../components/RiskOverviewTable';
import { IssueTable } from '../components/IssueTable';
import { OrganizationalContext } from '../components/OrganizationalContext';
import { OrganizationalDeliverySignals } from '../components/OrganizationalDeliverySignals';
import { ContextInsightsPanel } from '../components/ContextInsightsPanel';
import { AIReleaseAnalyst } from '../components/AIReleaseAnalyst';
import { IssueDetailsDrawer } from '../components/IssueDetailsDrawer';
import { ProjectsView, SettingsView } from '../components/SecondaryViews';
import { buildLiveReleaseCards, computeLiveMetrics } from '../utils/liveMetrics';
import { resolveSelectedDrawerIssue } from '../utils/issueDrawerModel';
import { handleJiraLinkClick, resolveJiraBrowseUrl } from '../utils/jiraNavigation';

function normalizeBridgeError(err, fallbackMessage) {
  return {
    code: 'NETWORK_ERROR',
    message: err && err.message ? err.message : fallbackMessage,
  };
}

/**
 * Main THELIVU (தெளிவு) Admin Page Application (Phase 3D — Context-Aware Release Intelligence).
 *
 * Forge Architecture:
 * - Invokes backend Forge resolvers (`getText`, `getProjects`, `getProjectReleases`,
 *   `getProjectIssues`, `getReleaseContextGraph`) via `@forge/bridge`.
 * - Every Jira Cloud REST API and Teamwork Graph API call runs in the Forge backend
 *   under `api.asUser()`.
 * - Distinguishes Jira delivery risks (`LIVE JIRA DATA`) from Teamwork Graph context insights.
 */
function App() {
  const [activeView, setActiveView] = useState('overview');
  const [siteUrl, setSiteUrl] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Preserved Phase 1 `getText` connectivity status
  const [bridgeStatus, setBridgeStatus] = useState({
    state: 'loading',
    message: '',
    error: '',
  });

  // Live Jira Projects state
  const [projects, setProjects] = useState([]);
  const [projectsLoading, setProjectsLoading] = useState(true);
  const [projectsError, setProjectsError] = useState(null);
  const [selectedProjectKey, setSelectedProjectKey] = useState('');

  // Live Jira Releases state
  const [releases, setReleases] = useState([]);
  const [releasesLoading, setReleasesLoading] = useState(false);
  const [releasesError, setReleasesError] = useState(null);
  const [selectedReleaseId, setSelectedReleaseId] = useState('all');

  // Live Jira Issues & Deterministic Risks state
  const [issues, setIssues] = useState([]);
  const [baseRisks, setBaseRisks] = useState([]);
  const [releaseRisksByVersionId, setReleaseRisksByVersionId] = useState({});
  const [issuesPagination, setIssuesPagination] = useState({ nextPageToken: null, isLast: true });
  const [issuesLoading, setIssuesLoading] = useState(false);
  const [loadingMoreIssues, setLoadingMoreIssues] = useState(false);
  const [issuesError, setIssuesError] = useState(null);
  const [paginationError, setPaginationError] = useState(null);

  // Live Teamwork Graph & Phase 3D Context Insights state
  const [contextGraph, setContextGraph] = useState(null);
  const [contextGraphLoading, setContextGraphLoading] = useState(false);
  const [contextGraphError, setContextGraphError] = useState(null);
  const [selectedInsight, setSelectedInsight] = useState(null);
  const [selectedIssueKey, setSelectedIssueKey] = useState(null);

  // Sequence guards prevent stale async responses from overwriting newer selections
  const projectRequestSeqRef = useRef(0);
  const graphRequestSeqRef = useRef(0);

  const checkForgeBridge = useCallback(() => {
    setBridgeStatus({ state: 'loading', message: '', error: '' });
    invoke('getText', { example: 'my-invoke-variable' })
      .then((responseText) => {
        setBridgeStatus({
          state: 'connected',
          message: String(responseText || ''),
          error: '',
        });
      })
      .catch((err) => {
        setBridgeStatus({
          state: 'error',
          message: '',
          error:
            err && err.message
              ? err.message
              : 'Forge bridge is unavailable outside a Jira host context.',
        });
      });
  }, []);

  const loadProjects = useCallback(async () => {
    setProjectsLoading(true);
    setProjectsError(null);

    try {
      const response = await invoke('getProjects');
      if (!response || response.ok === false) {
        setProjects([]);
        setSelectedProjectKey('');
        setProjectsError(
          response?.error || {
            code: 'API_UNAVAILABLE',
            message: 'Unable to retrieve Jira projects.',
          }
        );
        setProjectsLoading(false);
        return;
      }

      const loadedProjects = Array.isArray(response.projects) ? response.projects : [];
      setProjects(loadedProjects);
      setSelectedProjectKey((current) => {
        if (current && loadedProjects.some((proj) => proj.key === current)) {
          return current;
        }
        return loadedProjects[0]?.key || '';
      });
      setProjectsLoading(false);
    } catch (err) {
      setProjects([]);
      setSelectedProjectKey('');
      setProjectsError(
        normalizeBridgeError(err, 'Failed to invoke getProjects Forge resolver.')
      );
      setProjectsLoading(false);
    }
  }, []);

  const loadReleasesForProject = useCallback(async (projectKey, requestSeq) => {
    if (!projectKey) {
      return;
    }
    setReleasesLoading(true);
    setReleasesError(null);

    try {
      const response = await invoke('getProjectReleases', { projectKey });
      if (requestSeq !== projectRequestSeqRef.current) {
        return;
      }
      if (!response || response.ok === false) {
        setReleases([]);
        setReleasesError(
          response?.error || {
            code: 'API_UNAVAILABLE',
            message: 'Unable to retrieve project releases.',
          }
        );
        setReleasesLoading(false);
        return;
      }

      setReleases(Array.isArray(response.releases) ? response.releases : []);
      setReleasesLoading(false);
    } catch (err) {
      if (requestSeq !== projectRequestSeqRef.current) {
        return;
      }
      setReleases([]);
      setReleasesError(
        normalizeBridgeError(err, 'Failed to invoke getProjectReleases Forge resolver.')
      );
      setReleasesLoading(false);
    }
  }, []);

  const loadIssuesForProject = useCallback(async (projectKey, requestSeq) => {
    if (!projectKey) {
      return;
    }
    setIssuesLoading(true);
    setIssuesError(null);
    setPaginationError(null);

    try {
      const response = await invoke('getProjectIssues', {
        projectKey,
        maxResults: 50,
      });
      if (requestSeq !== projectRequestSeqRef.current) {
        return;
      }
      if (!response || response.ok === false) {
        setIssues([]);
        setBaseRisks([]);
        setReleaseRisksByVersionId({});
        setIssuesPagination({ nextPageToken: null, isLast: true });
        setIssuesError(
          response?.error || {
            code: 'API_UNAVAILABLE',
            message: 'Unable to retrieve Jira issues.',
          }
        );
        setIssuesLoading(false);
        return;
      }

      setIssues(Array.isArray(response.issues) ? response.issues : []);
      setBaseRisks(Array.isArray(response.risks) ? response.risks : []);
      setReleaseRisksByVersionId(response.releaseRisksByVersionId || {});
      setIssuesPagination(
        response.pagination || { nextPageToken: null, isLast: true }
      );
      setIssuesLoading(false);
    } catch (err) {
      if (requestSeq !== projectRequestSeqRef.current) {
        return;
      }
      setIssues([]);
      setBaseRisks([]);
      setReleaseRisksByVersionId({});
      setIssuesPagination({ nextPageToken: null, isLast: true });
      setIssuesError(
        normalizeBridgeError(err, 'Failed to invoke getProjectIssues Forge resolver.')
      );
      setIssuesLoading(false);
    }
  }, []);

  const loadContextGraph = useCallback(async (projectKey, releaseId, { bypassCache = false } = {}) => {
    if (!projectKey) {
      setContextGraph(null);
      setContextGraphError(null);
      return;
    }

    const seq = graphRequestSeqRef.current + 1;
    graphRequestSeqRef.current = seq;
    setContextGraphLoading(true);
    setContextGraphError(null);
    setSelectedInsight(null);

    try {
      const response = await invoke('getReleaseContextGraph', {
        projectKey,
        releaseId,
        bypassCache,
      });
      if (seq !== graphRequestSeqRef.current) {
        return;
      }

      if (!response || response.ok === false) {
        setContextGraph(null);
        setContextGraphError(
          response?.error || {
            code: 'API_UNAVAILABLE',
            message: 'Unable to retrieve Teamwork Graph context.',
          }
        );
        setContextGraphLoading(false);
        return;
      }

      setContextGraph(response);
      setContextGraphLoading(false);
    } catch (err) {
      if (seq !== graphRequestSeqRef.current) {
        return;
      }
      setContextGraph(null);
      setContextGraphError(
        normalizeBridgeError(err, 'Failed to invoke getReleaseContextGraph Forge resolver.')
      );
      setContextGraphLoading(false);
    }
  }, []);

  const loadMoreIssues = useCallback(async () => {
    if (!selectedProjectKey || !issuesPagination.nextPageToken || loadingMoreIssues) {
      return;
    }
    const activeSeq = projectRequestSeqRef.current;
    setLoadingMoreIssues(true);
    setPaginationError(null);

    try {
      const response = await invoke('getProjectIssues', {
        projectKey: selectedProjectKey,
        maxResults: 50,
        nextPageToken: issuesPagination.nextPageToken,
        releases,
      });

      if (activeSeq !== projectRequestSeqRef.current) {
        return;
      }

      if (!response || response.ok === false) {
        setPaginationError(
          response?.error || {
            code: 'API_UNAVAILABLE',
            message: 'Unable to load the next page of Jira issues.',
          }
        );
        setLoadingMoreIssues(false);
        return;
      }

      const nextIssues = Array.isArray(response.issues) ? response.issues : [];
      const nextRisks = Array.isArray(response.risks) ? response.risks : [];
      const nextReleaseMap = response.releaseRisksByVersionId || {};

      setIssues((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...nextIssues.filter((item) => !seen.has(item.id))];
      });

      setBaseRisks((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...nextRisks.filter((item) => !seen.has(item.id))];
      });

      setReleaseRisksByVersionId((prev) => {
        const merged = { ...prev };
        for (const [verId, verRisks] of Object.entries(nextReleaseMap)) {
          const existing = Array.isArray(merged[verId]) ? merged[verId] : [];
          const seen = new Set(existing.map((r) => r.id));
          merged[verId] = [...existing, ...verRisks.filter((r) => !seen.has(r.id))];
        }
        return merged;
      });

      setIssuesPagination(
        response.pagination || { nextPageToken: null, isLast: true }
      );
      setLoadingMoreIssues(false);
    } catch (err) {
      setPaginationError(
        normalizeBridgeError(err, 'Failed to load additional Jira issues.')
      );
      setLoadingMoreIssues(false);
    }
  }, [selectedProjectKey, issuesPagination.nextPageToken, loadingMoreIssues, releases]);

  // Initial mount: read Forge context, verify bridge, discover accessible Jira projects
  useEffect(() => {
    if (view && typeof view.getContext === 'function') {
      view
        .getContext()
        .then((ctx) => {
          if (ctx?.siteUrl) {
            setSiteUrl(ctx.siteUrl);
          }
        })
        .catch(() => {
          // Ignore outside Forge iframe
        });
    }

    checkForgeBridge();
    loadProjects();
  }, [checkForgeBridge, loadProjects]);

  // Fetch releases & issues whenever the selected Jira project changes
  useEffect(() => {
    if (!selectedProjectKey) {
      setReleases([]);
      setIssues([]);
      setBaseRisks([]);
      setReleaseRisksByVersionId({});
      setContextGraph(null);
      setSelectedInsight(null);
      return;
    }

    const seq = projectRequestSeqRef.current + 1;
    projectRequestSeqRef.current = seq;
    setSelectedReleaseId('all');
    setSelectedInsight(null);
    setSelectedIssueKey(null);

    loadReleasesForProject(selectedProjectKey, seq);
    loadIssuesForProject(selectedProjectKey, seq);
  }, [selectedProjectKey, loadReleasesForProject, loadIssuesForProject]);

  useEffect(() => {
    setSelectedIssueKey(null);
  }, [selectedReleaseId]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  // Issues scoped to the selected release (if any)
  const releaseScopedIssues = useMemo(() => {
    if (selectedReleaseId === 'all') {
      return issues;
    }
    return issues.filter((issue) =>
      Array.isArray(issue.fixVersions)
        ? issue.fixVersions.some((fv) => String(fv.id) === String(selectedReleaseId))
        : false
    );
  }, [issues, selectedReleaseId]);

  // Build a deterministic signature of assigned issues in scope so loading additional unassigned
  // pages or re-rendering does not trigger redundant Teamwork Graph resolver invocations.
  const assignedScopeSignature = useMemo(() => {
    if (!selectedProjectKey || issuesLoading || issuesError) {
      return null;
    }
    const assignedPairs = releaseScopedIssues
      .filter((issue) => Boolean(issue.assignee && issue.assignee.displayName))
      .map((issue) => `${issue.key}:${issue.assignee.displayName}`)
      .sort();
    return `${selectedProjectKey}::${selectedReleaseId}::${releaseScopedIssues.length === 0 ? 'empty' : 'nonempty'}::${assignedPairs.join('|')}`;
  }, [selectedProjectKey, selectedReleaseId, issuesLoading, issuesError, releaseScopedIssues]);

  // Refresh Teamwork Graph when the assigned scope signature changes,
  // avoiding unnecessary resolver calls when zero assigned issues exist in scope.
  useEffect(() => {
    if (!assignedScopeSignature || !selectedProjectKey || issuesLoading || issuesError) {
      return;
    }

    const hasAssignedIssues = releaseScopedIssues.some(
      (issue) => Boolean(issue.assignee && issue.assignee.displayName)
    );

    if (!hasAssignedIssues) {
      graphRequestSeqRef.current += 1;
      setContextGraphLoading(false);
      setContextGraphError(null);
      setSelectedInsight(null);
      setContextGraph({
        availability: {
          status: 'NOT_CONFIGURED',
          reason:
            releaseScopedIssues.length === 0
              ? 'Selected release/project has no Jira issues to enrich.'
              : 'Selected release/project has no assigned Jira issues; skipped Teamwork Graph queries.',
        },
        nodes: [],
        edges: [],
        issueEnrichments: [],
        assigneeProfiles: [],
        workloadSummary: {
          totalAssignees: 0,
          totalAssignedWorkItems: 0,
          totalActiveWorkItems: 0,
          totalOtherProjectWorkItems: 0,
          anyPaginationLimited: false,
        },
        contextInsights: [],
        insightSummary: {
          crossProjectWorkloadCount: 0,
          teamOwnershipVisibilityCount: 0,
          teamConcentrationCount: 0,
          totalInsights: 0,
        },
      });
      return;
    }

    loadContextGraph(selectedProjectKey, selectedReleaseId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignedScopeSignature, loadContextGraph]);

  const handleRefreshAll = useCallback(() => {
    if (!selectedProjectKey) {
      loadProjects();
      return;
    }
    const seq = projectRequestSeqRef.current + 1;
    projectRequestSeqRef.current = seq;
    loadReleasesForProject(selectedProjectKey, seq);
    loadIssuesForProject(selectedProjectKey, seq);
    loadContextGraph(selectedProjectKey, selectedReleaseId, { bypassCache: true });
  }, [
    selectedProjectKey,
    selectedReleaseId,
    loadProjects,
    loadReleasesForProject,
    loadIssuesForProject,
    loadContextGraph,
  ]);

  // Visible issues after applying topbar search filter
  const visibleIssues = useMemo(() => {
    if (!normalizedQuery) {
      return releaseScopedIssues;
    }
    return releaseScopedIssues.filter((issue) => {
      const assigneeName = issue.assignee?.displayName || 'unassigned';
      return (
        issue.key.toLowerCase().includes(normalizedQuery) ||
        issue.summary.toLowerCase().includes(normalizedQuery) ||
        issue.status.toLowerCase().includes(normalizedQuery) ||
        (issue.priority || '').toLowerCase().includes(normalizedQuery) ||
        assigneeName.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [releaseScopedIssues, normalizedQuery]);

  // Active risks combining issue-level rules (1, 2, 3, 5) + selected release scope rule (4)
  const activeRisks = useMemo(() => {
    if (selectedReleaseId === 'all') {
      return baseRisks;
    }
    const scopedKeys = new Set(releaseScopedIssues.map((issue) => issue.key));
    const filteredBase = baseRisks.filter((risk) => scopedKeys.has(risk.issueKey));
    const scopeRisks = Array.isArray(releaseRisksByVersionId[String(selectedReleaseId)])
      ? releaseRisksByVersionId[String(selectedReleaseId)]
      : [];

    const deduped = new Map();
    for (const r of [...filteredBase, ...scopeRisks]) {
      if (!deduped.has(r.id)) {
        deduped.set(r.id, r);
      }
    }
    return Array.from(deduped.values());
  }, [baseRisks, releaseScopedIssues, releaseRisksByVersionId, selectedReleaseId]);

  const visibleRisks = useMemo(() => {
    if (!normalizedQuery) {
      return activeRisks;
    }
    return activeRisks.filter(
      (risk) =>
        risk.title.toLowerCase().includes(normalizedQuery) ||
        risk.description.toLowerCase().includes(normalizedQuery) ||
        risk.issueKey.toLowerCase().includes(normalizedQuery) ||
        risk.issueSummary.toLowerCase().includes(normalizedQuery) ||
        risk.type.toLowerCase().includes(normalizedQuery) ||
        risk.severity.toLowerCase().includes(normalizedQuery)
    );
  }, [activeRisks, normalizedQuery]);

  const releaseCards = useMemo(
    () =>
      buildLiveReleaseCards({
        releases,
        issues,
        baseRisks,
        releaseRisksByVersionId,
      }),
    [releases, issues, baseRisks, releaseRisksByVersionId]
  );

  const visibleReleaseCards = useMemo(() => {
    if (!normalizedQuery) {
      return releaseCards;
    }
    return releaseCards.filter(
      (rel) =>
        rel.name.toLowerCase().includes(normalizedQuery) ||
        (rel.description || '').toLowerCase().includes(normalizedQuery) ||
        rel.status.toLowerCase().includes(normalizedQuery)
    );
  }, [releaseCards, normalizedQuery]);

  const metrics = useMemo(
    () =>
      computeLiveMetrics({
        projectsCount: projects.length,
        projectsFailed: Boolean(projectsError),
        issuesFailed: Boolean(issuesError),
        releasesFailed: Boolean(releasesError),
        selectedProjectKey,
        releaseCards,
        activeRisks,
      }),
    [
      projects.length,
      projectsError,
      issuesError,
      releasesError,
      selectedProjectKey,
      releaseCards,
      activeRisks,
    ]
  );

  const selectedProjectObj = useMemo(
    () => projects.find((proj) => proj.key === selectedProjectKey) || null,
    [projects, selectedProjectKey]
  );

  const selectedReleaseObj = useMemo(
    () => releases.find((rel) => String(rel.id) === String(selectedReleaseId)) || null,
    [releases, selectedReleaseId]
  );

  const selectedDrawerIssue = useMemo(
    () => resolveSelectedDrawerIssue(issues, selectedIssueKey),
    [issues, selectedIssueKey]
  );

  // Open the in-app Issue Details Drawer if the key belongs to loaded project issues;
  // otherwise open cross-project keys in Jira via verified browse URL.
  const handleInspectIssueKey = useCallback(
    (issueKey) => {
      if (!issueKey) return;
      const localMatch = resolveSelectedDrawerIssue(issues, issueKey);
      if (localMatch) {
        setSelectedIssueKey(localMatch.key);
        return;
      }
      const fallbackUrl = resolveJiraBrowseUrl(null, issueKey, siteUrl);
      if (fallbackUrl) {
        handleJiraLinkClick({ preventDefault() {} }, fallbackUrl);
      }
    },
    [issues, siteUrl]
  );

  const contextInsightsCount = Array.isArray(contextGraph?.contextInsights)
    ? contextGraph.contextInsights.length
    : 0;

  const navCounts = useMemo(
    () => ({
      projects: projects.length,
      'release-readiness': releaseCards.length,
      'risk-analysis': activeRisks.length + contextInsightsCount,
      'context-graph': Array.isArray(contextGraph?.assigneeProfiles)
        ? contextGraph.assigneeProfiles.length
        : 0,
    }),
    [projects.length, releaseCards.length, activeRisks.length, contextInsightsCount, contextGraph]
  );

  const activeNavItem = NAV_ITEMS.find((item) => item.id === activeView) || NAV_ITEMS[0];

  const bannerStatus =
    projectsLoading || releasesLoading || issuesLoading
      ? 'loading'
      : projectsError || releasesError || issuesError
      ? 'error'
      : 'live';

  const resetFilters = () => {
    setSelectedReleaseId('all');
    setSearchQuery('');
  };

  return (
    <div className="tl-shell">
      <Sidebar
        activeView={activeView}
        onSelectView={setActiveView}
        counts={navCounts}
        bridgeStatus={bridgeStatus}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="tl-main">
        <TopNav
          pageTitle={activeNavItem.label}
          projects={projects}
          projectsLoading={projectsLoading}
          selectedProjectKey={selectedProjectKey}
          onSelectProject={setSelectedProjectKey}
          releases={releases}
          releasesLoading={releasesLoading}
          selectedReleaseId={selectedReleaseId}
          onSelectRelease={setSelectedReleaseId}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        <main className="tl-content">
          <DataSourceBanner
            status={bannerStatus}
            projectKey={selectedProjectKey}
            releaseName={selectedReleaseObj?.name}
            onRefresh={handleRefreshAll}
          />

          {projectsLoading && activeView !== 'settings' ? (
            <LoadingState
              message="Loading accessible Jira projects..."
              detail="Authenticating via Forge asUser() context."
            />
          ) : projectsError && activeView !== 'settings' ? (
            <ErrorState
              code={projectsError.code}
              title="Unable to retrieve Jira projects"
              message={projectsError.message}
              onRetry={loadProjects}
            />
          ) : projects.length === 0 && activeView !== 'settings' ? (
            <EmptyState
              title="No accessible projects"
              message="No Jira projects are visible to your current account. Verify your Jira Browse Projects permission."
              actionLabel="Retry discovery"
              onAction={loadProjects}
            />
          ) : (
            <>
              {activeView === 'overview' ? (
                <>
                  <OverviewScopeBar
                    selectedProject={selectedProjectObj}
                    selectedReleaseId={selectedReleaseId}
                    selectedReleaseObj={selectedReleaseObj}
                    releaseCards={releaseCards}
                    scopedIssues={releaseScopedIssues}
                    issuesLoading={issuesLoading}
                    issuesError={issuesError}
                    releasesLoading={releasesLoading}
                    releasesError={releasesError}
                    contextGraph={contextGraph}
                    contextGraphLoading={contextGraphLoading}
                    contextGraphError={contextGraphError}
                  />
                  <MetricCards metrics={metrics} />
                </>
              ) : null}
              <div style={{ display: activeView === 'overview' ? 'block' : 'none' }}>
                <AIReleaseAnalyst
                  selectedProjectKey={selectedProjectKey}
                  selectedReleaseId={selectedReleaseId}
                  selectedReleaseName={selectedReleaseObj?.name}
                  jiraIssuesLoading={issuesLoading}
                  jiraIssuesError={issuesError}
                  totalScopedIssues={releaseScopedIssues.length}
                  twgStatus={
                    contextGraphError
                      ? 'UNAVAILABLE'
                      : contextGraph?.availability?.status || 'NOT_CONFIGURED'
                  }
                  onSelectIssueKey={handleInspectIssueKey}
                  siteUrl={siteUrl}
                />
              </div>
              {activeView === 'overview' ? (
                <>
                  <OrganizationalDeliverySignals
                    graphData={contextGraph}
                    loading={contextGraphLoading}
                    error={contextGraphError}
                    onRetry={() => loadContextGraph(selectedProjectKey, selectedReleaseId)}
                    onSelectInsight={setSelectedInsight}
                    onNavigateContextGraph={() => setActiveView('context-graph')}
                  />
                  <ReleaseReadinessPanel
                    releases={visibleReleaseCards}
                    loading={releasesLoading}
                    error={releasesError}
                    onRetry={() => {
                      const seq = projectRequestSeqRef.current + 1;
                      projectRequestSeqRef.current = seq;
                      loadReleasesForProject(selectedProjectKey, seq);
                    }}
                    selectedReleaseId={selectedReleaseId}
                    onSelectRelease={setSelectedReleaseId}
                    onResetFilters={resetFilters}
                    siteUrl={siteUrl}
                    totalUnfilteredCount={releaseCards.length}
                  />
                  <RiskOverviewTable
                    risks={visibleRisks}
                    issues={issues}
                    loading={issuesLoading}
                    error={issuesError}
                    onRetry={() => {
                      const seq = projectRequestSeqRef.current + 1;
                      projectRequestSeqRef.current = seq;
                      loadIssuesForProject(selectedProjectKey, seq);
                    }}
                    totalIssuesCount={releaseScopedIssues.length}
                    onResetFilters={resetFilters}
                    onSelectIssueKey={handleInspectIssueKey}
                    siteUrl={siteUrl}
                  />
                  <IssueTable
                    issues={visibleIssues}
                    loading={issuesLoading}
                    loadingMore={loadingMoreIssues}
                    error={issuesError}
                    paginationError={paginationError}
                    hasNextPage={Boolean(issuesPagination.nextPageToken)}
                    onLoadMore={loadMoreIssues}
                    onRetry={() => {
                      const seq = projectRequestSeqRef.current + 1;
                      projectRequestSeqRef.current = seq;
                      loadIssuesForProject(selectedProjectKey, seq);
                    }}
                    onResetFilters={resetFilters}
                    onSelectIssue={(issue) => setSelectedIssueKey(issue?.key || null)}
                    selectedIssueKey={selectedIssueKey}
                    siteUrl={siteUrl}
                    totalUnfilteredCount={issues.length}
                  />
                  <OrganizationalContext
                    graphData={contextGraph}
                    loading={contextGraphLoading}
                    error={contextGraphError}
                    onRetry={() => loadContextGraph(selectedProjectKey, selectedReleaseId)}
                    selectedProjectKey={selectedProjectKey}
                    selectedReleaseName={selectedReleaseObj?.name}
                    selectedInsight={selectedInsight}
                    onSelectInsight={setSelectedInsight}
                    onClearInsight={() => setSelectedInsight(null)}
                    siteUrl={siteUrl}
                  />
                </>
              ) : null}

              {activeView === 'projects' ? (
                <ProjectsView
                  projects={projects}
                  loading={projectsLoading}
                  error={projectsError}
                  onRetry={loadProjects}
                  selectedProjectKey={selectedProjectKey}
                  onSelectProject={setSelectedProjectKey}
                  onNavigateOverview={() => setActiveView('overview')}
                  siteUrl={siteUrl}
                />
              ) : null}

              {activeView === 'release-readiness' ? (
                <ReleaseReadinessPanel
                  releases={visibleReleaseCards}
                  loading={releasesLoading}
                  error={releasesError}
                  onRetry={() => {
                    const seq = projectRequestSeqRef.current + 1;
                    projectRequestSeqRef.current = seq;
                    loadReleasesForProject(selectedProjectKey, seq);
                  }}
                  selectedReleaseId={selectedReleaseId}
                  onSelectRelease={setSelectedReleaseId}
                  onResetFilters={resetFilters}
                  siteUrl={siteUrl}
                  totalUnfilteredCount={releaseCards.length}
                />
              ) : null}

              {activeView === 'risk-analysis' ? (
                <>
                  <RiskOverviewTable
                    risks={visibleRisks}
                    issues={issues}
                    loading={issuesLoading}
                    error={issuesError}
                    onRetry={() => {
                      const seq = projectRequestSeqRef.current + 1;
                      projectRequestSeqRef.current = seq;
                      loadIssuesForProject(selectedProjectKey, seq);
                    }}
                    totalIssuesCount={releaseScopedIssues.length}
                    onResetFilters={resetFilters}
                    onSelectIssueKey={handleInspectIssueKey}
                    siteUrl={siteUrl}
                  />
                  <ContextInsightsPanel
                    graphData={contextGraph}
                    loading={contextGraphLoading}
                    error={contextGraphError}
                    onRetry={() => loadContextGraph(selectedProjectKey, selectedReleaseId)}
                    selectedInsightId={selectedInsight?.id || null}
                    onSelectInsight={setSelectedInsight}
                    onNavigateContextGraph={() => setActiveView('context-graph')}
                    siteUrl={siteUrl}
                  />
                  <IssueTable
                    issues={visibleIssues}
                    loading={issuesLoading}
                    loadingMore={loadingMoreIssues}
                    error={issuesError}
                    paginationError={paginationError}
                    hasNextPage={Boolean(issuesPagination.nextPageToken)}
                    onLoadMore={loadMoreIssues}
                    onRetry={() => {
                      const seq = projectRequestSeqRef.current + 1;
                      projectRequestSeqRef.current = seq;
                      loadIssuesForProject(selectedProjectKey, seq);
                    }}
                    onResetFilters={resetFilters}
                    onSelectIssue={(issue) => setSelectedIssueKey(issue?.key || null)}
                    selectedIssueKey={selectedIssueKey}
                    siteUrl={siteUrl}
                    totalUnfilteredCount={issues.length}
                  />
                </>
              ) : null}

              {activeView === 'context-graph' ? (
                <OrganizationalContext
                  graphData={contextGraph}
                  loading={contextGraphLoading}
                  error={contextGraphError}
                  onRetry={() => loadContextGraph(selectedProjectKey, selectedReleaseId)}
                  selectedProjectKey={selectedProjectKey}
                  selectedReleaseName={selectedReleaseObj?.name}
                  selectedInsight={selectedInsight}
                  onSelectInsight={setSelectedInsight}
                  onClearInsight={() => setSelectedInsight(null)}
                  siteUrl={siteUrl}
                />
              ) : null}
            </>
          )}

          {activeView === 'settings' ? (
            <SettingsView bridgeStatus={bridgeStatus} onRetryBridge={checkForgeBridge} />
          ) : null}
        </main>
      </div>

      <IssueDetailsDrawer
        issue={selectedDrawerIssue}
        risks={activeRisks}
        contextGraph={contextGraph}
        contextGraphLoading={contextGraphLoading}
        contextGraphError={contextGraphError}
        onRetryContextGraph={() => loadContextGraph(selectedProjectKey, selectedReleaseId)}
        siteUrl={siteUrl}
        onClose={() => setSelectedIssueKey(null)}
      />
    </div>
  );
}

export default App;
