/**
 * Idle auto-accept of locus todos (`locus-dispatch-idle-work`).
 *
 * The owner decided (2026-11-26) that a registered todo should not wait for a
 * click: whenever the work main session is quiet — no turn running and nothing
 * queued in its inbox — the oldest `open` todo assigned to it is accepted
 * through the SAME gate → dispatch → advance chain as the owner's button
 * (`acceptTodo`), with an `auto` origin so the follow-up body says so.
 * There is deliberately no switch.
 *
 * One todo per quiet moment: the dispatched follow-up makes the session busy,
 * and the next sweep (triggered by that turn's end) takes the next todo. This
 * keeps todos serial without depending on the work session marking a todo
 * done, and a human message that is queued always goes first because a
 * non-empty inbox is not quiet.
 */

import type { TodoRecord } from './todo.js'
import type { AcceptTodoResult } from './dispatch.js'

export interface TodoAutoAcceptDeps {
  /** Every todo whose work session is `workSessionId` (any status). */
  listTodos(workSessionId: string): Promise<readonly TodoRecord[]>
  /**
   * True only when the work session has no running turn and an empty, readable
   * inbox, or is not loaded at all (DSH unloads idle sessions). Anything
   * unprovable must return false.
   */
  isQuiet(workSessionId: string): boolean
  /** `acceptTodo(itemId, deps, 'auto')`. */
  accept(itemId: string): Promise<AcceptTodoResult>
  /** Structured diagnostics; never a todo body. */
  log(message: string): void
}

export interface TodoAutoAccepter {
  /** Accept at most one open todo of this work session if it is quiet. Never throws. */
  sweep(workSessionId: string): Promise<'accepted' | 'skipped'>
}

export function createTodoAutoAccepter(deps: TodoAutoAcceptDeps): TodoAutoAccepter {
  const running = new Set<string>()
  return {
    async sweep(workSessionId) {
      if (workSessionId.trim() === '' || running.has(workSessionId)) return 'skipped'
      running.add(workSessionId)
      try {
        if (!deps.isQuiet(workSessionId)) return 'skipped'
        const todos = await deps.listTodos(workSessionId)
        const next = todos
          .filter(todo => todo.status === 'open' && todo.workSessionId === workSessionId)
          .sort((a, b) => a.createdAt - b.createdAt)[0]
        if (next === undefined) return 'skipped'
        // Re-check right before dispatch: listing folds the space and may yield.
        if (!deps.isQuiet(workSessionId)) return 'skipped'
        const result = await deps.accept(next.itemId)
        if (!result.ok) {
          deps.log(`auto-accept ${next.itemId}: ${result.reason}`)
          return 'skipped'
        }
        return 'accepted'
      } catch (error) {
        deps.log(`auto-accept sweep for ${workSessionId} failed: ${error instanceof Error ? error.message : String(error)}`)
        return 'skipped'
      } finally {
        running.delete(workSessionId)
      }
    },
  }
}
