/**
 * Centralized Forge LLM Model Selection & Configuration (Phase 4A)
 *
 * Uses `@forge/llm` `list()` to verify active models dynamically rather than
 * blindly hardcoding a potentially deprecated model identifier.
 *
 * Selection Policy:
 * - Only selects models with `status === 'active'`.
 * - Prefers `'sonnet'` class for balanced analytical reasoning, structured JSON
 *   adherence, and cost efficiency; falls back to `'haiku'`, then `'opus'`.
 * - Caches the verified model metadata briefly per runtime container to avoid
 *   unnecessary `list()` calls across sequential analyst requests.
 */

// Lazy-load `@forge/llm` on demand so unit tests outside Forge Lambda runtime
// can import and test model selection logic without `@forge/llm` throwing at module load time.
async function defaultListModels() {
  const mod = await import('@forge/llm');
  return mod.list();
}

export const LLM_POLICY = {
  preferredClassOrder: ['sonnet', 'haiku', 'opus'],
  defaultTemperature: 0.2,
  analysisMaxCompletionTokens: 1500,
  analysisCompactRetryMaxCompletionTokens: 1200,
  repairMaxCompletionTokens: 700,
  qaMaxCompletionTokens: 750,
  qaFollowUpMaxCompletionTokens: 550,
  qaCompactRetryMaxCompletionTokens: 650,
  reportMaxCompletionTokens: 650,
  requestTimeoutMs: 22000,
  listTimeoutMs: 8000,
  modelCacheTtlMs: 5 * 60 * 1000,
};

let cachedSelection = null;
let cachedAtMs = 0;

/**
 * Clears the in-memory model selection cache (primarily for unit tests).
 */
export function resetModelSelectionCache() {
  cachedSelection = null;
  cachedAtMs = 0;
}

/**
 * Ranks active models according to THELIVU's centralized tier & cost policy.
 */
export function pickBestActiveModel(models = []) {
  const activeModels = (Array.isArray(models) ? models : []).filter(
    (entry) => entry && entry.status === 'active' && typeof entry.model === 'string' && entry.model
  );

  if (activeModels.length === 0) {
    return null;
  }

  const classRank = (modelClass) => {
    const idx = LLM_POLICY.preferredClassOrder.indexOf(String(modelClass || '').toLowerCase());
    return idx === -1 ? 99 : idx;
  };

  const sorted = [...activeModels].sort((a, b) => {
    const rankDiff = classRank(a.class) - classRank(b.class);
    if (rankDiff !== 0) {
      return rankDiff;
    }

    // Within the same tier, prefer lower combined credit cost if pricing is provided
    const costA =
      Number(a.pricing?.inputCreditsPerMillionTokens || 0) +
      Number(a.pricing?.outputCreditsPerMillionTokens || 0);
    const costB =
      Number(b.pricing?.inputCreditsPerMillionTokens || 0) +
      Number(b.pricing?.outputCreditsPerMillionTokens || 0);
    if (costA > 0 && costB > 0 && costA !== costB) {
      return costA - costB;
    }

    // Otherwise prefer lexicographically newer model identifier
    return b.model.localeCompare(a.model);
  });

  return sorted[0];
}

/**
 * Queries Forge LLMs `list()` and selects an active model matching THELIVU policy.
 * Never throws unhandled errors; returns `{ ok: true, selectedModel, ... }` or `{ ok: false, error }`.
 */
export async function selectActiveAnalysisModel({
  listFn = null,
  bypassCache = false,
} = {}) {
  const now = Date.now();
  if (
    !listFn &&
    !bypassCache &&
    cachedSelection &&
    now - cachedAtMs < LLM_POLICY.modelCacheTtlMs
  ) {
    return {
      ok: true,
      ...cachedSelection,
      fromCache: true,
    };
  }

  const invokeList = listFn || defaultListModels;

  let response;
  let timerId = null;
  try {
    response = await Promise.race([
      invokeList(),
      new Promise((_, reject) => {
        timerId = setTimeout(
          () => reject(new Error('Forge LLM model list() timed out.')),
          LLM_POLICY.listTimeoutMs
        );
      }),
    ]);
  } catch (err) {
    return {
      ok: false,
      error: {
        code: 'MODEL_UNAVAILABLE',
        message:
          err && err.message
            ? `Unable to list Forge LLM models: ${err.message}`
            : 'Forge LLM service is unavailable.',
      },
    };
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }

  const models = Array.isArray(response?.models) ? response.models : [];
  const chosen = pickBestActiveModel(models);

  if (!chosen) {
    return {
      ok: false,
      error: {
        code: 'MODEL_UNAVAILABLE',
        message: 'No active Forge LLM models are currently available for this app.',
      },
    };
  }

  const selection = {
    selectedModel: {
      model: chosen.model,
      class: chosen.class || null,
      status: chosen.status,
      pricing: chosen.pricing || null,
    },
    activeModelCount: models.filter((m) => m?.status === 'active').length,
    selectionReason:
      chosen.class === 'sonnet'
        ? 'Selected active Sonnet-tier model for balanced analytical reasoning, JSON fidelity, and credit cost.'
        : `Selected active ${chosen.class || 'available'} model returned by Forge LLM list().`,
  };

  if (!listFn) {
    cachedSelection = selection;
    cachedAtMs = now;
  }

  return {
    ok: true,
    ...selection,
    fromCache: false,
  };
}
