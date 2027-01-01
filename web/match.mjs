import { models, maps, settings, dungeonPlan } from './settings.mjs'
export const maxFfaBots = 7
export const faces = {
  Azusa: ['azusa', '07', '03/08'],
  Saori: ['saori', 'S2_01', 'S2_12'],
  Hina: ['hina', '19/16/12', '17/10'],
  'Neru (School Uniform)': ['CH0280', '17/04', '10/12'],
  Mika: ['J_CH0069', '22/04/11', '10'],
  'Hoshino (Battle)': ['CH0258', '25/22/28', '19'],
  Miyako: ['miyako', '09', '07'],
  Aru: ['aru', '02/04', '08/11'],
  'Rio (Battle)': ['CH0331', '03/08', '07'],
  'Arisu (Battle)': ['CH0334', '03/05', '07'],
}
export { maps }
export const modes = {
  duel: '训练 / 单挑',
  watch: 'AI vs AI',
  ffa: '自由混战',
  '2v2': '阵营对战 2v2',
  '3v3': '阵营对战 3v3',
  dungeon: '副本挑战',
}

function pick(pool, previous) {
  const choices = pool.length > 1 ? pool.filter((m) => m !== previous) : pool
  return choices[Math.floor(Math.random() * choices.length)]
}

const defaultsDungeon = dungeonPlan(settings().dungeon)
export function drawRound(params, previous = {}, plan = defaultsDungeon) {
  const map = params.get('map')
  const mapId =
    map === 'random'
      ? pick(Object.keys(maps), previous.mapId)
      : Object.hasOwn(maps, map)
        ? map
        : 'roof'
  const mode = params.get('mode')
  const player = models.includes(params.get('student')) ? params.get('student') : models[0]
  const defaults = models.filter((m) => m !== player)
  const valid = (m) => m === 'random' || models.includes(m)
  const ai = params.get('ai')
  let slots = []
  if (mode === 'dungeon') {
    if (params.get('party') === 'squad')
      for (const key of ['ally1', 'ally2']) {
        const value = params.get(key)
        slots.push(valid(value) ? value : 'random')
      }
    slots.push(...plan.waves.flat())
  } else if (mode === 'watch')
    slots = [params.get('student') === 'random' ? 'random' : player, valid(ai) ? ai : defaults[0]]
  else if (mode === '2v2' || mode === '3v3') {
    const n = Number(mode[0])
    for (let i = 0; i < 2 * n - 1; i++) {
      const value = params.get(i < n - 1 ? 'ally' + (i + 1) : 'enemy' + (i - n + 2))
      slots.push(valid(value) ? value : defaults[i])
    }
  } else if (mode === 'ffa') {
    for (const m of params.getAll('bot')) {
      if (valid(m) && (m === 'random' || !slots.includes(m))) slots.push(m)
      if (slots.length === maxFfaBots) break
    }
    if (slots.length < 2) slots = defaults.slice(0, 3)
  } else if (valid(ai)) slots = [ai]

  const pool = mode === 'ffa' ? models.filter((m) => !slots.includes(m)) : models
  const botModels = slots.map((value, i) => {
    if (value !== 'random') return value
    const model = pick(pool, previous.botModels?.[i])
    if (mode === 'ffa') pool.splice(pool.indexOf(model), 1)
    return model
  })
  return { mapId: mode === 'dungeon' ? plan.mapId : mapId, botModels }
}
