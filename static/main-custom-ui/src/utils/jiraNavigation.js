import { router } from '@forge/bridge';
import { resolveJiraBrowseUrl } from './jiraUrls.js';

export { resolveJiraBrowseUrl };

/**
 * Opens a Jira URL using Forge's Custom UI `router.open` when available,
 * falling back to standard browser navigation outside Forge.
 */
export function handleJiraLinkClick(event, url) {
  if (!url) {
    return;
  }
  if (router && typeof router.open === 'function') {
    event.preventDefault();
    router.open(url).catch(() => {
      window.open(url, '_blank', 'noopener,noreferrer');
    });
  }
}
