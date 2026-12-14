import { expect, mock, test } from 'claude-code/testing'

import { isKareaWrite, kareaAction, meetingLabel, parseMeetings, pickMeeting } from './rules'

const LIST = [
  'Meetings (6):',
  '- 2026-10-08 12:00 - ACME : Portal Refinement Call [Acme] (id: aaaaaaaa-0000-4000-8000-000000000001)',
  '- 2026-10-08 13:00 - ACME : Portal Daily Scrum/ Demo session [Acme] (id: aaaaaaaa-0000-4000-8000-000000000002)',
  '- 2026-10-09 12:15 - Dentist @ City Clinic (id: aaaaaaaa-0000-4000-8000-000000000003)',
  '- 2026-10-09 13:00 - ACME : Portal Daily Scrum/ Demo session [Acme] (id: aaaaaaaa-0000-4000-8000-000000000004)',
  '- 2026-10-12 13:00 - ACME : Portal Daily Scrum/ Demo session [Acme] (id: aaaaaaaa-0000-4000-8000-000000000005)',
  '- 2026-10-09 13:00 - Team Daily [Internal] (id: aaaaaaaa-0000-4000-8000-000000000006)',
].join('\n')

const at = (day: number, hour: number, minute = 0) => new Date(2026, 9, day, hour, minute).getTime()

test('reads Karea meeting lines', async () => {
  const meetings = parseMeetings(LIST)
  expect(meetings).toHaveLength(6)
  expect(meetings[0]).toEqual({
    id: 'aaaaaaaa-0000-4000-8000-000000000001',
    startAt: Date.UTC(2026, 9, 8, 12, 0),
    when: '2026-10-08 12:00',
    title: 'ACME : Portal Refinement Call',
    project: 'Acme',
  })
  expect(meetings.find(m => m.title.startsWith('Dentist'))?.project).toBe('')
  expect(parseMeetings('- 2026-10-20 11:00 - JJJQ : Daily [JnJ] (id: aaaaaaaa-0000-4000-8000-000000000009) - 1 open question(s)')).toHaveLength(1)
})

test('links to the earliest occurrence of the named meeting not yet ended, in the question project only', async () => {
  const meetings = parseMeetings(LIST)
  const daily = 'Daily Scrum'
  expect(pickMeeting(meetings, daily, 'Acme')?.id).toBe('aaaaaaaa-0000-4000-8000-000000000002')
  expect(pickMeeting(meetings.filter(m => m.id !== 'aaaaaaaa-0000-4000-8000-000000000002'), daily, 'Acme')?.id).toBe('aaaaaaaa-0000-4000-8000-000000000004')
  expect(pickMeeting(meetings, 'daily', 'Internal')?.id).toBe('aaaaaaaa-0000-4000-8000-000000000006')
  expect(pickMeeting(meetings, daily, 'Harrier')).toBe(undefined)
  expect(pickMeeting(meetings, daily, '')?.id).toBe('aaaaaaaa-0000-4000-8000-000000000002')
  expect(pickMeeting(meetings, '', 'Acme')).toBe(undefined)
  expect(pickMeeting(meetings, 'standup', 'Acme')).toBe(undefined)
})

function server(links: { meetingId: string; questionId: string }[]) {
  return ($: unknown, e: unknown) => {
    const { tool, args } = e as { tool: string; args: { action: string; params: Record<string, string> } }
    if (args.action === 'karea_list_meetings') return { value: { content: [{ type: 'text', text: LIST }], isError: false } } as never
    if (tool === 'karea_meetings_write' && args.action === 'karea_link_question_to_meeting') {
      links.push({ meetingId: args.params.meetingId ?? '', questionId: args.params.questionId ?? '' })
      return { value: { content: [{ type: 'text', text: 'Linked.' }], isError: false } } as never
    }
    return { value: { content: [{ type: 'text', text: '' }], isError: false } } as never
  }
}

const CREATED = 'Question created: "Will UAT be refreshed?"\nShort ID: ACQ40\nID: 0f0e0d0c-1111-2222-3333-444455556666\nLink: https://karea.app/dashboard/questions'
const CREATE = {
  tool: 'mcp__karea__karea_meetings_write',
  action: 'karea_create_question',
  params: { question: 'Will UAT be refreshed?', projectId: 'Acme', taskIds: ['AC22'] },
}

test('with a meeting set, a new question is linked to its earliest occurrence not ended, and Claude hears of it', { options: { questionMeeting: 'Daily Scrum' } }, async ($, on) => {
  mock.clock(on, { now: at(8, 13, 5) })
  const links: { meetingId: string; questionId: string }[] = []
  on('mcp.call', server(links))
  on('prompt.submit', ($, e) => e as never)
  on('tool.call', () => ({ result: '', text: CREATED }) as never)
  await $.prompt.submit({ text: 'raise an open question on the UAT refresh', origin: { kind: 'composer' } } as never)
  const ran = (await $.tool.call(CREATE as never)) as { context?: string[] }
  expect(links).toEqual([{ meetingId: 'aaaaaaaa-0000-4000-8000-000000000002', questionId: '0f0e0d0c-1111-2222-3333-444455556666' }])
  expect(ran.context?.join(' ')).toContain('was linked to the meeting')
})

test('a typed answer to the meeting question is passed on to Claude, nothing linked (KA991)', async ($, on) => {
  mock.clock(on, { now: at(8, 9) })
  const links: { meetingId: string; questionId: string }[] = []
  on('mcp.call', server(links))
  on('tool.call', ($, e) => {
    if ((e as unknown as { tool: string }).tool === 'AskUserQuestion') {
      const input = e as unknown as { questions: { question: string }[] }
      return { result: { answers: { [input.questions[0]?.question ?? '']: "link it to today's daily" } }, text: '' } as never
    }
    return { result: '', text: CREATED } as never
  })
  const ran = (await $.tool.call(CREATE as never)) as { context?: string[] }
  expect(links).toEqual([])
  expect(ran.context?.join(' ')).toContain(`with: "link it to today's daily"`)
})

test("with 'none', nothing is linked and nobody is asked", { options: { questionMeeting: 'none' } }, async ($, on) => {
  mock.clock(on, { now: at(8, 9) })
  const links: { meetingId: string; questionId: string }[] = []
  on('mcp.call', server(links))
  on('tool.call', () => ({ result: '', text: CREATED }) as never)
  await $.tool.call(CREATE as never)
  expect(links).toEqual([])
})

test('with no setting, the user is asked and the chosen meeting is linked', async ($, on) => {
  mock.clock(on, { now: at(8, 9) })
  const links: { meetingId: string; questionId: string }[] = []
  let asked = ''
  let offered: string[] = []
  on('mcp.call', server(links))
  on('tool.call', ($, e) => {
    if ((e as unknown as { tool: string }).tool === 'AskUserQuestion') {
      const input = e as unknown as { questions: { question: string; options: { label: string }[] }[] }
      asked = input.questions[0]?.question ?? ''
      offered = input.questions[0]?.options.map(o => o.label) ?? []
      return { result: { answers: { [asked]: offered[1] } }, text: '' } as never
    }
    return { result: '', text: CREATED } as never
  })
  await $.tool.call(CREATE as never)
  expect(asked).toBe('Claude wants to create this open question:\n"Will UAT be refreshed?"\nLink it to a meeting, or keep it attached only to the task?')
  expect(offered.slice(-2)).toEqual(['No meeting, task only', "Don't create it"])
  expect(links).toEqual([{ meetingId: 'aaaaaaaa-0000-4000-8000-000000000002', questionId: '0f0e0d0c-1111-2222-3333-444455556666' }])
})

test('if the mod cannot link the question itself, Claude is told exactly how to link it', { options: { questionMeeting: 'Daily Scrum' } }, async ($, on) => {
  mock.clock(on, { now: at(8, 13, 5) })
  on('mcp.call', ($, e) => {
    const { args } = e as unknown as { args: { action: string } }
    if (args.action === 'karea_list_meetings') return { value: { content: [{ type: 'text', text: LIST }], isError: false } } as never
    return { value: { content: [{ type: 'text', text: 'Permission denied by auto mode' }], isError: true } } as never
  })
  on('prompt.submit', ($, e) => e as never)
  on('tool.call', () => ({ result: '', text: CREATED }) as never)
  await $.prompt.submit({ text: 'raise an open question on the UAT refresh', origin: { kind: 'composer' } } as never)
  const ran = (await $.tool.call(CREATE as never)) as { context?: string[] }
  expect(ran.context?.join(' ')).toContain('call karea_link_question_to_meeting with meetingId aaaaaaaa-0000-4000-8000-000000000002 and questionId 0f0e0d0c-1111-2222-3333-444455556666')
})

type Asked = { question: string; options: string[] }
function asker(answer: (q: Asked) => string, seen: Asked[], created: string[]) {
  return ($: unknown, e: unknown) => {
    const ev = e as { tool: string; questions?: { question: string; options: { label: string }[] }[] }
    if (ev.tool === 'AskUserQuestion') {
      const q = { question: ev.questions?.[0]?.question ?? '', options: ev.questions?.[0]?.options.map(o => o.label) ?? [] }
      seen.push(q)
      return { result: { answers: { [q.question]: answer(q) } }, text: '' } as never
    }
    created.push(ev.tool)
    return { result: '', text: CREATED } as never
  }
}

test("KA1106: Don't create it refuses the call: the question is not created and Claude is told", async ($, on) => {
  mock.clock(on, { now: at(8, 9) })
  const links: { meetingId: string; questionId: string }[] = []
  const seen: Asked[] = []
  const created: string[] = []
  on('mcp.call', server(links))
  on('tool.call', asker(() => "Don't create it", seen, created))
  const ran = (await $.tool.call(CREATE as never)) as { deny?: string }
  expect(seen[0]?.question).toContain('"Will UAT be refreshed?"')
  expect(created).toEqual([])
  expect(links).toEqual([])
  expect(ran.deny).toContain('chose not to create this open question')
})

test('KA1106: with a meeting set, Claude still needs a yes, and the prompt shows the question', { options: { questionMeeting: 'Daily Scrum' } }, async ($, on) => {
  mock.clock(on, { now: at(8, 13, 5) })
  const links: { meetingId: string; questionId: string }[] = []
  const seen: Asked[] = []
  const created: string[] = []
  on('mcp.call', server(links))
  on('tool.call', asker(() => "Don't create it", seen, created))
  const ran = (await $.tool.call(CREATE as never)) as { deny?: string }
  expect(seen[0]).toEqual({ question: 'Claude wants to create this open question:\n"Will UAT be refreshed?"\nCreate it?', options: ['Create it', "Don't create it"] })
  expect(created).toEqual([])
  expect(ran.deny).toBeDefined()
})

test("KA1106: with 'none', a yes creates it and nothing is linked", { options: { questionMeeting: 'none' } }, async ($, on) => {
  mock.clock(on, { now: at(8, 9) })
  const links: { meetingId: string; questionId: string }[] = []
  const seen: Asked[] = []
  const created: string[] = []
  on('mcp.call', server(links))
  on('tool.call', asker(() => 'Create it', seen, created))
  await $.tool.call(CREATE as never)
  expect(seen).toHaveLength(1)
  expect(created).toEqual(['mcp__karea__karea_meetings_write'])
  expect(links).toEqual([])
})

test('KA1106: a question the user asked for is not confirmed; the meeting prompt still shows it', async ($, on) => {
  mock.clock(on, { now: at(8, 9) })
  const links: { meetingId: string; questionId: string }[] = []
  const seen: Asked[] = []
  const created: string[] = []
  on('mcp.call', server(links))
  on('prompt.submit', ($, e) => e as never)
  on('tool.call', asker(q => q.options[0] ?? '', seen, created))
  await $.prompt.submit({ text: 'create an open question about the UAT refresh', origin: { kind: 'composer' } } as never)
  await $.tool.call(CREATE as never)
  expect(seen).toHaveLength(1)
  expect(seen[0]?.question).toBe('I\'m about to create this open question:\n"Will UAT be refreshed?"\nLink it to a meeting, or keep it attached only to the task?')
  expect(seen[0]?.options).not.toContain("Don't create it")
  expect(seen[0]?.options).toHaveLength(4)
  expect(created).toEqual(['mcp__karea__karea_meetings_write'])
  expect(links).toHaveLength(1)
})

test("KA1106: an asked-for question with 'none' goes straight through, nobody is asked", { options: { questionMeeting: 'none' } }, async ($, on) => {
  mock.clock(on, { now: at(8, 9) })
  const seen: Asked[] = []
  const created: string[] = []
  on('mcp.call', server([]))
  on('prompt.submit', ($, e) => e as never)
  on('tool.call', asker(() => "Don't create it", seen, created))
  await $.prompt.submit({ text: 'please add a question for the team on whether UAT gets refreshed', origin: { kind: 'composer' } } as never)
  await $.tool.call(CREATE as never)
  expect(seen).toEqual([])
  expect(created).toEqual(['mcp__karea__karea_meetings_write'])
})

test('KA1106: a dismissed meeting prompt is not a yes: the question is held back and Claude asks in chat', async ($, on) => {
  mock.clock(on, { now: at(8, 9) })
  const seen: Asked[] = []
  const created: string[] = []
  on('mcp.call', server([]))
  on('tool.call', asker(() => '', seen, created))
  const ran = (await $.tool.call(CREATE as never)) as { deny?: string }
  expect(seen).toHaveLength(1)
  expect(created).toEqual([])
  expect(ran.deny).toContain('did not confirm this open question')
})

test("KA1106: with 'none', a dismissed prompt holds it back; a yes in chat then creates it without asking again", { options: { questionMeeting: 'none' } }, async ($, on) => {
  mock.clock(on, { now: at(8, 9) })
  const seen: Asked[] = []
  const created: string[] = []
  on('mcp.call', server([]))
  on('prompt.submit', ($, e) => e as never)
  on('tool.call', asker(() => '', seen, created))
  await $.prompt.submit({ text: 'fix the login bug', origin: { kind: 'composer' } } as never)
  const first = (await $.tool.call(CREATE as never)) as { deny?: string }
  expect(first.deny).toContain('did not confirm')
  expect(created).toEqual([])
  await $.prompt.submit({ text: 'yes, create it', origin: { kind: 'composer' } } as never)
  await $.tool.call(CREATE as never)
  expect(seen).toHaveLength(1)
  expect(created).toEqual(['mcp__karea__karea_meetings_write'])
})

test('KA1106: a plain yes with nothing held back still needs the prompt', { options: { questionMeeting: 'none' } }, async ($, on) => {
  mock.clock(on, { now: at(8, 9) })
  const seen: Asked[] = []
  const created: string[] = []
  on('mcp.call', server([]))
  on('prompt.submit', ($, e) => e as never)
  on('tool.call', asker(() => "Don't create it", seen, created))
  await $.prompt.submit({ text: 'yes', origin: { kind: 'composer' } } as never)
  await $.tool.call(CREATE as never)
  expect(seen).toHaveLength(1)
  expect(created).toEqual([])
})

test('claude -p / SDK: a question the prompt asked for is created though no prompt can be shown (KA1106)', { options: { questionMeeting: 'none' } }, async ($, on) => {
  mock.clock(on, { now: at(8, 9) })
  on('mcp.call', server([]))
  on('prompt.submit', ($, e) => e as never)
  on('tool.call', ($, e) => ((e as unknown as { tool: string }).tool === 'AskUserQuestion' ? ({ result: {}, text: '' } as never) : ({ result: '', text: CREATED } as never)))
  await $.prompt.submit({ text: 'create an open question about the UAT refresh', origin: { kind: 'sdk' } } as never)
  const ran = (await $.tool.call(CREATE as never)) as { deny?: string }
  expect(ran.deny).toBeUndefined()
})

test('claude -p / SDK: a question nobody asked for is still held back', { options: { questionMeeting: 'none' } }, async ($, on) => {
  mock.clock(on, { now: at(8, 9) })
  on('mcp.call', server([]))
  on('prompt.submit', ($, e) => e as never)
  on('tool.call', ($, e) => ((e as unknown as { tool: string }).tool === 'AskUserQuestion' ? ({ result: {}, text: '' } as never) : ({ result: '', text: CREATED } as never)))
  await $.prompt.submit({ text: 'fix the login bug', origin: { kind: 'sdk' } } as never)
  const ran = (await $.tool.call(CREATE as never)) as { deny?: string }
  expect(ran.deny).toContain('did not confirm')
})

test('KA1226: reads the lines the server writes now, with the time zone and a location', async () => {
  const text = [
    'Meetings (3):',
    '- 2026-11-26 14:00 Europe/Madrid - JJJQ : Assisted Service Refinement Call [JnJ] (id: bbbbbbbb-0000-4000-8000-000000000001)',
    '- 2026-11-30 13:30 America/Argentina/Buenos_Aires - SFDC Deliver - Weekly Connect [JnJ] @ Room 4 (id: bbbbbbbb-0000-4000-8000-000000000002) - 2 open question(s)',
    '- 2026-12-01 09:00 UTC - Dentist (id: bbbbbbbb-0000-4000-8000-000000000003)',
  ].join('\n')
  const meetings = parseMeetings(text)
  expect(meetings).toHaveLength(3)
  // KA1280: the printed time is in the named zone: 14:00 in Madrid (winter, UTC+1) is 13:00 UTC.
  expect(meetings[0]).toEqual({ id: 'bbbbbbbb-0000-4000-8000-000000000001', startAt: Date.UTC(2026, 10, 26, 13, 0), when: '2026-11-26 14:00', title: 'JJJQ : Assisted Service Refinement Call', project: 'JnJ' })
  expect(meetings[1]).toEqual({ id: 'bbbbbbbb-0000-4000-8000-000000000002', startAt: Date.UTC(2026, 10, 30, 16, 30), when: '2026-11-30 13:30', title: 'SFDC Deliver - Weekly Connect', project: 'JnJ' })
  expect(meetings[2]?.startAt).toBe(Date.UTC(2026, 11, 1, 9, 0))
  expect(meetings[2]?.title).toBe('Dentist')
  expect(pickMeeting(meetings, 'weekly connect', 'JnJ')?.id).toBe('bbbbbbbb-0000-4000-8000-000000000002')
})

test('KA1226: karea_help about karea_create_question is a read, not a question create', async () => {
  const input = { action: 'karea_create_question' }
  expect(kareaAction('mcp__karea__karea_help', input)).toBe('karea_help')
  expect(isKareaWrite('mcp__karea__karea_help', input)).toBe(false)
  expect(kareaAction('mcp__claude_ai_Karea__karea_help', input)).toBe('karea_help')
  expect(kareaAction('mcp__karea__karea_meetings_write', { action: 'karea_create_question', params: {} })).toBe('karea_create_question')
})

test('KA1280: the meeting offered shows the time Karea printed, not shifted by the computer zone', async () => {
  const meetings = parseMeetings([
    'Meetings (2):',
    '- 2026-12-14 15:00 Europe/Madrid - JJJQ : Assisted Service Daily Scrum/ Demo session [JnJ] (id: cccccccc-0000-4000-8000-000000000001)',
    '- 2026-07-14 15:00 Europe/Madrid - Summer Daily [JnJ] (id: cccccccc-0000-4000-8000-000000000002)',
  ].join('\n'))
  const winter = meetings.find(m => m.title.startsWith('JJJQ'))
  expect(winter?.startAt).toBe(Date.UTC(2026, 11, 14, 14, 0))
  expect(meetingLabel(winter!)).toContain('14 Dec 15:00)')
  expect(meetingLabel(winter!)).not.toContain('16:00')
  const summer = meetings.find(m => m.title.startsWith('Summer'))
  expect(summer?.startAt).toBe(Date.UTC(2026, 6, 14, 13, 0))
  expect(meetingLabel(summer!)).toContain('15:00')
})
