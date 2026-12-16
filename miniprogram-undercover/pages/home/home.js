'use strict'

const api = require('../../utils/api')

const SESSION_KEY = 'undercover_session'

Page({
  data: {
    server: api.SERVER_BASE,
    online: false,
    name: '',
    code: '',
    sessionCode: '',
    busy: false
  },
  onShow() {
    const session = wx.getStorageSync(SESSION_KEY) || {}
    this.setData({
      sessionCode: session.code || '',
      name: this.data.name || session.name || ''
    })
    api.health().then(() => {
      this.setData({ online: true })
    }).catch(() => {
      this.setData({ online: false })
    })
  },
  onName(e) {
    this.setData({ name: e.detail.value })
  },
  onCode(e) {
    this.setData({ code: String(e.detail.value || '').toUpperCase() })
  },
  onRules() {
    wx.navigateTo({ url: '/pages/rules/rules' })
  },
  onCreate() {
    if (this.data.busy) return
    this.setData({ busy: true })
    api.create(this.data.name).then((body) => {
      this.enter(body, this.data.name)
    }).catch((err) => {
      this.fail(err)
    })
  },
  onJoin() {
    if (this.data.busy) return
    const code = String(this.data.code || '').trim().toUpperCase()
    if (code.length < 4) {
      wx.showToast({ title: '输入 4 位房间号', icon: 'none' })
      return
    }
    this.setData({ busy: true })
    api.join(code, this.data.name).then((body) => {
      this.enter(body, this.data.name)
    }).catch((err) => {
      this.fail(err)
    })
  },
  onResume() {
    const session = wx.getStorageSync(SESSION_KEY)
    if (!session || !session.code || !session.token) return
    wx.navigateTo({ url: '/pages/room/room?code=' + session.code })
  },
  enter(body, name) {
    wx.setStorageSync(SESSION_KEY, {
      token: body.token,
      code: body.state.code,
      name: name
    })
    this.setData({ busy: false })
    wx.navigateTo({ url: '/pages/room/room?code=' + body.state.code })
  },
  fail(err) {
    this.setData({ busy: false })
    wx.showToast({ title: (err && err.error) || '连不上服务器', icon: 'none' })
  }
})
