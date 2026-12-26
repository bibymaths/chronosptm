// Where another model of the study opens, in words, for the model switcher: what that model's page will make of the
// link's entity, worked out the way the page does it (its knobs.json, buildGraph, modelEntities, resolveEntity), so
// the words are true of each model: at the entity, at a site of it, or at its first entity when it lacks the one asked
// for (its page then says so).
import type { Entity } from '../data/types'
import type { Knobs } from '../engine/types'
import { modelEntities, resolveEntity } from './cards'
import { buildGraph } from './graph'

/**
 * `want`: the entity the link keeps (null: none); `wanted`: it in words, as this page names it. null when the model has
 * no entity to open at.
 */
export function opensWords(k: Knobs, exported: Entity[], want: string | null, wanted: string | null): string | null {
  const g = buildGraph(k)
  const r = resolveEntity(modelEntities(g, k, exported), want)
  if (!r.entity) return null
  if (r.notice) return `opens at ${r.entity.name} (${wanted ?? want} is not in this model)`
  const site = r.focus ? g.nodes.find((n) => n.key === r.focus && n.kind === 'site') : undefined
  return site ? `opens at ${r.entity.name}, site ${site.keep ?? site.id}` : `opens at ${r.entity.name}`
}
