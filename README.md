# THELIVU (தெளிவு) — Release Intelligence for Jira Cloud

> **From scattered context to confident delivery.**

THELIVU (*Tamil: "clarity"*) is an Atlassian Forge application built for Jira Cloud. It connects project versions, live Jira work items, deterministic delivery risk rules, Atlassian Teamwork Graph organizational context, and on-platform Forge LLMs (`@forge/llm`) inside one enterprise workspace so engineering leads can assess release readiness with verifiable evidence.

---

## Key Capabilities

- **Overview Scope & Readiness Dashboard:** Surfaces the active Jira project and release version, deterministic release readiness status, resolved vs. total issue counts, KPI cards (`Projects Analysed`, `Open Risks`, `Critical Blockers`, `Releases At Risk`), and data-source indicators (`LIVE JIRA DATA`).
- **Deterministic Risk Engine (`5` Rules):** Evaluates Jira issues in the backend without AI hallucination:
  1. `OVERDUE_ISSUE` — Unresolved work whose target due date has passed.
  2. `UNASSIGNED_CRITICAL_WORK` — High/Critical unresolved work without an assigned owner.
  3. `BLOCKED_WORK` — Unresolved issues blocked via inward Jira blocking links.
  4. `INCOMPLETE_RELEASE_SCOPE` — Unresolved items still targeted for the selected `fixVersions` release.
  5. `MISSING_DELIVERY_DATE` — Critical/Highest/Blocker unresolved work missing a `dueDate`.
- **Atlassian Teamwork Graph Context:** Uses verified Relay-paginated GraphQL curated queries (`atlassianUserInTeams` and `atlassianUserAssignedJiraWorkItems`) under `api.asUser()` to surface:
  - `CROSS_PROJECT_WORKLOAD` — Active work outside the selected release project on release owners.
  - `TEAM_OWNERSHIP_VISIBILITY` — Critical/High assigned release issues lacking accessible Atlassian Team membership.
  - `TEAM_CONCENTRATION` — Multiple Critical/High unresolved items concentrated within one verified Atlassian Team.
  - Honest availability states (`AVAILABLE`, `PARTIAL`, `UNAVAILABLE`, `NOT_CONFIGURED`) that distinguish partial/unavailable graph responses from confirmed zero workload.
- **On-Platform AI Release Analyst (`@forge/llm`):**
  - **Structured Release Analysis (`RELEASE_ANALYSIS`):** Compact, schema-validated findings and prioritized recommendations with expandable direct evidence (`JIRA_REST` / `TEAMWORK_GRAPH`).
  - **Conversational Q&A (`CONVERSATIONAL_QA` / `FOLLOW_UP_QA`):** Scope-isolated multi-turn conversation answering release, risk, team, leadership, and explicitly marked hypothetical *what-if* questions.
  - **Management Release Report (`MANAGEMENT_REPORT`):** One-click executive summary with deterministic delivery progress, Critical/High unresolved work, risk breakdown, top recommendations, limitations, and copy-to-clipboard Markdown export.
- **In-App Issue Details Drawer & Jira Issue Panel:** Inspect metadata, deterministic risk explanations, and Teamwork Graph assignee context directly in a slide-over drawer from `Project Issues`, alongside a compact `jira:issuePanel` module on Jira issue views.

---

## Architecture Overview

```text
Custom UI (React 18 + Vite, @forge/bridge)
  ├── jira:adminPage   (jira-admin-page.html)
  └── jira:issuePanel  (jira-issue-panel.html)
          │
          │ invoke()
          ▼
Forge Functions (Node.js 24.x runtime, @forge/resolver)
  ├── Jira Cloud REST v3 (api.asUser().requestJira)
  │     └── project/search, project/{key}/versions, search/jql, issue/{key}
  ├── Deterministic Engines (riskEngine.js, contextIntelligenceService.js)
  ├── Atlassian Teamwork Graph (api.asUser().requestTeamworkGraph)
  │     └── atlassianUserInTeams, atlassianUserAssignedJiraWorkItems
  └── Atlassian Forge LLMs (@forge/llm — chat() + list())
```

### Forge Manifest & Scopes ([`manifest.yml`](manifest.yml))

- **Runtime:** `nodejs24.x` (`256 MB`, `arm64`)
- **Modules:**
  - `jira:adminPage` (`jira-admin-page`)
  - `jira:issuePanel` (`jira-issue-panel`)
  - `llm` (`release-analyst-llm`, model family `claude`)
- **Scopes:**
  - `read:jira-work`
  - `read:graph:user:atlassian`
  - `read:graph:team:atlassian`
  - `read:graph:issue:jira`

*(Runs completely on Atlassian Forge — no external backend servers, no external AI providers, and no external egress permissions.)*

---

## Security & Privacy Safeguards

- **Strict User Context:** All Jira Cloud REST and Teamwork Graph queries run via `api.asUser()`. No `api.asApp()` privilege escalation exists.
- **Minimal Data Retention:** Zero Jira issue data is stored in Forge storage or external databases; sequential resolver reuse uses a short-TTL (`25s`), `(cloudId, sha256(accountId))`-isolated in-memory cache (`userScopedCache.js`) that never caches failures or `UNAVAILABLE` responses.
- **PII Pseudonymization:** Backend Teamwork Graph identity construction keeps `accountId`s server-side and returns pseudonymized node identifiers (`user:<sha256_12>`) to the frontend.
- **Prompt-Injection & XSS Defenses:** Untrusted Jira summaries/labels are sanitized (`sanitizeUntrustedText`), hallucinated issue keys are stripped from both structured arrays and prose (`redactUnsupportedIssueKeysInProse`), AI Markdown renders strictly as React elements without `dangerouslySetInnerHTML` (`MarkdownText.jsx`), and Jira links validate HTTPS site/Atlassian origins (`jiraUrls.js`).

---

## Repository Structure

```text
.
├── manifest.yml                       # Forge modules, permissions, LLM declaration, Node 24 runtime
├── package.json                       # Backend Forge SDK dependencies (@forge/api, @forge/llm, @forge/resolver)
├── src/
│   ├── jira-admin-page.js             # Admin page Forge resolvers & user-scoped context caching
│   ├── jira-issue-panel.js            # Jira issue panel Forge resolvers
│   └── services/
│       ├── jiraClient.js              # Authenticated REST wrapper (429/5xx retries, timeouts, input validators)
│       ├── jiraService.js             # Project, release, and JQL search normalization & pagination
│       ├── riskEngine.js              # Five deterministic release/issue delivery risk rules
│       ├── teamworkGraphClient.js     # Relay-paginated TWG GraphQL client & non-null error handling
│       ├── teamworkGraphService.js    # Assignee team membership & cross-project workload normalization
│       ├── contextIntelligenceService.js # Evidence-backed context signals
│       ├── releaseEvidenceBuilder.js  # Compact deduplicated & sanitized AI evidence builder
│       ├── llmModelConfig.js          # Dynamic @forge/llm active model selection & token budgets
│       ├── aiReleaseAnalystService.js # Phase 4A/4B analysis & conversational Q&A validators
│       ├── managementReportService.js # Phase 4C executive release report generator
│       ├── recommendationService.js   # Priority escalation & supporting evidence derivation
│       ├── aiEvaluationSuite.js       # 10-scenario deterministic AI evaluation harness
│       └── userScopedCache.js         # Isolated short-TTL per-(cloudId, accountId) memory cache
├── static/main-custom-ui/             # React 18 + Vite Custom UI application
│   ├── vite.config.js
│   ├── package.json
│   └── src/
│       ├── jira-admin-page/           # Main THELIVU dashboard entry
│       ├── jira-issue-panel/          # Compact issue panel entry
│       ├── components/                # Modular SaaS UI, drawer, Context Graph, AI workspace
│       ├── styles/                    # Design tokens, container-query responsive grid, drawer styles
│       └── utils/                     # Scope helpers, live metrics, drawer model, URL validation
└── tests/                             # Node test runner suites (13 files covering rules, AI, layout, security)
```

---

## Local Development & Validation

### Prerequisites

- Node.js `22.x` or `24.x` (matching the Forge CLI & `nodejs24.x` runtime)
- Atlassian Forge CLI (`npm install -g @forge/cli` and `forge login`)

### Install Dependencies

```powershell
# Backend dependencies
npm install

# Custom UI frontend dependencies
Set-Location static/main-custom-ui
npm install
```

### Build Custom UI

```powershell
Set-Location static/main-custom-ui
npm run build
```

Builds both Forge HTML entry points (`jira-admin-page.html` and `jira-issue-panel.html`) into `static/main-custom-ui/build/`.

### Run Automated Tests

```powershell
node --test tests/*.test.mjs
```

Runs the backend risk engine, Jira REST reliability, Teamwork Graph pagination/null-edge resilience, Context Intelligence, AI Release Analyst (with mocked LLM responses), 10-scenario AI evaluation suite, responsive CSS layout checks, security compliance, and prompt-injection tests (`13` suites).

### Lint, Deploy & Inspect Logs

```powershell
forge lint
forge deploy --non-interactive -e development
forge install --non-interactive --site <your-site>.atlassian.net --product jira --environment development
forge logs -e development --since 15m
```

*(Note: When Teamwork Graph scopes or `@forge/llm` are added for the first time, run `forge install --non-interactive --upgrade --site <your-site>.atlassian.net --product jira --environment development` and have an Organization Administrator approve Teamwork Graph consent if required.)*
