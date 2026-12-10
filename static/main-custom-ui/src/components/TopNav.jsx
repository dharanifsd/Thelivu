import React from 'react';
import { CloseIcon, MenuIcon, SearchIcon } from './Icons';

/**
 * Top navigation header displaying current page title, breadcrumb,
 * live Jira project selector, live release selector, search filter, and generic role badge.
 */
export function TopNav({
  pageTitle,
  projects,
  projectsLoading,
  selectedProjectKey,
  onSelectProject,
  releases,
  releasesLoading,
  selectedReleaseId,
  onSelectRelease,
  searchQuery,
  onSearchChange,
  onOpenMobileMenu,
}) {
  return (
    <header className="tl-topbar">
      <div className="tl-topbar__left">
        <button
          type="button"
          className="tl-btn tl-btn--sm tl-mobile-menu-btn"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
        >
          <MenuIcon size={16} />
        </button>

        <div>
          <div className="tl-breadcrumb">THELIVU / Release Intelligence / {pageTitle}</div>
          <h1 className="tl-page-title">{pageTitle}</h1>
        </div>
      </div>

      <div className="tl-topbar__controls">
        {/* Live Jira Project Selector */}
        <select
          aria-label="Jira project selector"
          className="tl-select"
          value={selectedProjectKey}
          disabled={projectsLoading || projects.length === 0}
          onChange={(event) => onSelectProject(event.target.value)}
        >
          {projectsLoading ? (
            <option value="">Loading projects...</option>
          ) : projects.length === 0 ? (
            <option value="">No accessible projects</option>
          ) : (
            projects.map((project) => (
              <option key={project.id} value={project.key}>
                {project.key} — {project.name}
              </option>
            ))
          )}
        </select>

        {/* Live Jira Project Release Selector */}
        <select
          aria-label="Project release selector"
          className="tl-select"
          value={selectedReleaseId}
          disabled={!selectedProjectKey || releasesLoading || releases.length === 0}
          onChange={(event) => onSelectRelease(event.target.value)}
        >
          {releasesLoading ? (
            <option value="all">Loading releases...</option>
          ) : releases.length === 0 ? (
            <option value="all">No releases available</option>
          ) : (
            <>
              <option value="all">All Releases ({releases.length})</option>
              {releases.map((release) => (
                <option key={release.id} value={release.id}>
                  {release.name}
                  {release.released ? ' (Released)' : release.archived ? ' (Archived)' : ''}
                </option>
              ))}
            </>
          )}
        </select>

        <div className="tl-search-wrap">
          <SearchIcon size={14} className="tl-search-wrap__icon" />
          <input
            type="search"
            className="tl-search-input"
            aria-label="Search Jira issues, releases, and risks"
            placeholder="Filter issues, risks, releases..."
            value={searchQuery}
            onChange={(event) => onSearchChange(event.target.value)}
          />
          {searchQuery ? (
            <button
              type="button"
              className="tl-search-clear"
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
            >
              <CloseIcon size={13} />
            </button>
          ) : null}
        </div>

        {/* Generic workspace role badge — never fabricates a real Atlassian user identity */}
        <div className="tl-user-pill" title="Active Jira Administration Context">
          <span className="tl-user-pill__avatar" aria-hidden="true">
            JA
          </span>
          <div className="tl-user-pill__meta">
            <span className="tl-user-pill__role">Jira Admin</span>
            <span className="tl-user-pill__sub">asUser() Context</span>
          </div>
        </div>
      </div>
    </header>
  );
}
