'use strict'

const api = require('../../utils/api')

const SESSION_KEY = 'undercover_session'

Page({
  data: {
    ready: false,
    error: '',
    draft: '',
    count: 0,
    s: null
  },
  onLoad(query) {
    const session = wx.getStorageSync(SESSION_KEY) || {}
    if (!session.token || !session.code || session.code !== query.code) {
      wx.reLaunch({ url: '/pages/home/home' })
      return
    }
    this.code = session.code
    this.token = session.token
    this.polling = true
    this.poll()
  },
  onUnload() {
    this.polling = false
  },
  poll() {
    if (!this.polling) return
    const since = this.data.s ? this.data.s.version : 0
    api.poll(this.code, this.token, since).then((body) => {
      this.apply(body.state)
      this.poll()
    }).catch((err) => {
      const message = (err && err.error) || '连接中断'
      if (message === '不在这个房间里' || message === '没有这个房间') {
        this.polling = false
        this.setData({ error: message, ready: true })
        return
      }
      this.setData({ error: message })
      setTimeout(() => this.poll(), 1200)
    })
  },
  apply(state) {
    if (!state) return
    if (this.data.s && state.version < this.data.s.version) return
    this.setData({ s: state, ready: true, error: '' })
  },
  act(promise) {
    if (this._busy) return
    this._busy = true
    promise.then((body) => {
      this._busy = false
      if (body && body.state) this.apply(body.state)
    }).catch((err) => {
      this._busy = false
      wx.showToast({ title: (err && err.error) || '没发出去', icon: 'none' })
    })
  },
  onCopy() {
    if (!this.data.s) return
    wx.setClipboardData({ data: this.data.s.code })
  },
  onStart() {
    this.act(api.start(this.code, this.token))
  },
  onLeave() {
    this.act(api.leave(this.code, this.token).then((body) => {
      wx.removeStorageSync(SESSION_KEY)
      this.polling = false
      wx.reLaunch({ url: '/pages/home/home' })
      return body
    }))
  },
  onDraft(e) {
    const draft = e.detail.value || ''
    this.setData({ draft, count: String(draft).trim().length })
  },
  onDescribe() {
    const text = String(this.data.draft || '').trim()
    if (!text) {
      wx.showToast({ title: '请先写一句描述', icon: 'none' })
      return
    }
    this.act(api.describe(this.code, this.token, text).then((body) => {
      this.setData({ draft: '', count: 0 })
      return body
    }))
  },
  onSpoken() {
    this.act(api.describe(this.code, this.token, '').then((body) => {
      this.setData({ draft: '', count: 0 })
      return body
    }))
  },
  onSkipDescribe() {
    this.act(api.skipDescribe(this.code, this.token))
  },
  onVote(e) {
    this.act(api.vote(this.code, this.token, e.currentTarget.dataset.id))
  },
  onSkipVotes() {
    this.act(api.skipVotes(this.code, this.token))
  },
  onRevote() {
    this.act(api.revote(this.code, this.token))
  },
  onContinue() {
    this.act(api.continueGame(this.code, this.token))
  },
  onAgain() {
    this.act(api.again(this.code, this.token))
  },
  onHome() {
    wx.reLaunch({ url: '/pages/home/home' })
  }
})
