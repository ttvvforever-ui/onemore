'use strict'

const { SERVER_BASE } = require('./config')

function request(method, path, data, token, timeout) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: SERVER_BASE + path,
      method,
      data: data || {},
      timeout: timeout || 10000,
      header: {
        'Content-Type': 'application/json',
        'X-Token': token || ''
      },
      success(res) {
        const body = res.data || {}
        if (res.statusCode >= 200 && res.statusCode < 300) resolve(body)
        else reject(body.error ? body : { error: '请求失败' })
      },
      fail() {
        reject({ error: '连不上服务器' })
      }
    })
  })
}

function poll(code, token, since) {
  const stamp = Date.now()
  const path = '/api/poll?code=' + encodeURIComponent(code) + '&since=' + since + '&t=' + stamp
  return request('GET', path, {}, token, 25000)
}

module.exports = {
  SERVER_BASE,
  health() {
    return request('GET', '/api/health?t=' + Date.now(), {}, '', 4000)
  },
  create(name) {
    return request('POST', '/api/rooms', { name })
  },
  join(code, name) {
    return request('POST', '/api/join', { code, name })
  },
  resume(code, token) {
    return request('POST', '/api/resume', { code }, token)
  },
  leave(code, token) {
    return request('POST', '/api/leave', { code }, token)
  },
  start(code, token) {
    return request('POST', '/api/start', { code }, token)
  },
  describe(code, token, text) {
    return request('POST', '/api/describe', { code, text }, token)
  },
  skipDescribe(code, token) {
    return request('POST', '/api/skip-describe', { code }, token)
  },
  vote(code, token, targetId) {
    return request('POST', '/api/vote', { code, targetId }, token)
  },
  skipVotes(code, token) {
    return request('POST', '/api/skip-votes', { code }, token)
  },
  revote(code, token) {
    return request('POST', '/api/revote', { code }, token)
  },
  continueGame(code, token) {
    return request('POST', '/api/continue', { code }, token)
  },
  again(code, token) {
    return request('POST', '/api/again', { code }, token)
  },
  poll
}
