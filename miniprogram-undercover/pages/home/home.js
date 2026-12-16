'use strict'

Page({
  onStart() {
    wx.navigateTo({ url: '/pages/setup/setup' })
  },
  onRules() {
    wx.navigateTo({ url: '/pages/rules/rules' })
  }
})
