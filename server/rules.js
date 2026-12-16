'use strict'

const crypto = require('crypto')
const { pickPair } = require('./words')

// One undercover at every table size. Civilians share a word.
// Undercover wins when alive civilians <= alive undercover.
// A tie for the most votes is revoted once, only among those leaders.
// A second tie eliminates nobody.
// Each phone receives a view that contains only that player's word.

const COLORS = ['#e8b86d', '#ef7d6b', '#7eb6ff', '#8ee0c8', '#d7a4ff', '#f3e38a']
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const MAX_DESC = 40
const OFFLINE_MS = 45000

function createStore() {
  const rooms = new Map()
  const byToken = new Map()

  function bump(room) {
    room.version += 1
  }

  function fail(error) {
    return { ok: false, error: error }
  }

  function ok(room, player, token) {
    return {
      ok: true,
      token: token || player.token,
      state: view(room, player.id)
    }
  }

  function playerByToken(token) {
    if (!token) return null
    const hit = byToken.get(token)
    if (!hit) return null
    const room = rooms.get(hit.code)
    if (!room) return null
    const player = room.players.find((item) => item.id === hit.playerId)
    if (!player) return null
    return { room, player }
  }

  function uniqueName(room, raw) {
    let name = String(raw == null ? '' : raw)
    name = name.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim()
    if (!name) name = '玩家' + (room.players.length + 1)
    if (name.length > 8) name = name.slice(0, 8)
    const used = Object.create(null)
    room.players.forEach((item) => {
      used[item.name] = true
    })
    let unique = name
    let n = 2
    while (used[unique]) {
      const suffix = String(n)
      const roomWidth = 8 - suffix.length
      unique = name.slice(0, roomWidth > 0 ? roomWidth : 0) + suffix
      n += 1
    }
    return unique
  }

  function makeCode() {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const bytes = crypto.randomBytes(4)
      let code = ''
      for (let i = 0; i < 4; i += 1) code += ALPHABET[bytes[i] % ALPHABET.length]
      if (!rooms.has(code)) return code
    }
    return null
  }

  function addPlayer(room, name, isHost) {
    const player = {
      id: 'p' + room.nextId,
      token: crypto.randomBytes(18).toString('hex'),
      name: name,
      seat: room.players.length,
      isHost: isHost,
      alive: true,
      role: '',
      word: '',
      lastSeen: Date.now()
    }
    room.nextId += 1
    room.players.push(player)
    byToken.set(player.token, { code: room.code, playerId: player.id })
    return player
  }

  function create(rawName) {
    const code = makeCode()
    if (!code) return fail('建房间失败，请重试')
    const room = blankRoom(code)
    const player = addPlayer(room, uniqueName(room, rawName), true)
    rooms.set(code, room)
    bump(room)
    return ok(room, player)
  }

  function findRoom(code) {
    const key = String(code || '').trim().toUpperCase()
    if (!key) return null
    return rooms.get(key) || null
  }

  function join(code, rawName) {
    const room = findRoom(code)
    if (!room) return fail('没有这个房间')
    if (room.phase !== 'lobby') return fail('游戏已经开始')
    if (room.players.length >= 6) return fail('房间已满')
    const player = addPlayer(room, uniqueName(room, rawName), false)
    bump(room)
    return ok(room, player)
  }

  function resume(code, token) {
    const hit = playerByToken(token)
    if (!hit || hit.room.code !== String(code || '').trim().toUpperCase()) return fail('不在这个房间里')
    hit.player.lastSeen = Date.now()
    return ok(hit.room, hit.player)
  }

  function touch(code, token) {
    const hit = playerByToken(token)
    if (!hit || hit.room.code !== String(code || '').trim().toUpperCase()) return null
    hit.player.lastSeen = Date.now()
    return hit
  }

  function leave(code, token) {
    const hit = playerByToken(token)
    if (!hit || hit.room.code !== String(code || '').trim().toUpperCase()) return fail('不在这个房间里')
    if (hit.room.phase !== 'lobby') return fail('开局后不能退出')
    hit.room.players = hit.room.players.filter((item) => item.id !== hit.player.id)
    byToken.delete(hit.player.token)
    if (!hit.room.players.length) {
      rooms.delete(hit.room.code)
      return { ok: true, token: '', state: null }
    }
    if (!hit.room.players.some((item) => item.isHost)) hit.room.players[0].isHost = true
    hit.room.players.forEach((item, index) => {
      item.seat = index
    })
    bump(hit.room)
    return { ok: true, token: '', state: null }
  }

  function start(code, token, rng) {
    const hit = playerByToken(token)
    if (!hit || hit.room.code !== String(code || '').trim().toUpperCase()) return fail('不在这个房间里')
    const room = hit.room
    if (room.phase !== 'lobby') return fail('游戏已经开始')
    if (!hit.player.isHost) return fail('只有房主可以开始')
    if (room.players.length < 3 || room.players.length > 6) return fail('需要 3 到 6 人')
    const rand = typeof rng === 'function' ? rng : Math.random
    const pair = pickPair(rand)
    let roll = Number(rand())
    if (!(roll >= 0)) roll = 0
    if (roll >= 1) roll = 0.999999
    const undercoverAt = Math.floor(roll * room.players.length)
    room.players.forEach((player, index) => {
      player.alive = true
      player.role = index === undercoverAt ? 'undercover' : 'civilian'
      player.word = index === undercoverAt ? pair.undercover : pair.civilian
    })
    room.playerCount = room.players.length
    room.civilianWord = pair.civilian
    room.undercoverWord = pair.undercover
    room.winner = null
    room.lastResult = null
    room.round = 0
    beginRound(room)
    bump(room)
    return ok(room, hit.player)
  }

  function describe(code, token, text) {
    const hit = playerByToken(token)
    if (!hit || hit.room.code !== String(code || '').trim().toUpperCase()) return fail('不在这个房间里')
    const room = hit.room
    if (room.phase !== 'describe') return fail('现在不是描述')
    const currentId = room.describeOrder[room.describeCursor]
    if (hit.player.id !== currentId) return fail('还没轮到你')
    pushDescription(room, hit.player.id, text, false)
    finishDescribeIfNeeded(room)
    bump(room)
    return ok(room, hit.player)
  }

  function skipDescribe(code, token) {
    const hit = playerByToken(token)
    if (!hit || hit.room.code !== String(code || '').trim().toUpperCase()) return fail('不在这个房间里')
    const room = hit.room
    if (room.phase !== 'describe') return fail('现在不是描述')
    const current = playerById(room, room.describeOrder[room.describeCursor])
    if (!current) return fail('现在不是描述')
    if (current.id === hit.player.id) return fail('请直接描述')
    if (Date.now() - current.lastSeen < OFFLINE_MS) return fail('对方还在线')
    pushDescription(room, current.id, '', true)
    finishDescribeIfNeeded(room)
    bump(room)
    return ok(room, hit.player)
  }

  function vote(code, token, targetId) {
    const hit = playerByToken(token)
    if (!hit || hit.room.code !== String(code || '').trim().toUpperCase()) return fail('不在这个房间里')
    const room = hit.room
    if (room.phase !== 'vote') return fail('现在不是投票')
    if (!hit.player.alive) return fail('你已经出局')
    if (room.votes.some((item) => item.voterId === hit.player.id)) return fail('你已经投过了')
    if (room.abstained[hit.player.id]) return fail('你已经投过了')
    const allowed = candidatesFor(room, hit.player.id)
    if (!allowed.some((item) => item.id === targetId)) return fail('不能投这一位')
    room.votes.push({ voterId: hit.player.id, targetId: targetId })
    resolveIfComplete(room)
    bump(room)
    return ok(room, hit.player)
  }

  function skipVotes(code, token) {
    const hit = playerByToken(token)
    if (!hit || hit.room.code !== String(code || '').trim().toUpperCase()) return fail('不在这个房间里')
    const room = hit.room
    if (room.phase !== 'vote') return fail('现在不是投票')
    const now = Date.now()
    let skipped = 0
    alivePlayers(room).forEach((player) => {
      const voted = room.votes.some((item) => item.voterId === player.id)
      if (voted || room.abstained[player.id]) return
      if (now - player.lastSeen >= OFFLINE_MS) {
        room.abstained[player.id] = true
        skipped += 1
      }
    })
    if (!skipped) return fail('没有掉线的玩家')
    resolveIfComplete(room)
    bump(room)
    return ok(room, hit.player)
  }

  function revote(code, token) {
    const hit = playerByToken(token)
    if (!hit || hit.room.code !== String(code || '').trim().toUpperCase()) return fail('不在这个房间里')
    const room = hit.room
    if (room.phase !== 'revote_wait') return fail('现在不用再投')
    room.phase = 'vote'
    room.isRevote = true
    room.tieCandidateIds = (room.lastResult.leaders || []).map((item) => item.id)
    room.votes = []
    room.abstained = Object.create(null)
    bump(room)
    return ok(room, hit.player)
  }

  function continueGame(code, token) {
    const hit = playerByToken(token)
    if (!hit || hit.room.code !== String(code || '').trim().toUpperCase()) return fail('不在这个房间里')
    const room = hit.room
    if (room.phase !== 'result') return fail('现在不能继续')
    if (!hit.player.isHost) return fail('只有房主可以继续')
    if (room.winner || !beginNextRound(room)) {
      room.phase = 'gameover'
    }
    bump(room)
    return ok(room, hit.player)
  }

  function again(code, token) {
    const hit = playerByToken(token)
    if (!hit || hit.room.code !== String(code || '').trim().toUpperCase()) return fail('不在这个房间里')
    const room = hit.room
    if (room.phase !== 'gameover') return fail('这局还没结束')
    if (!hit.player.isHost) return fail('只有房主可以再来一局')
    room.players.forEach((player) => {
      player.alive = true
      player.role = ''
      player.word = ''
    })
    room.phase = 'lobby'
    room.winner = null
    room.lastResult = null
    room.round = 0
    room.civilianWord = ''
    room.undercoverWord = ''
    room.describeOrder = []
    room.describeCursor = 0
    room.descriptions = []
    room.votes = []
    room.abstained = Object.create(null)
    room.isRevote = false
    room.tieCandidateIds = []
    room.playerCount = 0
    bump(room)
    return ok(room, hit.player)
  }

  function snapshot(code, token) {
    const hit = playerByToken(token)
    if (!hit || hit.room.code !== String(code || '').trim().toUpperCase()) return fail('不在这个房间里')
    return ok(hit.room, hit.player)
  }

  return {
    create,
    join,
    resume,
    touch,
    leave,
    start,
    describe,
    skipDescribe,
    vote,
    skipVotes,
    revote,
    continueGame,
    again,
    snapshot,
    _rooms: rooms
  }
}

function blankRoom(code) {
  return {
    code,
    version: 0,
    nextId: 1,
    phase: 'lobby',
    players: [],
    playerCount: 0,
    civilianWord: '',
    undercoverWord: '',
    round: 0,
    describeOrder: [],
    describeCursor: 0,
    descriptions: [],
    votes: [],
    abstained: Object.create(null),
    isRevote: false,
    tieCandidateIds: [],
    lastResult: null,
    winner: null
  }
}

function playerById(room, id) {
  for (let i = 0; i < room.players.length; i += 1) {
    if (room.players[i].id === id) return room.players[i]
  }
  return null
}

function alivePlayers(room) {
  return room.players.filter((player) => player.alive)
}

function colorOf(player) {
  return COLORS[player.seat % COLORS.length]
}

function connected(player, now) {
  return now - player.lastSeen < OFFLINE_MS
}

function computeWinner(room) {
  const alive = alivePlayers(room)
  let undercoverAlive = 0
  let civilianAlive = 0
  alive.forEach((player) => {
    if (player.role === 'undercover') undercoverAlive += 1
    else civilianAlive += 1
  })
  if (undercoverAlive === 0) return 'civilian'
  if (civilianAlive <= undercoverAlive) return 'undercover'
  return null
}

function rotatedAlive(room, offsetSeat) {
  const alive = alivePlayers(room)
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

function beginRound(room) {
  room.round += 1
  const offset = (room.round - 1) % room.playerCount
  room.describeOrder = rotatedAlive(room, offset).map((player) => player.id)
  room.describeCursor = 0
  room.descriptions = []
  room.votes = []
  room.abstained = Object.create(null)
  room.isRevote = false
  room.tieCandidateIds = []
  room.lastResult = null
  room.phase = 'describe'
}

function beginNextRound(room) {
  if (room.winner) return false
  const pending = computeWinner(room)
  if (pending) {
    room.winner = pending
    return false
  }
  if (alivePlayers(room).length < 3) {
    room.winner = computeWinner(room) || 'undercover'
    return false
  }
  beginRound(room)
  return true
}

function pushDescription(room, playerId, text, skipped) {
  const raw = String(text == null ? '' : text).trim().slice(0, MAX_DESC)
  room.descriptions.push({
    playerId,
    text: skipped ? '' : raw,
    spoken: skipped || raw.length === 0,
    skipped: !!skipped
  })
  room.describeCursor += 1
}

function finishDescribeIfNeeded(room) {
  if (room.describeCursor < room.describeOrder.length) return
  room.phase = 'vote'
  room.votes = []
  room.abstained = Object.create(null)
  room.isRevote = false
  room.tieCandidateIds = []
}

function candidatesFor(room, voterId) {
  let pool = alivePlayers(room)
  if (room.isRevote) {
    const allow = Object.create(null)
    room.tieCandidateIds.forEach((id) => {
      allow[id] = true
    })
    pool = pool.filter((player) => allow[player.id])
  }
  return pool.filter((player) => player.id !== voterId)
}

function pendingVoters(room) {
  return alivePlayers(room).filter((player) => {
    if (room.abstained[player.id]) return false
    return !room.votes.some((item) => item.voterId === player.id)
  })
}

function resolveIfComplete(room) {
  if (room.phase !== 'vote') return
  if (pendingVoters(room).length) return
  if (!room.votes.length) {
    room.lastResult = {
      type: 'tie',
      round: room.round,
      wasRevote: true,
      player: null,
      tally: tallyOf(room).tally,
      leaders: [],
      winner: null
    }
    room.phase = 'result'
    room.winner = null
    return
  }
  const built = tallyOf(room)
  if (built.leaders.length === 1) {
    const chosen = playerById(room, built.leaders[0].id)
    chosen.alive = false
    built.tally.forEach((row) => {
      row.out = row.id === chosen.id
    })
    room.winner = computeWinner(room)
    room.lastResult = {
      type: 'eliminate',
      round: room.round,
      wasRevote: room.isRevote,
      player: {
        id: chosen.id,
        name: chosen.name,
        role: chosen.role,
        color: colorOf(chosen)
      },
      tally: built.tally,
      leaders: built.leaders.map((row) => ({ id: row.id, name: row.name })),
      winner: room.winner
    }
    room.phase = 'result'
    return
  }
  if (!room.isRevote && built.leaders.length > 1) {
    room.winner = null
    room.lastResult = {
      type: 'revote',
      round: room.round,
      wasRevote: false,
      player: null,
      tally: built.tally,
      leaders: built.leaders.map((row) => ({ id: row.id, name: row.name })),
      winner: null
    }
    room.phase = 'revote_wait'
    return
  }
  room.winner = null
  room.lastResult = {
    type: 'tie',
    round: room.round,
    wasRevote: true,
    player: null,
    tally: built.tally,
    leaders: built.leaders.map((row) => ({ id: row.id, name: row.name })),
    winner: null
  }
  room.phase = 'result'
}

function tallyOf(room) {
  const counts = Object.create(null)
  room.votes.forEach((vote) => {
    counts[vote.targetId] = (counts[vote.targetId] || 0) + 1
  })
  let max = 0
  Object.keys(counts).forEach((id) => {
    if (counts[id] > max) max = counts[id]
  })
  const tally = alivePlayers(room).map((player) => ({
    id: player.id,
    name: player.name,
    color: colorOf(player),
    votes: counts[player.id] || 0,
    out: false
  }))
  tally.sort((a, b) => {
    if (b.votes !== a.votes) return b.votes - a.votes
    return a.id < b.id ? -1 : 1
  })
  const leaders = max > 0 ? tally.filter((row) => row.votes === max) : []
  return { tally, leaders, max }
}

function describeRows(room) {
  return room.descriptions.map((entry) => {
    const player = playerById(room, entry.playerId)
    let text = entry.text
    if (entry.skipped) text = '掉线未描述'
    else if (entry.spoken) text = '口头描述'
    return {
      id: entry.playerId,
      name: player ? player.name : '',
      color: player ? colorOf(player) : COLORS[0],
      text,
      spoken: entry.spoken,
      skipped: !!entry.skipped
    }
  })
}

function publicPlayer(player, now, extra) {
  const row = {
    id: player.id,
    name: player.name,
    seat: player.seat,
    color: colorOf(player),
    isHost: player.isHost,
    alive: player.alive,
    connected: connected(player, now),
    role: '',
    roleLabel: '',
    word: ''
  }
  if (extra && extra.role) {
    row.role = player.role
    row.roleLabel = player.role === 'undercover' ? '卧底' : '平民'
  }
  if (extra && extra.word) row.word = player.word
  return row
}

function view(room, viewerId) {
  const now = Date.now()
  const viewer = playerById(room, viewerId)
  const started = room.phase !== 'lobby'
  const revealAll = room.phase === 'gameover'
  const eliminatedId = room.lastResult && room.lastResult.player ? room.lastResult.player.id : ''
  const players = room.players.map((player) => {
    const showRole = revealAll || (room.phase === 'result' && player.id === eliminatedId)
    return publicPlayer(player, now, { role: showRole, word: revealAll })
  })
  const yourVote = room.votes.find((item) => item.voterId === viewerId)
  const current = room.phase === 'describe' ? playerById(room, room.describeOrder[room.describeCursor]) : null
  const alive = alivePlayers(room)
  const votedIds = Object.create(null)
  room.votes.forEach((item) => {
    votedIds[item.voterId] = true
  })
  const voteNeed = alive.filter((player) => !room.abstained[player.id]).length
  const result = room.lastResult
  const eliminated = result && result.player
  const resultView = {
    type: result ? result.type : '',
    round: result ? result.round : room.round,
    wasRevote: !!(result && result.wasRevote),
    name: eliminated ? eliminated.name : '',
    color: eliminated ? eliminated.color : COLORS[0],
    role: (room.phase === 'result' || room.phase === 'revote_wait') && eliminated ? eliminated.role : '',
    roleLabel: (room.phase === 'result' || room.phase === 'revote_wait') && eliminated
      ? (eliminated.role === 'undercover' ? '卧底' : '平民')
      : '',
    winner: (room.phase === 'result' && result && result.winner) ? result.winner : '',
    leaderNames: (room.phase === 'result' || room.phase === 'revote_wait') && result && result.leaders
      ? result.leaders.map((item) => item.name).join('、')
      : '',
    tally: (room.phase === 'result' || room.phase === 'revote_wait') && result && result.tally ? result.tally : []
  }
  const copy = room.winner === 'civilian'
    ? { title: '平民获胜', reason: '卧底已经被投出局。' }
    : { title: '卧底获胜', reason: '场上的平民已经不多于卧底。' }

  return {
    version: room.version,
    code: room.code,
    phase: room.phase,
    count: room.players.length,
    you: {
      id: viewer.id,
      name: viewer.name,
      isHost: viewer.isHost,
      alive: viewer.alive,
      color: colorOf(viewer),
      word: started ? viewer.word : '',
      voted: !!yourVote || !!room.abstained[viewer.id]
    },
    players,
    canStart: !!(viewer.isHost && room.phase === 'lobby' && room.players.length >= 3 && room.players.length <= 6),
    needMore: room.phase === 'lobby' ? Math.max(0, 3 - room.players.length) : 0,
    round: room.round,
    describe: {
      step: room.phase === 'describe' ? room.describeCursor + 1 : room.descriptions.length,
      total: room.describeOrder.length,
      currentId: current ? current.id : '',
      currentName: current ? current.name : '',
      currentConnected: current ? connected(current, now) : false,
      youAreUp: !!(current && current.id === viewerId),
      previous: describeRows(room)
    },
    vote: {
      isRevote: room.isRevote,
      votedCount: room.votes.length,
      needCount: voteNeed,
      youVoted: !!yourVote || !!room.abstained[viewerId],
      canSkipOffline: room.phase === 'vote' && alive.some((player) => {
        return !votedIds[player.id] && !room.abstained[player.id] && !connected(player, now)
      }),
      candidates: room.phase === 'vote' ? candidatesFor(room, viewerId).map((player) => ({
        id: player.id,
        name: player.name,
        color: colorOf(player)
      })) : [],
      descriptions: describeRows(room)
    },
    result: resultView,
    gameover: room.phase === 'gameover' ? {
      winner: room.winner,
      title: copy.title,
      reason: copy.reason,
      civilianWord: room.civilianWord,
      undercoverWord: room.undercoverWord,
      round: room.round
    } : {
      winner: '',
      title: '',
      reason: '',
      civilianWord: '',
      undercoverWord: '',
      round: room.round
    }
  }
}

module.exports = {
  createStore,
  OFFLINE_MS
}
