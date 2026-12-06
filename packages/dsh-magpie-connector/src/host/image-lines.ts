/**
 * Image-generation handoff: which saved lines can draw, read from Magpie's `GET /models?kind=image`.
 * The connector only reports and lets the user copy; it never configures another plugin.
 */
export type ImageLineStatus = 'available' | 'none' | 'access' | 'incomplete' | 'error'
export interface ImageModel { id: string; edit: boolean }
export interface ImageLineResult { lineId: string; status: ImageLineStatus; models?: ImageModel[]; reason?: string }

const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

/** Image models declared in a `/models?kind=image` payload; throws when it is not a model list. */
export function parseImageModels(payload: unknown): ImageModel[] {
  const data = (payload as { data?: unknown } | null)?.data
  if (!Array.isArray(data)) throw new Error('invalid model list')
  const models: ImageModel[] = []
  for (const entry of data) {
    if (!entry || typeof entry !== 'object') continue
    const raw = entry as { id?: unknown; kind?: unknown; modalities?: { input?: unknown; output?: unknown } | null; supported_endpoint_types?: unknown }
    if (typeof raw.id !== 'string' || raw.id === '') continue
    if (raw.kind !== 'image' && !strings(raw.modalities?.output).includes('image')) continue
    models.push({ id: raw.id, edit: strings(raw.supported_endpoint_types).includes('image-edit') || strings(raw.modalities?.input).includes('image') })
  }
  return models
}
