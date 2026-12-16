'use strict'

// 模拟器可以先用 127.0.0.1。
// 真机必须改成运行 `node server/index.js` 时打印的「手机用这个」地址，
// 例如 http://192.168.1.8:8787 。手机和电脑要在同一个 Wi-Fi。
const SERVER_BASE = 'http://127.0.0.1:8787'

module.exports = {
  SERVER_BASE
}
