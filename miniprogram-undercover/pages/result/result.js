'use strict'

const game = require('../../utils/game')

Page({
  data: {
    ready: false,
    type: '',
    round: 1,
    wasRevote: false,
    name: '',
    color: '#e8b86d',
    role: '',
    roleLabel: '',
    tally: [],
    winner: '',
    leaderNames: ''
  },
  onLoad() {
    const result = game.getLastResult()
    if (!result || (result.type !== 'eliminate' && result.type !== 'tie')) {
      wx.reLaunch({ url: '/pages/home/home' })
      return
    }
    const eliminated = result.type === 'eliminate' && result.player
    this.setData({
      ready: true,
      type: result.type,
      round: result.round,
      wasRevote: !!result.wasRevote,
      name: eliminated ? result.player.name : '',
      color: eliminated ? result.player.color : '#e8b86d',
      role: eliminated ? result.player.role : '',
      roleLabel: eliminated && result.player.role === 'undercover' ? '卧底' : '平民',
      tally: result.tally,
      winner: result.winner || '',
      leaderNames: (result.leaders || []).map((item) => item.name).join('、')
    })
  },
  onNext() {
    if (this._lock) return
    this._lock = true
    if (this.data.type === 'eliminate' && game.getWinner()) {
      wx.redirectTo({
        url: '/pages/gameover/gameover',
        fail: () => {
          this._lock = false
        }
      })
      return
    }
    const ok = game.beginNextRound()
    wx.redirectTo({
      url: ok ? '/pages/describe/describe' : '/pages/gameover/gameover',
      fail: () => {
        this._lock = false
      }
    })
  }
})
