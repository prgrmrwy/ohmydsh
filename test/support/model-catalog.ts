import type { LlmRuntime } from '@deepseek-ai/dsh-llm'

/** The subset of the host LLM registry the browser catalog projection reads. */
type LlmCatalogSource = Pick<LlmRuntime, 'listProviders' | 'listModels'>

/** One selectable model entry as the GUI selector renders it. */
interface CatalogModelEntry {
  id: string
  name: string
}

/** One provider group as the GUI selector renders it. */
interface CatalogGroup {
  id: string
  name: string
  models: CatalogModelEntry[]
}

/** One provider whose models could not be listed. */
interface CatalogFailure {
  id: string
  name: string
  message: string
}

/** The browser model catalog projection of a live LLM registry. */
export interface ModelCatalogProjection {
  default: Record<string, never>
  routableProviders: string[]
  groups: CatalogGroup[]
  failures: CatalogFailure[]
}

/**
 * Project the live LLM registry the way the GUI model selector shows it.
 *
 * DSH 0.2.1 exported `buildModelCatalog` from dsh-api-session-controller; 0.2.2 moved the same
 * projection onto `SessionController#modelCatalog()`. DSH 0.3 moved it again, to the
 * `@deepseek-ai/dsh-api-settings-controller` package, which is a runtime package of the app and
 * not a dependency a plugin may import in tests. That builder only reads `ctx.llm.listProviders()`
 * and `ctx.llm.listModels(provider.id)`, so this helper rebuilds the same projection from those
 * two host calls instead of reaching into a private prototype method.
 */
export async function buildModelCatalog(llm: LlmCatalogSource): Promise<ModelCatalogProjection> {
  const groups: CatalogGroup[] = []
  const failures: CatalogFailure[] = []
  for (const provider of llm.listProviders()) {
    try {
      const models = await llm.listModels(provider.id)
      groups.push({
        id: provider.id,
        name: provider.name,
        models: models.map(model => ({ id: model.id, name: model.name })),
      })
    } catch (error) {
      failures.push({
        id: provider.id,
        name: provider.name,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }
  // DSH drops providers that advertise no models, so their routes are not selectable.
  const routable = groups.filter(group => group.models.length > 0)
  return {
    default: {},
    routableProviders: routable.map(group => group.id),
    groups: routable,
    failures,
  }
}
