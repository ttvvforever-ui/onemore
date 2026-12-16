'use strict'

const assert = require('assert')
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const root = path.join(__dirname, '..', 'miniprogram-undercover')
const game = require(path.join(root, 'utils', 'game'))
const words = require(path.join(root, 'utils', 'words'))

function rng(values) {
  let i = 0
  return function () {
    const value = values[i]
    i += 1
    return value
  }
}

function isKnownPair(a, b) {
  return words.PAIRS.some((pair) => {
    return (pair[0] === a && pair[1] === b) || (pair[0] === b && pair[1] === a)
  })
}

function speakAll(line) {
  let guard = 0
  let done = false
  while (!done) {
    const res = game.submitDescription(line)
    done = res.done
    guard += 1
    assert.ok(guard <= 8, 'describe loop')
  }
}

function voteRound(choiceFn) {
  if (game.getVoteState().total === 0) game.beginVoting(false)
  const snap = game.getVoteState()
  assert.ok(snap.voter, 'voter missing')
  const target = choiceFn(snap)
  const res = game.castVote(target)
  assert.strictEqual(res.error, '', 'bad vote ' + snap.voter.id + ' -> ' + target)
  if (!res.done) return voteRound(choiceFn)
  return game.resolveVotes()
}

function fresh(names, rolls) {
  game.resetGame()
  game.startGame(names, rng(rolls))
  game.markDealt()
}

function testWords() {
  assert.ok(words.PAIRS.length >= 20, 'need at least 20 pairs, got ' + words.PAIRS.length)
  const seen = Object.create(null)
  words.PAIRS.forEach((pair) => {
    assert.strictEqual(pair.length, 2)
    assert.ok(pair[0] && pair[1])
    assert.notStrictEqual(pair[0], pair[1])
    assert.ok(pair[0].indexOf('白板') < 0 && pair[1].indexOf('白板') < 0)
    const key = pair.slice().sort().join('|')
    assert.ok(!seen[key], 'duplicate pair ' + key)
    seen[key] = true
  })
}

function testDeal() {
  fresh(['甲', '乙', '丙'], [0, 0, 0])
  const roster = game.getRoster()
  assert.strictEqual(roster[0].role, 'undercover')
  assert.strictEqual(roster[0].word, '豆浆')
  assert.strictEqual(roster[1].word, '牛奶')
  assert.strictEqual(roster[2].word, '牛奶')
  assert.strictEqual(roster.filter((p) => p.role === 'undercover').length, 1)

  const briefs = JSON.stringify(game.getBriefs())
  assert.ok(briefs.indexOf('牛奶') < 0)
  assert.ok(briefs.indexOf('豆浆') < 0)
  assert.ok(briefs.indexOf('undercover') < 0)

  const mine = game.getDealBrief(0)
  assert.strictEqual(mine.word, '豆浆')
  assert.strictEqual(mine.name, '甲')
  assert.strictEqual(game.getDealBrief(1).word, '牛奶')
  assert.strictEqual(game.getDealBrief(9), null)

  const described = JSON.stringify(game.getDescribeState())
  assert.ok(described.indexOf('牛奶') < 0)
  assert.ok(described.indexOf('豆浆') < 0)
}

function testNamesAndCounts() {
  game.resetGame()
  assert.throws(() => game.startGame(['a', 'b']))
  assert.strictEqual(game.isStarted(), false)
  assert.throws(() => game.startGame(['a', 'b', 'c', 'd', 'e', 'f', 'g']))
  assert.throws(() => game.startGame('abc'))

  fresh(['  小明  ', '', '小明', '   ', 'abcdefghij'], [0, 0.9, 0])
  const names = game.getReplaySetup().names
  assert.deepStrictEqual(names, ['小明', '玩家2', '小明2', '玩家4', 'abcdefgh'])
  const roster = game.getRoster()
  assert.strictEqual(roster.filter((p) => p.role === 'undercover').length, 1)
  const civilianWord = roster.find((p) => p.role === 'civilian').word
  roster.filter((p) => p.role === 'civilian').forEach((p) => {
    assert.strictEqual(p.word, civilianWord)
  })
  const undercover = roster.find((p) => p.role === 'undercover')
  assert.notStrictEqual(undercover.word, civilianWord)
  assert.ok(isKnownPair(civilianWord, undercover.word))
}

function testTableSizes() {
  ;[3, 4, 5, 6].forEach((count) => {
    const names = []
    for (let i = 0; i < count; i += 1) names.push('玩家' + (i + 1))
    fresh(names, [0.2, 0.8, 0.99])
    const roster = game.getRoster()
    assert.strictEqual(roster.length, count)
    assert.strictEqual(roster.filter((p) => p.role === 'undercover').length, 1)
  })

  const six = []
  for (let i = 0; i < 6; i += 1) six.push('P' + (i + 1))
  fresh(six, [0, 0, 0.9])
  const roster = game.getRoster()
  assert.strictEqual(roster[5].id, 'p6')
  assert.strictEqual(roster[5].role, 'undercover')
  assert.strictEqual(roster.filter((p) => p.role === 'undercover').length, 1)
}

function testCivilianWinAndUndercoverWin() {
  fresh(['甲', '乙', '丙'], [0, 0, 0])
  speakAll('')
  const state = game.getDescribeState()
  assert.strictEqual(state.previous[0].spoken, true)
  assert.strictEqual(state.previous[0].text, '')
  assert.strictEqual(state.done, true)

  let result = voteRound((snap) => (snap.voter.id === 'p1' ? 'p2' : 'p1'))
  assert.strictEqual(result.type, 'eliminate')
  assert.strictEqual(result.player.id, 'p1')
  assert.strictEqual(result.player.role, 'undercover')
  assert.strictEqual(result.winner, 'civilian')
  assert.ok(!Object.prototype.hasOwnProperty.call(result.player, 'word'))
  assert.ok(JSON.stringify(result).indexOf('牛奶') < 0)
  assert.ok(JSON.stringify(result).indexOf('豆浆') < 0)
  assert.strictEqual(game.beginNextRound(), false)
  const over = game.getGameOver()
  assert.strictEqual(over.winner, 'civilian')
  assert.strictEqual(over.civilianWord, '牛奶')
  assert.strictEqual(over.undercoverWord, '豆浆')

  fresh(['甲', '乙', '丙'], [0, 0, 0])
  speakAll('一个词')
  result = voteRound((snap) => (snap.voter.id === 'p2' ? 'p3' : 'p2'))
  assert.strictEqual(result.player.id, 'p2')
  assert.strictEqual(result.player.role, 'civilian')
  assert.strictEqual(result.winner, 'undercover')
  assert.strictEqual(game.getRoster().filter((p) => p.alive).length, 2)
  assert.strictEqual(game.beginNextRound(), false)
}

function testContinueThenUndercoverWin() {
  fresh(['甲', '乙', '丙', '丁'], [0, 0, 0])
  speakAll('第一轮')
  let result = voteRound((snap) => (snap.voter.id === 'p2' ? 'p3' : 'p2'))
  assert.strictEqual(result.type, 'eliminate')
  assert.strictEqual(result.player.role, 'civilian')
  assert.strictEqual(result.winner, null)
  assert.strictEqual(game.getRoster().filter((p) => p.alive).length, 3)
  assert.strictEqual(game.beginNextRound(), true)
  assert.strictEqual(game.getDescribeState().round, 2)

  speakAll('第二轮')
  result = voteRound((snap) => {
    if (snap.voter.id === 'p3') return 'p4'
    return 'p3'
  })
  assert.strictEqual(result.player.id, 'p3')
  assert.strictEqual(result.winner, 'undercover')
}

function testTieThenRevoteThenNobody() {
  fresh(['甲', '乙', '丙'], [0, 0, 0])
  const first = game.submitDescription('  热的饮料  ')
  assert.strictEqual(first.done, false)
  assert.strictEqual(game.getDescribeState().previous[0].spoken, false)
  assert.strictEqual(game.getDescribeState().previous[0].text, '热的饮料')
  speakAll('')

  game.beginVoting(false)
  const voterId = game.getVoteState().voter.id
  const invalid = game.castVote(voterId)
  assert.strictEqual(invalid.error, 'invalid')
  assert.strictEqual(game.getVoteState().step, 1)
  assert.strictEqual(voterId, 'p1')

  let result = voteRound((snap) => {
    if (snap.voter.id === 'p1') return 'p2'
    if (snap.voter.id === 'p2') return 'p3'
    return 'p1'
  })
  assert.strictEqual(result.type, 'revote')
  assert.strictEqual(result.leaders.length, 3)
  assert.strictEqual(game.getRoster().every((p) => p.alive), true)

  game.beginVoting(true, result.leaders.map((item) => item.id))
  const restricted = game.getVoteState()
  assert.strictEqual(restricted.isRevote, true)
  assert.ok(restricted.candidates.every((c) => c.id !== restricted.voter.id))

  result = voteRound((snap) => {
    if (snap.voter.id === 'p1') return 'p2'
    if (snap.voter.id === 'p2') return 'p3'
    return 'p1'
  })
  assert.strictEqual(result.type, 'tie')
  assert.strictEqual(result.winner, null)
  assert.strictEqual(game.getRoster().every((p) => p.alive), true)
  assert.strictEqual(game.beginNextRound(), true)
  assert.strictEqual(game.getDescribeState().round, 2)
  assert.strictEqual(game.getDescribeState().player.id, 'p2')
}

function testRevoteBreaksTieAndRotates() {
  fresh(['甲', '乙', '丙', '丁'], [0, 0, 0])
  speakAll('描述')
  let result = voteRound((snap) => {
    if (snap.voter.id === 'p1') return 'p2'
    if (snap.voter.id === 'p2') return 'p3'
    if (snap.voter.id === 'p3') return 'p2'
    return 'p3'
  })
  assert.strictEqual(result.type, 'revote')
  const leaderIds = result.leaders.map((item) => item.id).sort()
  assert.deepStrictEqual(leaderIds, ['p2', 'p3'])

  game.beginVoting(true, result.leaders.map((item) => item.id))
  const turns = []
  let guard = 0
  while (!game.getVoteState().done && guard < 8) {
    const snap = game.getVoteState()
    turns.push({
      voter: snap.voter.id,
      candidates: snap.candidates.map((c) => c.id).sort()
    })
    const voted = game.castVote(snap.candidates[0].id)
    guard += 1
    if (voted.done) break
  }
  assert.deepStrictEqual(turns[0], { voter: 'p1', candidates: ['p2', 'p3'] })
  assert.deepStrictEqual(turns[1], { voter: 'p2', candidates: ['p3'] })
  assert.deepStrictEqual(turns[2], { voter: 'p3', candidates: ['p2'] })
  assert.deepStrictEqual(turns[3], { voter: 'p4', candidates: ['p2', 'p3'] })

  game.resetGame()
  fresh(['甲', '乙', '丙', '丁'], [0, 0, 0])
  speakAll('描述')
  result = voteRound((snap) => {
    if (snap.voter.id === 'p1') return 'p2'
    if (snap.voter.id === 'p2') return 'p3'
    if (snap.voter.id === 'p3') return 'p2'
    return 'p3'
  })
  game.beginVoting(true, result.leaders.map((item) => item.id))
  result = voteRound((snap) => (snap.candidates.some((c) => c.id === 'p2') ? 'p2' : snap.candidates[0].id))
  assert.strictEqual(result.type, 'eliminate')
  assert.strictEqual(result.player.id, 'p2')
  assert.strictEqual(result.wasRevote, true)
  assert.strictEqual(result.winner, null)
  assert.strictEqual(game.beginNextRound(), true)
  assert.strictEqual(game.getDescribeState().player.id, 'p3')
  assert.deepStrictEqual(game.getDescribeState().alive.map((p) => p.id), ['p1', 'p3', 'p4'])
}

function testRandomTables() {
  for (let n = 0; n < 40; n += 1) {
    const count = 3 + (n % 4)
    const names = []
    for (let i = 0; i < count; i += 1) names.push('玩家' + (i + 1))
    game.resetGame()
    game.startGame(names)
    const roster = game.getRoster()
    const undercover = roster.filter((p) => p.role === 'undercover')
    const civilians = roster.filter((p) => p.role === 'civilian')
    assert.strictEqual(undercover.length, 1)
    assert.strictEqual(civilians.length, count - 1)
    civilians.forEach((p) => assert.strictEqual(p.word, civilians[0].word))
    assert.notStrictEqual(undercover[0].word, civilians[0].word)
    assert.ok(isKnownPair(civilians[0].word, undercover[0].word))
  }
}

function testSixPlayerCivilianWin() {
  const names = ['一', '二', '三', '四', '五', '六']
  fresh(names, [0, 0, 0.9])
  assert.strictEqual(game.getRoster()[5].role, 'undercover')
  speakAll('说')
  const result = voteRound((snap) => (snap.voter.id === 'p6' ? 'p1' : 'p6'))
  assert.strictEqual(result.player.id, 'p6')
  assert.strictEqual(result.player.role, 'undercover')
  assert.strictEqual(result.winner, 'civilian')
  assert.strictEqual(game.beginNextRound(), false)
}

function checkWxml(file, src) {
  const cleaned = src.replace(/<!--[\s\S]*?-->/g, '')
  const tags = cleaned.match(/<\/?[a-zA-Z][\w-]*[^>]*>/g) || []
  const stack = []
  tags.forEach((raw) => {
    const self = /\/>$/.test(raw)
    const closing = raw.charAt(1) === '/'
    const name = raw.replace(/^<\/?/, '').split(/[\s/>]/)[0]
    if (self) return
    if (closing) {
      const top = stack.pop()
      assert.strictEqual(top, name, file + ' expected ' + top + ' but closed ' + name)
      return
    }
    stack.push(name)
  })
  assert.deepStrictEqual(stack, [], file + ' unclosed ' + stack.join(','))
}

function testProjectShape() {
  const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'))
  const project = JSON.parse(fs.readFileSync(path.join(root, 'project.config.json'), 'utf8'))
  JSON.parse(fs.readFileSync(path.join(root, 'sitemap.json'), 'utf8'))
  assert.strictEqual(project.appid, 'touristappid')
  assert.strictEqual(project.compileType, 'miniprogram')
  assert.ok(app.pages.length >= 8)

  app.pages.forEach((page) => {
    ;['js', 'json', 'wxml', 'wxss'].forEach((ext) => {
      const file = path.join(root, page + '.' + ext)
      assert.ok(fs.existsSync(file), 'missing ' + file)
      if (ext === 'json') JSON.parse(fs.readFileSync(file, 'utf8'))
      if (ext === 'wxml') checkWxml(file, fs.readFileSync(file, 'utf8'))
      if (ext === 'js') execFileSync(process.execPath, ['--check', file])
    })
  })
  ;['app.js', 'utils/game.js', 'utils/words.js'].forEach((rel) => {
    execFileSync(process.execPath, ['--check', path.join(root, rel)])
  })

  function walk(dir, out) {
    fs.readdirSync(dir).forEach((name) => {
      const full = path.join(dir, name)
      if (fs.statSync(full).isDirectory()) walk(full, out)
      else out.push(full)
    })
    return out
  }
  const files = walk(root, [])
  const source = files.filter((file) => /\.(js|wxml|json|wxss)$/.test(file))
    .map((file) => fs.readFileSync(file, 'utf8')).join('\n')
  assert.ok(source.indexOf('wx.cloud') < 0)
  assert.ok(source.indexOf('wx.request') < 0)
  assert.ok(source.indexOf("require('fs')") < 0)
  assert.ok(source.indexOf("require('assert')") < 0)
  assert.strictEqual(source.split('touristappid').length - 1, 1)

  const pagesDir = path.join(root, 'pages')
  fs.readdirSync(pagesDir).forEach((name) => {
    const js = fs.readFileSync(path.join(pagesDir, name, name + '.js'), 'utf8')
    if (name === 'deal') {
      assert.ok(js.indexOf('getDealBrief') >= 0)
      return
    }
    if (name === 'gameover') {
      assert.ok(js.indexOf('getGameOver') >= 0)
      assert.ok(js.indexOf('再来一局') >= 0 || fs.readFileSync(path.join(pagesDir, name, name + '.wxml'), 'utf8').indexOf('再来一局') >= 0)
      return
    }
    assert.ok(js.indexOf('getDealBrief') < 0, name)
    assert.ok(js.indexOf('getGameOver') < 0, name)
    assert.ok(js.indexOf('getRoster') < 0, name)
    assert.ok(js.indexOf('civilianWord') < 0, name)
    assert.ok(js.indexOf('undercoverWord') < 0, name)
  })

  const rules = fs.readFileSync(path.join(pagesDir, 'rules', 'rules.js'), 'utf8')
    + fs.readFileSync(path.join(pagesDir, 'rules', 'rules.wxml'), 'utf8')
  ;['平票', '卧底', '平民', '不能投自己'].forEach((text) => {
    assert.ok(rules.indexOf(text) >= 0, 'rules missing ' + text)
  })
  const deal = fs.readFileSync(path.join(pagesDir, 'deal', 'deal.wxml'), 'utf8')
  assert.ok(deal.indexOf('查看词语') >= 0)
  assert.ok(deal.indexOf("phase === 'word'") >= 0)
  const describe = fs.readFileSync(path.join(pagesDir, 'describe', 'describe.wxml'), 'utf8')
  assert.ok(describe.indexOf('我口头说过了') >= 0)
}

function main() {
  testWords()
  testDeal()
  testNamesAndCounts()
  testTableSizes()
  testCivilianWinAndUndercoverWin()
  testContinueThenUndercoverWin()
  testTieThenRevoteThenNobody()
  testRevoteBreaksTieAndRotates()
  testRandomTables()
  testSixPlayerCivilianWin()
  testProjectShape()
  console.log('undercover tests passed (' + words.PAIRS.length + ' word pairs)')
}

main()
