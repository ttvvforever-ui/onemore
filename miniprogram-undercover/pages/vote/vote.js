'use strict'

const game = require('../../utils/game')

Page({
  data: {
    ready: false,
    phase: 'handoff',
    round: 1,
    step: 1,
    total: 1,
    isRevote: false,
    name: '',
    color: '#e8b86d',
    candidates: [],
    descriptions: [],
    alive: [],
    targetId: '',
    targetName: '',
    tally: [],
    leaderNames: '',
    leaderIds: []
  },
  onLoad() {
    if (!game.isStarted() || !game.isDealt()) {
      wx.reLaunch({ url: '/pages/home/home' })
      return
    }
    if (game.getWinner()) {
      wx.redirectTo({ url: '/pages/gameover/gameover' })
      return
    }
    if (!game.isDescribeComplete()) {
      wx.redirectTo({ url: '/pages/describe/describe' })
      return
    }
    game.beginVoting(false)
    this.showHandoff()
  },
  showHandoff(done) {
    const snap = game.getVoteState()
    if (!snap.voter) {
      if (typeof done === 'function') done()
      wx.reLaunch({ url: '/pages/home/home' })
      return
    }
    this.setData({
      ready: true,
      phase: 'handoff',
      round: snap.round,
      step: snap.step,
      total: snap.total,
      isRevote: snap.isRevote,
      name: snap.voter.name,
      color: snap.voter.color,
      candidates: [],
      descriptions: [],
      alive: snap.alive,
      targetId: '',
      targetName: ''
    }, typeof done === 'function' ? done : undefined)
  },
  onReadyVote() {
    if (this.data.phase !== 'handoff') return
    const snap = game.getVoteState()
    if (!snap.voter) return
    this.setData({
      phase: 'pick',
      name: snap.voter.name,
      color: snap.voter.color,
      candidates: snap.candidates,
      descriptions: snap.descriptions,
      isRevote: snap.isRevote,
      targetId: '',
      targetName: ''
    })
  },
  onPick(e) {
    if (this.data.phase !== 'pick') return
    this.setData({
      phase: 'confirm',
      targetId: e.currentTarget.dataset.id,
      targetName: e.currentTarget.dataset.name
    })
  },
  onCancelPick() {
    if (this.data.phase !== 'confirm') return
    this.setData({
      phase: 'pick',
      targetId: '',
      targetName: ''
    })
  },
  onConfirmPick() {
    if (this._lock || this.data.phase !== 'confirm') return
    this._lock = true
    const res = game.castVote(this.data.targetId)
    if (res.error) {
      this._lock = false
      wx.showToast({ title: '请重新选择', icon: 'none' })
      this.setData({ phase: 'pick', targetId: '', targetName: '' })
      return
    }
    if (!res.done) {
      this.showHandoff(() => {
        this._lock = false
      })
      return
    }
    const result = game.resolveVotes()
    if (result.type === 'revote') {
      this.setData({
        phase: 'tied',
        tally: result.tally,
        leaderNames: result.leaders.map((item) => item.name).join('、'),
        leaderIds: result.leaders.map((item) => item.id),
        targetId: '',
        targetName: ''
      }, () => {
        this._lock = false
      })
      return
    }
    wx.redirectTo({
      url: '/pages/result/result',
      fail: () => {
        this._lock = false
      }
    })
  },
  onRevote() {
    if (this._lock || this.data.phase !== 'tied') return
    this._lock = true
    game.beginVoting(true, this.data.leaderIds)
    this.showHandoff(() => {
      this._lock = false
    })
  }
})
