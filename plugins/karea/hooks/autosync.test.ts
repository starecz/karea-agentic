import { expect, mock, test } from 'claude-code/testing'

function shell(command: string) {
  const stdout = /commit/.test(command) ? '[main 3c3b8de] x\n 1 file changed' : ''
  const stderr = /\bpush\b/.test(command) ? '   e1f182b..3c3b8de  main -> main' : ''
  return { result: { stdout, stderr, interrupted: false }, text: '' }
}

const T0 = Date.parse('2026-12-13T10:00:00Z')
const done = (turnId: string, agentId?: string) => ({ reason: 'answer', answer: 'Done.', text: '', turnId, ...(agentId ? { agentId } : {}) }) as never
const syncs = (sent: string[]) => sent.filter(t => t.startsWith('Update Karea task'))

test('KA1268: a turn that ends with a commit not on the task syncs it right away, once', async ($, on) => {
  mock.clock(on, { now: T0 })
  mock.env(on, { HOME: '/tmp' })
  on('tool.call', ($, e) => (e.tool === 'Bash' ? shell(e.command) : { result: '', text: '' }) as never)
  on('turn.complete', ($, e) => e as never)
  on('ui.log', () => ({ value: undefined }) as never)
  const sent: string[] = []
  on('prompt.submit', ($, e) => { sent.push((e as { text: string }).text); return e as never })

  await $.command.run({ command: 'ksync', args: 'pick KA9' } as never)
  await $.tool.call({ tool: 'Bash', command: 'git commit -m x && git push' })
  await $.turn.complete(done('t1'))
  expect(syncs(sent).length).toBe(1)
  expect(syncs(sent)[0]).toContain('Update Karea task KA9')

  // Claude answered the sync turn without writing: the same work is not asked again.
  await $.turn.complete(done('t2'))
  await $.turn.complete(done('t3'))
  expect(syncs(sent).length).toBe(1)
})

test('KA1268: the sync turn that writes to the task clears it; nothing more is sent', async ($, on) => {
  mock.clock(on, { now: T0 })
  mock.env(on, { HOME: '/tmp' })
  on('tool.call', ($, e) => (e.tool === 'Bash' ? shell(e.command) : { result: '', text: '' }) as never)
  on('turn.complete', ($, e) => e as never)
  on('ui.log', () => ({ value: undefined }) as never)
  const sent: string[] = []
  on('prompt.submit', ($, e) => { sent.push((e as { text: string }).text); return e as never })

  await $.command.run({ command: 'ksync', args: 'pick KA9' } as never)
  await $.tool.call({ tool: 'Bash', command: 'git push' })
  await $.turn.complete(done('t1'))
  await $.tool.call({ tool: 'mcp__karea__karea_notes_write', action: 'karea_set_context', params: { task: 'KA9', title: 'Plan', context: 'Pushed' } } as never)
  await $.turn.complete(done('t2'))
  const status = await $.command.run({ command: 'ksync', args: 'status' } as never)
  expect(status.text).toContain('Nothing waiting to be synced.')
  await $.turn.complete(done('t3'))
  expect(syncs(sent).length).toBe(1)
})

test('KA1268: a turn where Claude already wrote the work to the task, or a subagent turn, does not sync', async ($, on) => {
  mock.clock(on, { now: T0 })
  mock.env(on, { HOME: '/tmp' })
  on('tool.call', ($, e) => (e.tool === 'Bash' ? shell(e.command) : { result: '', text: '' }) as never)
  on('turn.complete', ($, e) => e as never)
  on('ui.log', () => ({ value: undefined }) as never)
  const sent: string[] = []
  on('prompt.submit', ($, e) => { sent.push((e as { text: string }).text); return e as never })

  await $.command.run({ command: 'ksync', args: 'pick KA9' } as never)
  await $.tool.call({ tool: 'Bash', command: 'git push' })
  await $.turn.complete(done('sub', 'agent-1'))
  expect(syncs(sent).length).toBe(0)
  await $.tool.call({ tool: 'mcp__karea__karea_notes_write', action: 'karea_add_note', params: { task: 'KA9', content: 'Pushed' } } as never)
  await $.turn.complete(done('t1'))
  expect(syncs(sent).length).toBe(0)
})

test('KA1268: file edits alone wait for the gap since the last sync, then sync without another prompt', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.env(on, { HOME: '/tmp' })
  on('session.cwd', () => ({ value: '/work/repo' }) as never)
  on('tool.call', ($, e) => (e.tool === 'Bash' ? shell(e.command) : { result: '', text: '' }) as never)
  on('turn.complete', ($, e) => e as never)
  on('ui.log', () => ({ value: undefined }) as never)
  const sent: string[] = []
  on('prompt.submit', ($, e) => { sent.push((e as { text: string }).text); return e as never })

  await $.command.run({ command: 'ksync', args: 'pick KA9' } as never)
  // A first sync, so the gap counts from it.
  await $.tool.call({ tool: 'mcp__karea__karea_notes_write', action: 'karea_set_context', params: { task: 'KA9', title: 'Plan', context: 'x' } } as never)
  await clock.advance(60_000)
  await $.tool.call({ tool: 'Edit', file_path: '/work/repo/src/a.ts', old_string: 'a', new_string: 'b' } as never)
  await $.turn.complete(done('t1'))
  expect(syncs(sent).length).toBe(0)

  await clock.advance(8 * 60_000)
  expect(syncs(sent).length).toBe(0)
  await clock.advance(60_000 + 1000)
  await clock.advance(10)
  expect(syncs(sent).length).toBe(1)
  expect(syncs(sent)[0]).toContain('edited src/a.ts')
})

test('KA1268: the first edits of a session (never synced) sync at the end of the turn', async ($, on) => {
  mock.clock(on, { now: T0 })
  mock.env(on, { HOME: '/tmp' })
  on('session.cwd', () => ({ value: '/work/repo' }) as never)
  on('tool.call', ($, e) => (e.tool === 'Bash' ? shell(e.command) : { result: '', text: '' }) as never)
  on('turn.complete', ($, e) => e as never)
  on('ui.log', () => ({ value: undefined }) as never)
  const sent: string[] = []
  on('prompt.submit', ($, e) => { sent.push((e as { text: string }).text); return e as never })

  await $.command.run({ command: 'ksync', args: 'pick KA9' } as never)
  await $.tool.call({ tool: 'Edit', file_path: '/work/repo/src/a.ts', old_string: 'a', new_string: 'b' } as never)
  await $.turn.complete(done('t1'))
  expect(syncs(sent).length).toBe(1)
})

test('KA1268: autoSync off: nothing is sent, the next prompt still tells Claude', { options: { autoSync: false } }, async ($, on) => {
  mock.clock(on, { now: T0 })
  mock.env(on, { HOME: '/tmp' })
  on('tool.call', ($, e) => (e.tool === 'Bash' ? shell(e.command) : { result: '', text: '' }) as never)
  on('turn.complete', ($, e) => e as never)
  on('ui.log', () => ({ value: undefined }) as never)
  const sent: string[] = []
  on('prompt.submit', ($, e) => { sent.push((e as { text: string }).text); return e as never })

  await $.command.run({ command: 'ksync', args: 'pick KA9' } as never)
  await $.tool.call({ tool: 'Bash', command: 'git push' })
  await $.turn.complete(done('t1'))
  expect(syncs(sent).length).toBe(0)
  const r = (await $.prompt.submit({ text: 'next', origin: { kind: 'composer' } } as never)) as unknown as { context?: string[] }
  expect((r.context ?? []).join('\n')).toContain('Unsynced on KA9')
})

test('KA1268: setting another task in progress makes it the active task; later work goes there', async ($, on) => {
  mock.clock(on, { now: T0 })
  mock.env(on, { HOME: '/tmp' })
  on('session.cwd', () => ({ value: '/work/repo' }) as never)
  on('tool.call', ($, e) => (e.tool === 'Bash' ? shell(e.command) : { result: '', text: '' }) as never)
  on('prompt.submit', ($, e) => e as never)

  await $.command.run({ command: 'ksync', args: 'pick KA9' } as never)
  await $.tool.call({ tool: 'mcp__karea__karea_tasks_write', action: 'karea_edit_task', params: { task: 'KA12', status: 'in_progress' } } as never)
  await $.tool.call({ tool: 'Edit', file_path: '/work/repo/src/b.ts', old_string: 'a', new_string: 'b' } as never)
  const status = await $.command.run({ command: 'ksync', args: 'status' } as never)
  expect(status.text).toMatch(/^KA12 /)
  expect(status.text).toContain('edited src/b.ts')
  const r = (await $.prompt.submit({ text: 'next', origin: { kind: 'composer' } } as never)) as unknown as { context?: string[] }
  expect((r.context ?? []).join('\n')).toContain('Unsynced on KA12')
  expect((r.context ?? []).join('\n')).not.toContain('Unsynced on KA9')
})

test('KA1268: other writes to another task (a note, a review status) leave the active task alone', async ($, on) => {
  mock.clock(on, { now: T0 })
  mock.env(on, { HOME: '/tmp' })
  on('tool.call', ($, e) => (e.tool === 'Bash' ? shell(e.command) : { result: '', text: '' }) as never)

  await $.command.run({ command: 'ksync', args: 'pick KA9' } as never)
  await $.tool.call({ tool: 'mcp__karea__karea_notes_write', action: 'karea_add_note', params: { task: 'KA12', content: 'x' } } as never)
  await $.tool.call({ tool: 'mcp__karea__karea_tasks_write', action: 'karea_edit_task', params: { task: 'KA13', status: 'review' } } as never)
  const status = await $.command.run({ command: 'ksync', args: 'status' } as never)
  expect(status.text).toMatch(/^KA9 /)
})

test('KA1268: a quiet commit and push count through Claude Code\'s own reading of the command', async ($, on) => {
  mock.clock(on, { now: T0 })
  mock.env(on, { HOME: '/tmp' })
  on('tool.call', ($, e) => (e.tool === 'Bash'
    ? { result: { stdout: '', stderr: '', interrupted: false, gitOperation: { commit: { sha: '107473f', kind: 'committed', branch: 'main' }, push: { branch: 'main' } } }, text: '' }
    : { result: '', text: '' }) as never)
  await $.command.run({ command: 'ksync', args: 'pick KA9' } as never)
  await $.tool.call({ tool: 'Bash', command: 'git commit -q -m x && git push -q' })
  const status = await $.command.run({ command: 'ksync', args: 'status' } as never)
  expect(status.text).toContain('Not synced yet: committed, pushed')
})


const verdict = (text: string) => ({ value: { isAnswered: true, text, usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } }) as never

async function judged($: never, on: never, text: string) {
  const engine = $ as any
  const hook = on as any
  const clock = mock.clock(hook, { now: T0 })
  mock.env(hook, { HOME: '/tmp' })
  hook('tool.call', (_: unknown, e: any) => (e.tool === 'Bash' ? shell(e.command) : { result: '', text: '' }) as never)
  hook('turn.complete', (_: unknown, e: unknown) => e as never)
  hook('ui.log', () => ({ value: undefined }) as never)
  const seen = { calls: 0, asked: [] as string[], sent: [] as string[] }
  hook('model.complete', (_: unknown, e: any) => { seen.calls += 1; seen.asked.push(e.prompt); return verdict(text) })
  hook('prompt.submit', (_: unknown, e: any) => { seen.sent.push(e.text); return e as never })
  await engine.command.run({ command: 'ksync', args: 'pick KA9' })
  const turn = async (id: string) => { await engine.turn.complete(done(id)); await clock.advance(10) }
  return { engine, clock, seen, turn }
}

test('KA1409: a result found by running commands is synced, and asked once', async ($, on) => {
  const { engine, seen, turn } = await judged($ as never, on as never, '{"progress": true, "what": "found the slow query"}')
  await engine.tool.call({ tool: 'Bash', command: 'grep -r slow src' })
  await turn('t1')
  expect(seen.calls).toBe(1)
  expect(syncs(seen.sent).length).toBe(1)
  expect(syncs(seen.sent)[0]).toContain('found the slow query')

  // Claude had nothing to write: the item is dropped, no loop, and the next one waits for the gap.
  await turn('t2')
  const status = await engine.command.run({ command: 'ksync', args: 'status' })
  expect(status.text).toContain('Nothing waiting to be synced.')
  await engine.tool.call({ tool: 'Bash', command: 'ls' })
  await turn('t3')
  expect(syncs(seen.sent).length).toBe(1)
})

test('KA1409: no progress asks nothing; a chat-only turn or one that wrote to Karea is not judged', async ($, on) => {
  const { engine, seen, turn } = await judged($ as never, on as never, '{"progress": false}')
  await turn('chat')
  expect(seen.calls).toBe(0)
  await engine.tool.call({ tool: 'Bash', command: 'ls' })
  await turn('t1')
  expect(seen.calls).toBe(1)
  await engine.tool.call({ tool: 'Bash', command: 'ls' })
  await engine.tool.call({ tool: 'mcp__karea__karea_notes_write', action: 'karea_add_note', params: { task: 'KA9', content: 'x' } })
  await turn('t2')
  expect(seen.calls).toBe(1)
  expect(syncs(seen.sent).length).toBe(0)
})

test('KA1409: an unreadable verdict asks nothing', async ($, on) => {
  const { engine, seen, turn } = await judged($ as never, on as never, 'sorry, no idea')
  await engine.tool.call({ tool: 'Bash', command: 'ls' })
  await turn('t1')
  expect(syncs(seen.sent).length).toBe(0)
})

const note = { tool: 'mcp__karea__karea_notes_write', action: 'karea_set_context', params: { task: 'KA9', title: 'Decisions', context: 'Use a queue' } }

test('KA1409: after a turn that wrote to Karea, a turn started by a finished background job is judged', async ($, on) => {
  const { engine, seen, turn } = await judged($ as never, on as never, '{"progress": true, "what": "test run was invalid"}')
  await engine.prompt.submit({ text: 'go', origin: { kind: 'composer' } })
  await engine.tool.call({ tool: 'Bash', command: 'npm test' })
  await engine.tool.call(note)
  await turn('t1')
  expect(seen.calls).toBe(0)

  await engine.prompt.submit({ text: 'job done', origin: { kind: 'task-notification' } })
  await engine.tool.call({ tool: 'Bash', command: 'pytest -q' })
  await turn('t2')
  expect(seen.calls).toBe(1)
  expect(seen.asked[0]).not.toContain('ALREADY RECORDED')
})

test('KA1409: a background job result counts as work even when Claude only reads it', async ($, on) => {
  const { engine, seen, turn } = await judged($ as never, on as never, '{"progress": true, "what": "import finished"}')
  await engine.prompt.submit({ text: 'job done', origin: { kind: 'task-notification' } })
  await engine.tool.call({ tool: 'Read', file_path: '/tmp/out.txt' })
  await turn('t1')
  expect(syncs(seen.sent).length).toBe(1)
})

test('KA1409: work after an early Karea write is judged against what was written', async ($, on) => {
  const { engine, seen, turn } = await judged($ as never, on as never, '{"progress": false}')
  await engine.tool.call(note)
  await engine.tool.call({ tool: 'WebSearch', query: 'x' })
  await turn('t1')
  expect(seen.calls).toBe(1)
  expect(seen.asked[0]).toContain('ALREADY RECORDED')
  expect(seen.asked[0]).toContain('Use a queue')
  await engine.tool.call({ tool: 'Bash', command: 'ls' })
  await turn('t2')
  expect(seen.asked[1]).not.toContain('Use a queue')
})

test('KA1409: reading Karea or files alone is not work', async ($, on) => {
  const { engine, seen, turn } = await judged($ as never, on as never, '{"progress": true, "what": "x"}')
  await engine.tool.call({ tool: 'mcp__karea__karea_read', action: 'karea_view_task', params: { task: 'KA9' } })
  await engine.tool.call({ tool: 'Read', file_path: '/tmp/a' })
  await turn('t1')
  expect(seen.calls).toBe(0)
})
