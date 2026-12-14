import { ModelController } from '@deepseek-ai/dsh-api-settings-controller'

/** Use the same catalog projection as the DSH 0.3 browser model picker. */
export function buildModelCatalog(llm: unknown) {
  const ctx = { llm, agentDefaultModel: { currentSelection: () => ({}) } }
  return ModelController.prototype.catalog.call({ ctx } as never)
}
