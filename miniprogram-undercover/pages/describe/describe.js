'use strict'

const game = require('../../utils/game')

Page({
  data: {
    ready: false,
    phase: 'handoff',
    round: 1,
    step: 1,
    total: 1,
    name: '',
    color: '#e8b86d',
    previous: [],
    alive: [],
    draft: '',
    count: 0
  },
  onLoad() {
    if (!game.isStarted()) {
      wx.reLaunch({ url: '/pages/home/home' })
      return
    }
    if (!game.isDealt()) {
      wx.redirectTo({ url: '/pages/deal/deal' })
      return
    }
    if (game.getWinner()) {
      wx.redirectTo({ url: '/pages/gameover/gameover' })
      return
    }
    if (game.isDescribeComplete()) {
      wx.redirectTo({ url: '/pages/vote/vote' })
      return
    }
    this.showHandoff()
  },
  applyState(phase, done) {
    const snap = game.getDescribeState()
    if (!snap.player) {
      if (typeof done === 'function') done()
      wx.redirectTo({ url: '/pages/vote/vote' })
      return
    }
    this.setData({
      ready: true,
      phase,
      round: snap.round,
      step: snap.step,
      total: snap.total,
      name: snap.player.name,
      color: snap.player.color,
      previous: snap.previous,
      alive: snap.alive,
      draft: '',
      count: 0
    }, typeof done === 'function' ? done : undefined)
  },
  showHandoff(done) {
    this.applyState('handoff', done)
  },
  onReadySpeak() {
    if (this.data.phase !== 'handoff') return
    this.applyState('speak')
  },
  onDraft(e) {
    const draft = e.detail.value || ''
    this.setData({
      draft,
      count: String(draft).trim().length
    })
  },
  onSubmit() {
    if (!String(this.data.draft).trim()) {
      wx.showToast({ title: '请先写一句描述', icon: 'none' })
      return
    }
    this.finish(this.data.draft)
  },
  onSpoken() {
    this.finish('')
  },
  finish(text) {
    if (this._lock || this.data.phase !== 'speak') return
    this._lock = true
    const res = game.submitDescription(text)
    if (!res.done) {
      this.showHandoff(() => {
        this._lock = false
      })
      return
    }
    wx.redirectTo({
      url: '/pages/vote/vote',
      fail: () => {
        this._lock = false
      }
    })
  }
})
