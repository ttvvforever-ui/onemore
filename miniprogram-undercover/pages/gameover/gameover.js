'use strict'

const game = require('../../utils/game')

const COPY = {
  civilian: {
    title: '平民获胜',
    reason: '卧底已经被投出局。'
  },
  undercover: {
    title: '卧底获胜',
    reason: '场上的平民已经不多于卧底。'
  }
}

Page({
  data: {
    ready: false,
    title: '',
    reason: '',
    winner: '',
    civilianWord: '',
    undercoverWord: '',
    round: 1,
    players: []
  },
  onLoad() {
    const summary = game.getGameOver()
    if (!summary || !COPY[summary.winner]) {
      wx.reLaunch({ url: '/pages/home/home' })
      return
    }
    const copy = COPY[summary.winner]
    const players = summary.players.map((player) => ({
      id: player.id,
      name: player.name,
      color: player.color,
      alive: player.alive,
      role: player.role,
      roleLabel: player.role === 'undercover' ? '卧底' : '平民',
      word: player.word,
      status: player.alive ? '留到最后' : '已出局'
    }))
    this.setData({
      ready: true,
      title: copy.title,
      reason: copy.reason,
      winner: summary.winner,
      civilianWord: summary.civilianWord,
      undercoverWord: summary.undercoverWord,
      round: summary.round,
      players
    })
  },
  onAgain() {
    wx.redirectTo({ url: '/pages/setup/setup' })
  },
  onHome() {
    wx.reLaunch({ url: '/pages/home/home' })
  }
})
