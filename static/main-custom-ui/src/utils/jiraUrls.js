function isSafeJiraHttpsUrl(rawUrl, allowedOrigin = null) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      return null;
    }
    if (allowedOrigin) {
      const expectedHost = new URL(allowedOrigin).hostname.toLowerCase();
      const actualHost = parsed.hostname.toLowerCase();
      const matchesSite = actualHost === expectedHost;
      const isAtlassianCloud = actualHost.endsWith('.atlassian.net');
      if (!matchesSite && !isAtlassianCloud) {
        return null;
      }
    }
    return parsed.toString();
  } catch (_ignore) {
    return null;
  }
}

/**
 * Resolves a safe browser URL for a Jira issue or project using either the backend-provided
 * URL or the Forge Custom UI `view.getContext().siteUrl`. Rejects non-HTTPS, credentialed,
 * or non-Jira unexpected origins.
 */
export function resolveJiraBrowseUrl(explicitUrl, itemKey, siteUrl) {
  const safeSiteOrigin = isSafeJiraHttpsUrl(siteUrl);
  const safeExplicit = isSafeJiraHttpsUrl(explicitUrl, safeSiteOrigin);
  if (safeExplicit) {
    return safeExplicit;
  }
  if (safeSiteOrigin && itemKey) {
    const cleanOrigin = safeSiteOrigin.replace(/\/+$/, '');
    return `${cleanOrigin}/browse/${encodeURIComponent(itemKey)}`;
  }
  return null;
}
