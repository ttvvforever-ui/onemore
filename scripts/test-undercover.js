'use strict'

const assert = require('assert')
const fs = require('fs')
const http = require('http')
const path = require('path')
const { execFileSync } = require('child_process')

const root = path.join(__dirname, '..')
const mini = path.join(root, 'miniprogram-undercover')
const { PAIRS } = require(path.join(root, 'server', 'words'))
const { createStore } = require(path.join(root, 'server', 'rules'))
const { listen } = require(path.join(root, 'server', 'index'))

function rng(values) {
  let i = 0
  return function () {
    const value = values[i]
    i += 1
    return value
  }
}

function partner(word) {
  for (let i = 0; i < PAIRS.length; i += 1) {
    if (PAIRS[i][0] === word) return PAIRS[i][1]
    if (PAIRS[i][1] === word) return PAIRS[i][0]
  }
  return ''
}

function openTable(names, rolls) {
  const store = createStore()
  const made = store.create(names[0])
  assert.strictEqual(made.ok, true)
  const code = made.state.code
  const seats = [{ token: made.token, state: made.state }]
  for (let i = 1; i < names.length; i += 1) {
    const joined = store.join(code, names[i])
    assert.strictEqual(joined.ok, true, joined.error)
    seats.push({ token: joined.token, state: joined.state })
  }
  const started = store.start(code, seats[0].token, rng(rolls || [0, 0, 0]))
  assert.strictEqual(started.ok, true, started.error)
  return { store, code, seats, started }
}

function seatState(table, index) {
  return table.store.snapshot(table.code, table.seats[index].token).state
}

function speakAll(table, text) {
  let guard = 0
  while (seatState(table, 0).phase === 'describe' && guard < 8) {
    const states = table.seats.map((seat, index) => seatState(table, index))
    const up = states.findIndex((state) => state.describe.youAreUp)
    assert.ok(up >= 0, 'nobody is up')
    const res = table.store.describe(table.code, table.seats[up].token, text)
    assert.strictEqual(res.ok, true, res.error)
    guard += 1
  }
}

function voteAll(table, choiceFn) {
  const pending = table.seats.map((seat, index) => index)
  let guard = 0
  while (guard < 8) {
    const sample = seatState(table, 0)
    if (sample.phase !== 'vote') return sample
    let progressed = false
    for (let i = 0; i < pending.length; i += 1) {
      const state = seatState(table, pending[i])
      if (state.phase !== 'vote' || state.vote.youVoted || !state.you.alive) continue
      const target = choiceFn(state)
      const res = table.store.vote(table.code, table.seats[pending[i]].token, target)
      assert.strictEqual(res.ok, true, res.error)
      progressed = true
    }
    assert.ok(progressed, 'vote stuck')
    guard += 1
  }
  throw new Error('vote loop')
}

function testWords() {
  assert.ok(PAIRS.length >= 20)
  const seen = Object.create(null)
  PAIRS.forEach((pair) => {
    assert.notStrictEqual(pair[0], pair[1])
    assert.ok(pair[0].indexOf(pair[1]) < 0)
    assert.ok(pair[1].indexOf(pair[0]) < 0)
    const key = pair.slice().sort().join('|')
    assert.ok(!seen[key])
    seen[key] = true
  })
}

function assertPrivate(state) {
  const other = partner(state.you.word)
  const raw = JSON.stringify(state)
  assert.ok(other)
  assert.ok(raw.indexOf(other) < 0, 'leaked ' + other)
  assert.ok(raw.indexOf('"role":"undercover"') < 0)
  assert.ok(raw.indexOf('"role":"civilian"') < 0)
}

function testPrivacyAndWins() {
  const two = createStore()
  const host = two.create('甲')
  two.join(host.state.code, '乙')
  const denied = two.start(host.state.code, host.token)
  assert.strictEqual(denied.ok, false)

  const table = openTable(['甲', '乙', '丙'], [0, 0, 0])
  const hostView = seatState(table, 0)
  const otherView = seatState(table, 1)
  assert.strictEqual(hostView.you.word, '豆浆')
  assert.strictEqual(otherView.you.word, '牛奶')
  assert.notStrictEqual(hostView.you.word, otherView.you.word)
  assertPrivate(hostView)
  assertPrivate(otherView)
  assert.strictEqual(table.store.start(table.code, table.seats[1].token).ok, false)

  const self = table.store.vote(table.code, table.seats[0].token, table.seats[0].state.you.id)
  assert.strictEqual(self.ok, false)

  speakAll(table, '')
  let done = voteAll(table, (state) => (state.you.id === 'p1' ? 'p2' : 'p1'))
  assert.strictEqual(done.phase, 'result')
  assert.strictEqual(done.result.role, 'undercover')
  assert.strictEqual(done.result.winner, 'civilian')
  assert.ok(JSON.stringify(seatState(table, 1)).indexOf('豆浆') < 0)
  const next = table.store.continueGame(table.code, table.seats[0].token)
  assert.strictEqual(next.state.phase, 'gameover')
  assert.strictEqual(next.state.gameover.civilianWord, '牛奶')
  assert.strictEqual(next.state.gameover.undercoverWord, '豆浆')
  assert.strictEqual(table.store.continueGame(table.code, table.seats[1].token).ok, false)

  const again = table.store.again(table.code, table.seats[0].token)
  assert.strictEqual(again.state.phase, 'lobby')
  assert.strictEqual(again.state.you.word, '')
  assert.ok(JSON.stringify(again.state).indexOf('豆浆') < 0)
  assert.ok(JSON.stringify(again.state).indexOf('牛奶') < 0)

  const under = openTable(['甲', '乙', '丙'], [0, 0, 0])
  speakAll(under, '圆的')
  done = voteAll(under, (state) => (state.you.id === 'p2' ? 'p3' : 'p2'))
  assert.strictEqual(done.result.role, 'civilian')
  assert.strictEqual(done.result.winner, 'undercover')
  assert.strictEqual(under.store.continueGame(under.code, under.seats[0].token).state.phase, 'gameover')

  const four = openTable(['甲', '乙', '丙', '丁'], [0, 0, 0])
  speakAll(four, '第一轮')
  done = voteAll(four, (state) => (state.you.id === 'p2' ? 'p3' : 'p2'))
  assert.strictEqual(done.result.winner, '')
  assert.strictEqual(four.store.continueGame(four.code, four.seats[0].token).state.phase, 'describe')
  assert.strictEqual(seatState(four, 0).round, 2)
}

function testTieRevote() {
  const table = openTable(['甲', '乙', '丙'], [0, 0, 0])
  const first = table.store.describe(table.code, table.seats[0].token, '  热的饮料  ')
  assert.strictEqual(first.state.describe.previous[0].text, '热的饮料')
  speakAll(table, '')
  const early = table.store.vote(table.code, table.seats[0].token, 'p1')
  assert.strictEqual(early.ok, false)
  let done = voteAll(table, (state) => {
    if (state.you.id === 'p1') return 'p2'
    if (state.you.id === 'p2') return 'p3'
    return 'p1'
  })
  assert.strictEqual(done.phase, 'revote_wait')
  table.seats.forEach((seat, index) => assert.strictEqual(seatState(table, index).players.every((p) => p.alive), true))
  const again = table.store.revote(table.code, table.seats[2].token)
  assert.strictEqual(again.state.phase, 'vote')
  assert.strictEqual(again.state.vote.isRevote, true)
  const restricted = seatState(table, 0)
  assert.ok(restricted.vote.candidates.every((item) => item.id !== 'p1'))
  done = voteAll(table, (state) => {
    if (state.you.id === 'p1') return 'p2'
    if (state.you.id === 'p2') return 'p3'
    return 'p1'
  })
  assert.strictEqual(done.phase, 'result')
  assert.strictEqual(done.result.type, 'tie')
  assert.strictEqual(table.store.continueGame(table.code, table.seats[0].token).state.describe.currentId, 'p2')
}

function testRevoteCandidates() {
  const table = openTable(['甲', '乙', '丙', '丁'], [0, 0, 0])
  speakAll(table, '描述')
  const done = voteAll(table, (state) => {
    if (state.you.id === 'p1') return 'p2'
    if (state.you.id === 'p2') return 'p3'
    if (state.you.id === 'p3') return 'p2'
    return 'p3'
  })
  assert.strictEqual(done.phase, 'revote_wait')
  table.store.revote(table.code, table.seats[0].token)
  assert.deepStrictEqual(seatState(table, 1).vote.candidates.map((item) => item.id), ['p3'])
  assert.deepStrictEqual(seatState(table, 0).vote.candidates.map((item) => item.id).sort(), ['p2', 'p3'])
  const result = voteAll(table, (state) => (state.vote.candidates.some((item) => item.id === 'p2') ? 'p2' : state.vote.candidates[0].id))
  assert.strictEqual(result.result.name, '乙')
  assert.strictEqual(result.result.winner, '')
  const next = table.store.continueGame(table.code, table.seats[0].token)
  assert.strictEqual(next.state.describe.currentId, 'p3')
}

function testNamesAndSkip() {
  const store = createStore()
  const host = store.create('  小明  ')
  store.join(host.state.code, '')
  store.join(host.state.code, '小明')
  const started = store.start(host.state.code, host.token, rng([0, 0.9, 0]))
  assert.deepStrictEqual(started.state.players.map((item) => item.name), ['小明', '玩家2', '小明2'])
  const room = store._rooms.get(host.state.code)
  room.players[0].lastSeen = Date.now() - 60000
  const skipped = store.skipDescribe(host.state.code, store.snapshot(host.state.code, host.token).token)
  // host is the current describer and is offline; the second player skips them
  const second = room.players[1].token
  const skip = store.skipDescribe(host.state.code, second)
  assert.strictEqual(skip.ok, true, skip.error)
  assert.strictEqual(skip.state.describe.previous[0].text, '掉线未描述')
  assert.strictEqual(skipped.ok, false)
}

function post(port, pathName, body, token) {
  const data = JSON.stringify(body || {})
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: pathName,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data),
        'X-Token': token || ''
      }
    }, (res) => {
      let raw = ''
      res.on('data', (chunk) => { raw += chunk })
      res.on('end', () => {
        const parsed = raw ? JSON.parse(raw) : {}
        if (res.statusCode >= 400) reject(parsed)
        else resolve(parsed)
      })
    })
    req.write(data)
    req.end()
  })
}

function poll(port, code, token, since) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: '/api/poll?code=' + code + '&since=' + since,
      method: 'GET',
      headers: { 'X-Token': token }
    }, (res) => {
      let raw = ''
      res.on('data', (chunk) => { raw += chunk })
      res.on('end', () => {
        const parsed = raw ? JSON.parse(raw) : {}
        if (res.statusCode >= 400) reject(parsed)
        else resolve(parsed)
      })
    })
    req.end()
  })
}

async function testHttp() {
  const server = await listen(0, '127.0.0.1')
  const port = server.address().port
  try {
    const health = await new Promise((resolve) => {
      http.get('http://127.0.0.1:' + port + '/api/health', (res) => {
        let raw = ''
        res.on('data', (chunk) => { raw += chunk })
        res.on('end', () => resolve(JSON.parse(raw)))
      })
    })
    assert.strictEqual(health.ok, true)

    const host = await post(port, '/api/rooms', { name: '甲' })
    const code = host.state.code
    const second = await post(port, '/api/join', { code, name: '乙' })
    await assert.rejects(post(port, '/api/start', { code }, host.token))
    const third = await post(port, '/api/join', { code, name: '丙' })
    const started = await post(port, '/api/start', { code }, host.token)
    assert.strictEqual(started.state.phase, 'describe')
    ;[started.state, (await post(port, '/api/resume', { code }, second.token)).state, (await post(port, '/api/resume', { code }, third.token)).state].forEach(assertPrivate)

    const waiting = poll(port, code, second.token, started.state.version)
    const described = await post(port, '/api/describe', { code, text: '圆的' }, host.token)
    const pushed = await Promise.race([
      waiting,
      new Promise((resolve, reject) => setTimeout(() => reject(new Error('poll timed out')), 3000))
    ])
    assert.ok(pushed.state.version > started.state.version)
    assert.strictEqual(pushed.state.describe.previous[0].text, '圆的')
    assert.strictEqual(described.state.describe.previous[0].text, '圆的')
    assertPrivate(pushed.state)

    const players = [
      { token: host.token },
      { token: second.token },
      { token: third.token }
    ]
    let guard = 0
    while (guard < 6) {
      const views = []
      for (let i = 0; i < players.length; i += 1) {
        views.push((await post(port, '/api/resume', { code }, players[i].token)).state)
      }
      if (views[0].phase !== 'describe') break
      const up = views.findIndex((state) => state.describe.youAreUp)
      await post(port, '/api/describe', { code, text: '继续' }, players[up].token)
      guard += 1
    }
    const voting = (await post(port, '/api/resume', { code }, host.token)).state
    assert.strictEqual(voting.phase, 'vote')
    for (let i = 0; i < players.length; i += 1) {
      const view = (await post(port, '/api/resume', { code }, players[i].token)).state
      const target = view.you.id === 'p1' ? 'p2' : 'p1'
      await post(port, '/api/vote', { code, targetId: target }, players[i].token)
    }
    const result = (await post(port, '/api/resume', { code }, second.token)).state
    assert.strictEqual(result.phase, 'result')
    assert.strictEqual(result.result.name, '甲')
    assert.strictEqual(result.result.winner, result.result.role === 'undercover' ? 'civilian' : 'undercover')
    assert.ok(JSON.stringify(result).indexOf(partner(result.you.word)) < 0)
    const over = await post(port, '/api/continue', { code }, host.token)
    assert.strictEqual(over.state.phase, 'gameover')
    assert.ok(over.state.gameover.civilianWord)
    assert.ok(over.state.gameover.undercoverWord)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

function testProjectShape() {
  const app = JSON.parse(fs.readFileSync(path.join(mini, 'app.json'), 'utf8'))
  const project = JSON.parse(fs.readFileSync(path.join(mini, 'project.config.json'), 'utf8'))
  assert.strictEqual(project.appid, 'touristappid')
  assert.strictEqual(project.setting.urlCheck, false)
  assert.ok(project.description.indexOf('不校验合法域名') >= 0)
  assert.deepStrictEqual(app.pages, ['pages/home/home', 'pages/room/room', 'pages/rules/rules'])
  const config = fs.readFileSync(path.join(mini, 'utils', 'config.js'), 'utf8')
  assert.ok(config.indexOf('SERVER_BASE') >= 0)
  app.pages.forEach((page) => {
    ;['js', 'json', 'wxml', 'wxss'].forEach((ext) => {
      const file = path.join(mini, page + '.' + ext)
      assert.ok(fs.existsSync(file), file)
      if (ext === 'js') execFileSync(process.execPath, ['--check', file])
    })
  })
  ;['app.js', 'utils/api.js', 'utils/config.js'].forEach((rel) => {
    execFileSync(process.execPath, ['--check', path.join(mini, rel)])
  })
  ;['server/index.js', 'server/rules.js', 'server/words.js'].forEach((rel) => {
    execFileSync(process.execPath, ['--check', path.join(root, rel)])
  })
  assert.ok(!fs.existsSync(path.join(mini, 'pages', 'deal')))
  const blob = ['pages', 'utils', 'app.js', 'app.json', 'project.config.json'].map((rel) => {
    const full = path.join(mini, rel)
    if (!fs.statSync(full).isDirectory()) return fs.readFileSync(full, 'utf8')
    return walk(full)
  }).join('\n')
  assert.ok(blob.indexOf('wx.cloud') < 0)
  assert.ok(blob.indexOf('wx.request') >= 0)
  const rules = fs.readFileSync(path.join(mini, 'pages', 'rules', 'rules.js'), 'utf8')
  assert.ok(rules.indexOf('房间号') >= 0)
  assert.ok(rules.indexOf('平票') >= 0)
}

function walk(dir) {
  return fs.readdirSync(dir).map((name) => {
    const full = path.join(dir, name)
    if (fs.statSync(full).isDirectory()) return walk(full)
    return fs.readFileSync(full, 'utf8')
  }).join('\n')
}

async function main() {
  testWords()
  testPrivacyAndWins()
  testTieRevote()
  testRevoteCandidates()
  testNamesAndSkip()
  await testHttp()
  testProjectShape()
  console.log('multiplayer undercover tests passed (' + PAIRS.length + ' word pairs)')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
