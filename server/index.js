'use strict'

const http = require('http')
const os = require('os')
const { createStore } = require('./rules')

const POLL_MS = 20000

function listen(port, host) {
  const bindHost = host || '0.0.0.0'
  if (String(bindHost).indexOf(':') !== -1) {
    return Promise.reject(new Error('IPv6 is not supported'))
  }
  const store = createStore()
  const waiters = []
  const server = http.createServer((req, res) => {
    handle(req, res, store, waiters).catch((err) => {
      if (res.writableEnded) return
      send(res, 400, { error: err && err.message === 'json' ? '请求格式不对' : '请求失败' })
    })
  })
  return new Promise((resolve, reject) => {
    server.listen({ port: port, host: bindHost }, () => {
      const addr = server.address()
      if (!addr || addr.family === 'IPv6' || addr.family === 6) {
        server.close(() => reject(new Error('IPv6 is not supported')))
        return
      }
      resolve(server)
    })
    server.on('error', reject)
  })
}

function send(res, status, body) {
  if (res.writableEnded) return
  const data = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, X-Token'
  })
  res.end(data)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > 100000) {
        reject(new Error('json'))
        req.destroy()
      } else {
        chunks.push(chunk)
      }
    })
    req.on('end', () => {
      if (!Buffer.concat(chunks).length) {
        resolve({})
        return
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch (err) {
        reject(new Error('json'))
      }
    })
    req.on('error', () => reject(new Error('json')))
  })
}

function tokenOf(req, body) {
  const header = req.headers['x-token']
  if (header) return String(header)
  if (body && body.token) return String(body.token)
  return ''
}

function wake(waiters, store, code) {
  const pending = waiters.filter((waiter) => waiter.code === code)
  pending.forEach((waiter) => {
    const snap = store.snapshot(waiter.code, waiter.token)
    if (!snap.ok) replyWaiter(waiter, 400, { error: snap.error })
    else replyWaiter(waiter, 200, { state: snap.state })
  })
  for (let i = waiters.length - 1; i >= 0; i -= 1) {
    if (waiters[i].done) waiters.splice(i, 1)
  }
}

function replyWaiter(waiter, status, body) {
  if (waiter.done) return
  waiter.done = true
  clearTimeout(waiter.timer)
  send(waiter.res, status, body)
}

async function handle(req, res, store, waiters) {
  if (req.method === 'OPTIONS') {
    send(res, 204, {})
    return
  }
  const url = new URL(req.url, 'http://127.0.0.1')
  const path = url.pathname
  if (req.method === 'GET' && path === '/api/health') {
    send(res, 200, { ok: true })
    return
  }
  if (req.method === 'GET' && path === '/api/poll') {
    poll(req, res, store, waiters, url)
    return
  }
  if (req.method !== 'POST') {
    send(res, 404, { error: '没有这个接口' })
    return
  }
  const body = await readBody(req)
  const token = tokenOf(req, body)
  const code = body.code
  let result = null
  if (path === '/api/rooms') result = store.create(body.name)
  else if (path === '/api/join') result = store.join(code, body.name)
  else if (path === '/api/resume') result = store.resume(code, token)
  else if (path === '/api/leave') result = store.leave(code, token)
  else if (path === '/api/start') result = store.start(code, token)
  else if (path === '/api/describe') result = store.describe(code, token, body.text)
  else if (path === '/api/skip-describe') result = store.skipDescribe(code, token)
  else if (path === '/api/vote') result = store.vote(code, token, body.targetId)
  else if (path === '/api/skip-votes') result = store.skipVotes(code, token)
  else if (path === '/api/revote') result = store.revote(code, token)
  else if (path === '/api/continue') result = store.continueGame(code, token)
  else if (path === '/api/again') result = store.again(code, token)
  else {
    send(res, 404, { error: '没有这个接口' })
    return
  }
  if (!result.ok) {
    send(res, 400, { error: result.error })
    return
  }
  if (code) wake(waiters, store, String(code).trim().toUpperCase())
  else if (result.state && result.state.code) wake(waiters, store, result.state.code)
  send(res, 200, { token: result.token, state: result.state })
}

function poll(req, res, store, waiters, url) {
  const code = url.searchParams.get('code') || ''
  const token = tokenOf(req, null)
  const since = Number(url.searchParams.get('since') || 0)
  const hit = store.touch(code, token)
  if (!hit) {
    send(res, 400, { error: '不在这个房间里' })
    return
  }
  const snap = store.snapshot(code, token)
  if (!snap.ok) {
    send(res, 400, { error: snap.error })
    return
  }
  if (snap.state.version > since) {
    send(res, 200, { state: snap.state })
    return
  }
  const waiter = {
    code: snap.state.code,
    token,
    res,
    done: false,
    timer: null
  }
  waiter.timer = setTimeout(() => {
    const again = store.snapshot(waiter.code, waiter.token)
    if (!again.ok) replyWaiter(waiter, 400, { error: again.error })
    else replyWaiter(waiter, 200, { state: again.state })
    const index = waiters.indexOf(waiter)
    if (index >= 0) waiters.splice(index, 1)
  }, POLL_MS)
  waiters.push(waiter)
  res.on('close', () => {
    if (waiter.done) return
    waiter.done = true
    clearTimeout(waiter.timer)
    const index = waiters.indexOf(waiter)
    if (index >= 0) waiters.splice(index, 1)
  })
}

function isDottedIPv4(address) {
  if (!address || address.indexOf(':') !== -1) return false
  const parts = address.split('.')
  if (parts.length !== 4) return false
  for (let i = 0; i < parts.length; i += 1) {
    if (!/^\d{1,3}$/.test(parts[i])) return false
    const n = Number(parts[i])
    if (n > 255) return false
  }
  return true
}

function lanUrls(port) {
  const urls = []
  const nets = os.networkInterfaces()
  Object.keys(nets).forEach((name) => {
    ;(nets[name] || []).forEach((net) => {
      if (!net || net.internal) return
      if (net.family !== 'IPv4' && net.family !== 4) return
      if (!isDottedIPv4(net.address)) return
      urls.push('http://' + net.address + ':' + port)
    })
  })
  return urls
}

if (require.main === module) {
  const port = Number(process.env.PORT || 8787)
  listen(port, '0.0.0.0').then(() => {
    console.log('谁是卧底 server')
    console.log('本机模拟器  http://127.0.0.1:' + port)
    lanUrls(port).forEach((url) => {
      console.log('手机用这个  ' + url)
    })
    console.log('把手机用的地址写进 miniprogram-undercover/utils/config.js 的 SERVER_BASE')
    console.log('真机预览：微信开发者工具 → 详情 → 本地设置 → 勾选「不校验合法域名、web-view（业务域名）、TLS 版本以及 HTTPS 证书」')
  })
}

module.exports = {
  listen
}
