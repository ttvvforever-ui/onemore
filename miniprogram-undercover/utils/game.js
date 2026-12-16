'use strict'

const { pickPair } = require('./words')

// One undercover for every table size (3–6). Civilians share a word.
// Undercover wins when alive civilians <= alive undercover (1 vs 1).
// A tie for the most votes is revoted once, and only among those leaders.
// A second tie eliminates nobody.

const COLORS = ['#e8b86d', '#ef7d6b', '#7eb6ff', '#8ee0c8', '#d7a4ff', '#f3e38a']
const MAX_DESC = 40

const state = {
  players: [],
  playerCount: 0,
  civilianWord: '',
  undercoverWord: '',
  round: 0,
  describeOrder: [],
  describeCursor: 0,
  descriptions: [],
  voteOrder: [],
  voteCursor: 0,
  votes: [],
  isRevote: false,
  tieCandidateIds: [],
  lastResult: null,
  winner: null,
  started: false,
  dealt: false,
  replay: null
}

function resetGame() {
  state.players = []
  state.playerCount = 0
  state.civilianWord = ''
  state.undercoverWord = ''
  state.round = 0
  state.describeOrder = []
  state.describeCursor = 0
  state.descriptions = []
  state.voteOrder = []
  state.voteCursor = 0
  state.votes = []
  state.isRevote = false
  state.tieCandidateIds = []
  state.lastResult = null
  state.winner = null
  state.started = false
  state.dealt = false
  state.replay = null
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function normalizeNames(rawNames) {
  const used = Object.create(null)
  return rawNames.map((raw, i) => {
    let name = String(raw == null ? '' : raw)
    name = name.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim()
    if (!name) name = '玩家' + (i + 1)
    if (name.length > 8) name = name.slice(0, 8)
    let unique = name
    let n = 2
    while (used[unique]) {
      const suffix = String(n)
      const room = 8 - suffix.length
      unique = name.slice(0, room > 0 ? room : 0) + suffix
      n += 1
    }
    used[unique] = true
    return unique
  })
}

function playerById(id) {
  for (let i = 0; i < state.players.length; i += 1) {
    if (state.players[i].id === id) return state.players[i]
  }
  return null
}

function alivePlayers() {
  return state.players.filter((p) => p.alive)
}

function brief(player) {
  return {
    id: player.id,
    name: player.name,
    seat: player.seat,
    alive: player.alive,
    color: COLORS[player.seat % COLORS.length]
  }
}

function computeWinner() {
  const alive = alivePlayers()
  let undercoverAlive = 0
  let civilianAlive = 0
  alive.forEach((p) => {
    if (p.role === 'undercover') undercoverAlive += 1
    else civilianAlive += 1
  })
  if (undercoverAlive === 0) return 'civilian'
  if (civilianAlive <= undercoverAlive) return 'undercover'
  return null
}

function rotatedAlive(offsetSeat) {
  const alive = alivePlayers()
  if (!alive.length) return []
  let startIdx = -1
  for (let i = 0; i < alive.length; i += 1) {
    if (alive[i].seat >= offsetSeat) {
      startIdx = i
      break
    }
  }
  if (startIdx < 0) startIdx = 0
  return alive.slice(startIdx).concat(alive.slice(0, startIdx))
}

function startRound() {
  state.round += 1
  const offset = (state.round - 1) % state.playerCount
  const order = rotatedAlive(offset)
  state.describeOrder = order.map((p) => p.id)
  state.describeCursor = 0
  state.descriptions = []
  state.votes = []
  state.voteOrder = []
  state.voteCursor = 0
  state.isRevote = false
  state.tieCandidateIds = []
  state.lastResult = null
}

function startGame(rawNames, rng) {
  if (!Array.isArray(rawNames)) {
    throw new Error('names')
  }
  const names = normalizeNames(rawNames)
  if (names.length < 3 || names.length > 6) {
    throw new Error('count')
  }
  const rand = typeof rng === 'function' ? rng : Math.random
  const pair = pickPair(rand)
  let roll = Number(rand())
  if (!(roll >= 0)) roll = 0
  if (roll >= 1) roll = 0.999999
  const undercoverAt = Math.floor(roll * names.length)
  const players = names.map((name, i) => ({
    id: 'p' + (i + 1),
    name,
    seat: i,
    role: i === undercoverAt ? 'undercover' : 'civilian',
    word: i === undercoverAt ? pair.undercover : pair.civilian,
    alive: true
  }))

  state.players = players
  state.playerCount = players.length
  state.civilianWord = pair.civilian
  state.undercoverWord = pair.undercover
  state.winner = null
  state.lastResult = null
  state.dealt = false
  state.started = true
  state.replay = { count: names.length, names: names.slice() }
  state.round = 0
  startRound()
}

function isStarted() {
  return state.started
}

function isDealt() {
  return state.dealt
}

function markDealt() {
  if (!state.started) return
  state.dealt = true
}

function getPlayerCount() {
  return state.players.length
}

function getReplaySetup() {
  if (!state.replay) return null
  return {
    count: state.replay.count,
    names: state.replay.names.slice()
  }
}

function getBriefs() {
  return state.players.map(brief)
}

function getDealBrief(index) {
  const player = state.players[index]
  if (!player) return null
  const view = brief(player)
  view.word = player.word
  view.total = state.players.length
  view.index = index
  return view
}

function isDescribeComplete() {
  return state.describeOrder.length > 0 && state.describeCursor >= state.describeOrder.length
}

function describeView(entry) {
  const player = playerById(entry.playerId)
  return {
    id: entry.playerId,
    name: player ? player.name : '',
    color: player ? COLORS[player.seat % COLORS.length] : COLORS[0],
    text: entry.text,
    spoken: entry.spoken
  }
}

function getDescribeState() {
  const done = isDescribeComplete()
  const player = done ? null : playerById(state.describeOrder[state.describeCursor])
  return {
    round: state.round,
    step: done ? state.describeOrder.length : state.describeCursor + 1,
    total: state.describeOrder.length,
    player: player ? brief(player) : null,
    previous: state.descriptions.map(describeView),
    alive: alivePlayers().map(brief),
    done
  }
}

function submitDescription(text) {
  if (!state.started || isDescribeComplete()) {
    return { done: isDescribeComplete(), error: isDescribeComplete() ? '' : 'idle' }
  }
  const raw = String(text == null ? '' : text).trim().slice(0, MAX_DESC)
  const player = playerById(state.describeOrder[state.describeCursor])
  state.descriptions.push({
    playerId: player.id,
    text: raw,
    spoken: raw.length === 0
  })
  state.describeCursor += 1
  return { done: isDescribeComplete(), error: '' }
}

function beginVoting(isRevote, leaderIds) {
  if (!isDescribeComplete()) {
    throw new Error('describe')
  }
  state.isRevote = !!isRevote
  state.tieCandidateIds = state.isRevote && Array.isArray(leaderIds) ? leaderIds.slice() : []
  state.votes = []
  state.voteCursor = 0
  state.voteOrder = state.describeOrder.filter((id) => {
    const player = playerById(id)
    return player && player.alive
  })
}

function candidatesFor(voterId) {
  let pool = alivePlayers()
  if (state.isRevote) {
    const allow = Object.create(null)
    state.tieCandidateIds.forEach((id) => {
      allow[id] = true
    })
    pool = pool.filter((p) => allow[p.id])
  }
  return pool.filter((p) => p.id !== voterId)
}

function voteDescriptions() {
  return state.descriptions.map(describeView)
}

function getVoteState() {
  const done = state.voteOrder.length > 0 && state.voteCursor >= state.voteOrder.length
  const voter = done ? null : playerById(state.voteOrder[state.voteCursor])
  return {
    round: state.round,
    isRevote: state.isRevote,
    step: done ? state.voteOrder.length : state.voteCursor + 1,
    total: state.voteOrder.length,
    voter: voter ? brief(voter) : null,
    candidates: voter ? candidatesFor(voter.id).map(brief) : [],
    descriptions: voteDescriptions(),
    alive: alivePlayers().map(brief),
    done
  }
}

function castVote(targetId) {
  if (!state.voteOrder.length || state.voteCursor >= state.voteOrder.length) {
    return { done: state.voteCursor >= state.voteOrder.length, error: 'idle' }
  }
  const voterId = state.voteOrder[state.voteCursor]
  const allowed = candidatesFor(voterId)
  let match = false
  for (let i = 0; i < allowed.length; i += 1) {
    if (allowed[i].id === targetId) match = true
  }
  if (!match) {
    return { done: false, error: 'invalid' }
  }
  state.votes.push({ voterId, targetId })
  state.voteCursor += 1
  return { done: state.voteCursor >= state.voteOrder.length, error: '' }
}

function buildTally() {
  const counts = Object.create(null)
  state.votes.forEach((vote) => {
    counts[vote.targetId] = (counts[vote.targetId] || 0) + 1
  })
  let max = 0
  Object.keys(counts).forEach((id) => {
    if (counts[id] > max) max = counts[id]
  })
  const tally = alivePlayers().map((p) => ({
    id: p.id,
    name: p.name,
    color: COLORS[p.seat % COLORS.length],
    votes: counts[p.id] || 0,
    out: false
  }))
  tally.sort((a, b) => {
    if (b.votes !== a.votes) return b.votes - a.votes
    return a.id < b.id ? -1 : 1
  })
  const leaders = max > 0 ? tally.filter((row) => row.votes === max) : []
  return { tally, leaders, max }
}

function resolveVotes() {
  if (!state.voteOrder.length || state.voteCursor < state.voteOrder.length) {
    throw new Error('votes')
  }
  const built = buildTally()
  const wasRevote = state.isRevote
  let result
  if (built.leaders.length === 1) {
    const chosen = playerById(built.leaders[0].id)
    chosen.alive = false
    built.tally.forEach((row) => {
      row.out = row.id === chosen.id
    })
    state.winner = computeWinner()
    result = {
      type: 'eliminate',
      round: state.round,
      wasRevote,
      player: {
        id: chosen.id,
        name: chosen.name,
        role: chosen.role,
        color: COLORS[chosen.seat % COLORS.length]
      },
      tally: built.tally,
      leaders: built.leaders.map((row) => ({ id: row.id, name: row.name })),
      winner: state.winner
    }
  } else if (!wasRevote && built.leaders.length > 1) {
    result = {
      type: 'revote',
      round: state.round,
      wasRevote: false,
      player: null,
      tally: built.tally,
      leaders: built.leaders.map((row) => ({ id: row.id, name: row.name })),
      winner: null
    }
    state.winner = null
  } else {
    result = {
      type: 'tie',
      round: state.round,
      wasRevote: true,
      player: null,
      tally: built.tally,
      leaders: built.leaders.map((row) => ({ id: row.id, name: row.name })),
      winner: null
    }
    state.winner = null
  }
  state.lastResult = clone(result)
  return clone(result)
}

function getLastResult() {
  if (!state.lastResult) return null
  return clone(state.lastResult)
}

function getWinner() {
  return state.winner
}

function beginNextRound() {
  if (!state.started || !state.dealt) return false
  if (state.winner) return false
  const pending = computeWinner()
  if (pending) {
    state.winner = pending
    return false
  }
  if (alivePlayers().length < 3) {
    state.winner = computeWinner() || 'undercover'
    return false
  }
  startRound()
  return true
}

function getRoster() {
  return state.players.map((p) => ({
    id: p.id,
    name: p.name,
    seat: p.seat,
    alive: p.alive,
    color: COLORS[p.seat % COLORS.length],
    role: p.role,
    word: p.word
  }))
}

function getGameOver() {
  if (!state.winner) return null
  return {
    winner: state.winner,
    civilianWord: state.civilianWord,
    undercoverWord: state.undercoverWord,
    round: state.round,
    players: getRoster()
  }
}

module.exports = {
  resetGame,
  startGame,
  normalizeNames,
  isStarted,
  isDealt,
  markDealt,
  getPlayerCount,
  getReplaySetup,
  getBriefs,
  getDealBrief,
  getDescribeState,
  submitDescription,
  isDescribeComplete,
  beginVoting,
  getVoteState,
  castVote,
  resolveVotes,
  getLastResult,
  getWinner,
  beginNextRound,
  getRoster,
  getGameOver
}
