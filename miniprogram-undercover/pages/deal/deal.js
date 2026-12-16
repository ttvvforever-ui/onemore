'use strict'

const game = require('../../utils/game')

Page({
  data: {
    ready: false,
    phase: 'handoff',
    index: 0,
    total: 0,
    name: '',
    color: '#e8b86d',
    word: '',
    dots: [],
    last: false
  },
  onLoad() {
    if (!game.isStarted()) {
      wx.reLaunch({ url: '/pages/home/home' })
      return
    }
    if (game.isDealt()) {
      wx.redirectTo({ url: '/pages/describe/describe' })
      return
    }
    this.showHandoff(0)
  },
  showHandoff(index, done) {
    const view = game.getDealBrief(index)
    if (!view) {
      if (typeof done === 'function') done()
      wx.reLaunch({ url: '/pages/home/home' })
      return
    }
    const dots = []
    const total = view.total
    for (let i = 0; i < total; i += 1) {
      dots.push({
        id: 'd' + i,
        on: i < index,
        now: i === index
      })
    }
    this.setData({
      ready: true,
      phase: 'handoff',
      index,
      total,
      name: view.name,
      color: view.color,
      word: '',
      dots,
      last: index === total - 1
    }, typeof done === 'function' ? done : undefined)
  },
  onReveal() {
    if (this.data.phase !== 'handoff') return
    const view = game.getDealBrief(this.data.index)
    if (!view) return
    this.setData({
      phase: 'word',
      word: view.word
    })
    if (wx.vibrateShort) {
      wx.vibrateShort({ type: 'medium', fail() {} })
    }
  },
  onHideWord() {
    if (this.data.phase !== 'word' || this._lock) return
    this._lock = true
    const next = this.data.index + 1
    if (next >= this.data.total) {
      game.markDealt()
      wx.redirectTo({
        url: '/pages/describe/describe',
        fail: () => {
          this._lock = false
        }
      })
      return
    }
    this.showHandoff(next, () => {
      this._lock = false
    })
  }
})
