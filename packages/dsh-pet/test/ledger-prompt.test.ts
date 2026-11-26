import { describe, expect, it } from 'vitest'
import { INTENT_TRIAGE_GUIDANCE, intentTriageGuidanceCoversRequiredPoints } from '../src/host/ledger/prompt.js'

describe('INTENT_TRIAGE_GUIDANCE (tasks 6.1/6.3/6.5)', () => {
  it('passes its structural coverage check', () => {
    expect(intentTriageGuidanceCoversRequiredPoints(INTENT_TRIAGE_GUIDANCE)).toBe(true)
  })

  it('defines all four intent classes and leaves content classification to the child', () => {
    for (const intent of ['INFORMATION EXCHANGE', 'WORK REQUEST', 'REFERENCE-ONLY', 'AMBIGUOUS']) {
      expect(INTENT_TRIAGE_GUIDANCE).toContain(intent)
    }
    expect(INTENT_TRIAGE_GUIDANCE).toContain('the Host does not classify message content')
    expect(INTENT_TRIAGE_GUIDANCE).toContain('never grants or removes file-write capability')
  })

  it('treats a no-action contact/associated-party mention as reference-only', () => {
    expect(INTENT_TRIAGE_GUIDANCE).toContain('introduced as a contact')
    expect(INTENT_TRIAGE_GUIDANCE).toContain('mentioned as an associated party')
    expect(INTENT_TRIAGE_GUIDANCE).toContain('with no request for this bot to answer or act')
    expect(INTENT_TRIAGE_GUIDANCE).toContain('“if you have questions, contact this bot”')
  })

  it('does not infer reference-only solely from another bot mention', () => {
    expect(INTENT_TRIAGE_GUIDANCE).toContain(
      'do not classify a message as reference-only merely because it also mentions another bot',
    )
    expect(INTENT_TRIAGE_GUIDANCE).toContain('complete text and structured addressing facts')
  })

  it('settles reference-only immediately with finish(no-reply), without wait, todo, or body', () => {
    expect(INTENT_TRIAGE_GUIDANCE).toContain('Immediately settle the Delivery')
    expect(INTENT_TRIAGE_GUIDANCE).toContain('`pet_locus_finish` with outcome `no-reply`')
    expect(INTENT_TRIAGE_GUIDANCE).toContain('non-empty audit reason')
    expect(INTENT_TRIAGE_GUIDANCE).toContain('Send no business reply')
    expect(INTENT_TRIAGE_GUIDANCE).toContain('do not call `pet_locus_wait`')
    expect(INTENT_TRIAGE_GUIDANCE).toContain('do not register a todo')
  })

  it('keeps the existing work-request order: track, then finish the same request', () => {
    const trackAt = INTENT_TRIAGE_GUIDANCE.indexOf('call `pet_locus_track`')
    const finishAt = INTENT_TRIAGE_GUIDANCE.indexOf(
      'then finish that Delivery by calling `pet_locus_finish` with outcome `reply`',
    )
    expect(trackAt).toBeGreaterThan(-1)
    expect(finishAt).toBeGreaterThan(trackAt)
    expect(INTENT_TRIAGE_GUIDANCE).toContain('Registering a todo never itself finishes a Delivery')
  })

  it('clarifies through finish(reply), which terminates the ambiguous Delivery', () => {
    expect(INTENT_TRIAGE_GUIDANCE).toContain(
      'Ask one short clarifying question by calling `pet_locus_finish` with outcome `reply`',
    )
    expect(INTENT_TRIAGE_GUIDANCE).toContain('TERMINATES the current Delivery')
    expect(INTENT_TRIAGE_GUIDANCE).toContain('ordinary assistant reply is not sent to Feishu')
    expect(INTENT_TRIAGE_GUIDANCE).toContain('must not be used to keep the current Delivery open')
    expect(INTENT_TRIAGE_GUIDANCE).not.toContain('WITHOUT calling')
    expect(INTENT_TRIAGE_GUIDANCE).not.toContain('continues this SAME conversation and Delivery')
  })

  it('treats a later qualifying at/reply as a new Delivery on the same persistent child history', () => {
    expect(INTENT_TRIAGE_GUIDANCE).toContain('a NEW Delivery in the normal FIFO queue')
    expect(INTENT_TRIAGE_GUIDANCE).toContain('SAME persistent child')
    expect(INTENT_TRIAGE_GUIDANCE).toContain('existing conversation history')
    expect(INTENT_TRIAGE_GUIDANCE).toContain('never reopen the earlier Delivery')
  })

  it('does not invent todo/current/timer behavior when no follow-up arrives', () => {
    expect(INTENT_TRIAGE_GUIDANCE).toContain('If no later qualifying message arrives')
    expect(INTENT_TRIAGE_GUIDANCE).toContain('do not create a todo')
    expect(INTENT_TRIAGE_GUIDANCE).toContain('do not retain a current Delivery')
    expect(INTENT_TRIAGE_GUIDANCE).toContain('do not assume a timeout or scheduled model turn will occur')
    expect(INTENT_TRIAGE_GUIDANCE).not.toContain('none arrives before you must act')
    expect(INTENT_TRIAGE_GUIDANCE).not.toContain('treat it as a WORK REQUEST')
  })

  it('rejects incomplete guidance rather than accepting token tool-name assertions', () => {
    expect(intentTriageGuidanceCoversRequiredPoints('some unrelated text')).toBe(false)
    expect(intentTriageGuidanceCoversRequiredPoints('mentions pet_locus_finish only')).toBe(false)
    expect(intentTriageGuidanceCoversRequiredPoints(
      'INFORMATION EXCHANGE WORK REQUEST REFERENCE-ONLY AMBIGUOUS pet_locus_finish pet_locus_track',
    )).toBe(false)
  })
})

describe('todo replies must match the durable todo state', () => {
  it('todo reply guidance matches the durable todo status', () => {
    // The failure this prevents: a child registers an `open` todo and tells the
    // group the work has started, so nobody notices it was never picked up.
    expect(INTENT_TRIAGE_GUIDANCE).toContain('DURABLE state')
    expect(INTENT_TRIAGE_GUIDANCE).toContain('`open`')
    expect(INTENT_TRIAGE_GUIDANCE).toContain('NOT STARTED')
    expect(INTENT_TRIAGE_GUIDANCE).toContain('`accepted`')
    expect(INTENT_TRIAGE_GUIDANCE).toContain('Never say the work has begun')
    expect(INTENT_TRIAGE_GUIDANCE).toContain('never claim it')
    expect(INTENT_TRIAGE_GUIDANCE).toContain('is done')
  })

  it('unconfirmed path is presented as a guess and asks for confirmation', () => {
    expect(INTENT_TRIAGE_GUIDANCE).toContain('present it as a guess and ask the requester or owner to confirm it')
    expect(INTENT_TRIAGE_GUIDANCE).toContain('never state an unconfirmed location')
  })

  it('keeps the structural coverage guard honest about the new clauses', () => {
    // The guard is what makes a future edit that drops these phrases fail.
    expect(intentTriageGuidanceCoversRequiredPoints(INTENT_TRIAGE_GUIDANCE)).toBe(true)
    for (const required of ['DURABLE state', 'NOT STARTED', 'never state an unconfirmed location']) {
      expect(
        intentTriageGuidanceCoversRequiredPoints(INTENT_TRIAGE_GUIDANCE.replace(required, '')),
        required,
      ).toBe(false)
    }
  })
})

/**
 * `locus-ask-work-first-and-concise` group 8 / `pet-locus-intent-triage`
 * "子会话判定请求意图并据此选择结局". The model's behaviour is prompt-layer: these
 * tests pin the text the child is given (the Host does not classify or enforce).
 */
describe('子会话判定请求意图并据此选择结局：规则文本', () => {
  /** The INFORMATION EXCHANGE clause alone, so a phrase cannot be satisfied by another clause. */
  const infoClause = () => {
    const start = INTENT_TRIAGE_GUIDANCE.indexOf('1. INFORMATION EXCHANGE')
    const end = INTENT_TRIAGE_GUIDANCE.indexOf('2. WORK REQUEST')
    expect(start).toBeGreaterThanOrEqual(0)
    expect(end).toBeGreaterThan(start)
    return INTENT_TRIAGE_GUIDANCE.slice(start, end)
  }

  it('spec Scenario "信息交换当场答复"', () => {
    const clause = infoClause()
    // The answer goes out through the one finish tool, and answering never registers a todo.
    expect(clause).toContain('answer by calling `pet_locus_finish` with outcome `reply`')
    // A todo appears only as the fallback when the child cannot see the content
    // and the work session is busy with a person (`locus-dispatch-idle-work`).
    expect(clause.split('pet_locus_track').length - 1).toBe(1)
    expect(clause).toMatch(/cannot see the content[\s\S]*parent again answers "请自查"[\s\S]*`pet_locus_track`/)
    // Questions that need no project facts are answered directly, without asking the parent.
    expect(clause).toContain('needs no project facts')
  })

  it('spec Scenario "信息交换先问主会话"', () => {
    const clause = infoClause()
    expect(clause).toContain('FIRST call `locus_ask_parent`')
    expect(clause).toContain('before any file read or search')
    // The Delivery stays unsettled while the answer is awaited; waiting is the existing wait tool.
    expect(clause).toContain('keep the current Delivery unsettled')
    expect(clause).toContain('`pet_locus_wait`')
    expect(clause.indexOf('FIRST call `locus_ask_parent`')).toBeLessThan(clause.indexOf('read-only tools'))
  })

  it('spec Scenario "主会话无记录后自行查找"', () => {
    const clause = infoClause()
    expect(clause).toContain('ONLY when')
    expect(clause).toContain('工作会话没有相关记录，请自查')
    expect(clause).toContain('use your own read-only tools')
    // The answer must not claim a self-found fact came from the work session.
    expect(clause).toContain('do not say it came from the work session')
  })

  it('spec Scenario "询问失败后自行查找"', () => {
    const clause = infoClause()
    expect(clause).toContain('`locus_ask_parent` itself fails')
    expect(clause).toContain('do not wait for a reply')
    // No timeout-based fallback is promised: an expired Delivery cannot be answered.
    expect(clause).toContain('Never plan to look things up after a timeout')
    expect(clause).toContain('expires')
  })

  it('spec Scenario "默认业务口径"', () => {
    const clause = infoClause()
    expect(clause).toContain('business wording')
    expect(clause).toContain('first sentence')
    expect(clause).toContain('short')
    expect(clause).toContain('do not volunteer file paths, function, variable, RPC or API names')
  })

  it('spec Scenario "追问实现细节时补充"', () => {
    const clause = infoClause()
    expect(clause).toContain('unless the asker asks for implementation details or the source')
    expect(clause).toContain('when the asker follows up, add them in the new reply')
  })

  it('spec Scenario "要求干活登记待办"', () => {
    const start = INTENT_TRIAGE_GUIDANCE.indexOf('2. WORK REQUEST')
    const clause = INTENT_TRIAGE_GUIDANCE.slice(start, INTENT_TRIAGE_GUIDANCE.indexOf('3. REFERENCE-ONLY'))
    expect(clause.indexOf('call `pet_locus_track`')).toBeGreaterThan(-1)
    expect(clause.indexOf('then finish that Delivery by calling `pet_locus_finish` with outcome `reply`')).toBeGreaterThan(clause.indexOf('call `pet_locus_track`'))
    expect(clause).toContain('do not attempt the write')
  })

  it('spec Scenario "仅提示另一 bot 作为联系人"', () => {
    const start = INTENT_TRIAGE_GUIDANCE.indexOf('3. REFERENCE-ONLY')
    const clause = INTENT_TRIAGE_GUIDANCE.slice(start, INTENT_TRIAGE_GUIDANCE.indexOf('4. AMBIGUOUS'))
    expect(clause).toContain('“if you have questions, contact this bot”')
    expect(clause).toContain('`pet_locus_finish` with outcome `no-reply`')
    expect(clause).toContain('non-empty audit reason')
    expect(clause).toContain('do not call `pet_locus_wait`')
  })

  it('spec Scenario "多 bot 语义不明确"', () => {
    const start = INTENT_TRIAGE_GUIDANCE.indexOf('4. AMBIGUOUS')
    const clause = INTENT_TRIAGE_GUIDANCE.slice(start)
    expect(clause).toContain('genuinely do not establish')
    expect(clause).toContain('do not classify a message as reference-only merely because it also mentions another bot')
  })

  it('the structural coverage guard rejects guidance that drops any new ask-first clause', () => {
    expect(intentTriageGuidanceCoversRequiredPoints(INTENT_TRIAGE_GUIDANCE)).toBe(true)
    for (const required of [
      'FIRST call `locus_ask_parent`',
      '工作会话没有相关记录，请自查',
      '`locus_ask_parent` itself fails',
      'Never plan to look things up after a timeout',
      'business wording',
      'when the asker follows up, add them in the new reply',
    ]) {
      expect(INTENT_TRIAGE_GUIDANCE).toContain(required)
      expect(intentTriageGuidanceCoversRequiredPoints(INTENT_TRIAGE_GUIDANCE.replace(required, '')), required).toBe(false)
    }
  })
})
