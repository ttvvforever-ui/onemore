'use strict'

// Similar-but-different pairs. Which side is the civilian word is chosen per game.
const PAIRS = [
  ['牛奶', '豆浆'],
  ['橙子', '橘子'],
  ['包子', '饺子'],
  ['枕头', '抱枕'],
  ['唇膏', '口红'],
  ['地铁', '公交'],
  ['毛巾', '浴巾'],
  ['蝴蝶', '蜜蜂'],
  ['汉堡', '三明治'],
  ['咖啡', '奶茶'],
  ['铅笔', '钢笔'],
  ['围巾', '丝巾'],
  ['西瓜', '哈密瓜'],
  ['拖鞋', '凉鞋'],
  ['蛋糕', '面包'],
  ['耳机', '音响'],
  ['雨伞', '阳伞'],
  ['辣椒', '花椒'],
  ['篮球', '足球'],
  ['玫瑰', '月季'],
  ['可乐', '雪碧'],
  ['火锅', '麻辣烫'],
  ['高铁', '火车'],
  ['海豚', '鲸鱼'],
  ['吉他', '尤克里里'],
  ['保安', '保镖'],
  ['眉毛', '睫毛'],
  ['啤酒', '白酒'],
  ['墨镜', '眼镜'],
  ['草莓', '樱桃'],
  ['洗发水', '沐浴露'],
  ['米饭', '面条']
]

function randIndex(rand, size) {
  let x = Number(rand())
  if (!(x >= 0)) x = 0
  if (x >= 1) x = 0.999999
  return Math.floor(x * size)
}

function pickPair(rng) {
  const rand = typeof rng === 'function' ? rng : Math.random
  const pair = PAIRS[randIndex(rand, PAIRS.length)]
  const flip = rand() < 0.5
  if (flip) {
    return { civilian: pair[0], undercover: pair[1] }
  }
  return { civilian: pair[1], undercover: pair[0] }
}

module.exports = {
  PAIRS,
  pickPair
}
