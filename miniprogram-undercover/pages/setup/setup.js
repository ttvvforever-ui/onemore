'use strict'

const game = require('../../utils/game')

function nameFields(count, preset) {
  const names = []
  for (let i = 0; i < count; i += 1) {
    names.push({
      seat: i + 1,
      value: preset && preset[i] ? preset[i] : ''
    })
  }
  return names
}

Page({
  data: {
    counts: [3, 4, 5, 6],
    playerCount: 4,
    names: nameFields(4)
  },
  onLoad() {
    const replay = game.getReplaySetup()
    if (!replay) return
    this.setData({
      playerCount: replay.count,
      names: nameFields(replay.count, replay.names)
    })
  },
  onCount(e) {
    const count = Number(e.currentTarget.dataset.count)
    if (count < 3 || count > 6) return
    const preset = this.data.names.map((item) => item.value)
    this.setData({
      playerCount: count,
      names: nameFields(count, preset)
    })
  },
  onName(e) {
    const index = Number(e.currentTarget.dataset.index)
    const names = this.data.names.map((item, i) => {
      if (i !== index) return item
      return { seat: item.seat, value: e.detail.value }
    })
    this.setData({ names })
  },
  onStart() {
    const names = this.data.names.map((item) => item.value)
    try {
      game.startGame(names)
    } catch (err) {
      wx.showToast({ title: '人数需要 3 到 6 人', icon: 'none' })
      return
    }
    wx.redirectTo({ url: '/pages/deal/deal' })
  }
})
