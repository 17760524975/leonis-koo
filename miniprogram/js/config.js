(function (root, factory) {
var C = factory();
root.TANGRAM_CONFIG = C;
if (typeof module !== 'undefined' && module.exports) module.exports = C;
})(typeof window !== 'undefined' ? window : globalThis, function () {
'use strict';
return {
version: 'v0.91',
BRAND: {
name: '方寸巧拼',
slogan: '四巧 · 七巧，拼出你的形状',
shareText: '方寸巧拼 · 一起来拼图！'
},
HOME_DECO: {
cy: 682,
cxOff: 14,
pieces: [
{ c: '#4FA8E0', pts: [[0, -167], [0, 82], [-143, 82]] },
{ c: '#63C88B', pts: [[22, -88], [22, 82], [151, 82]] },
{ c: '#FF8A5B', pts: [[-179, 102], [179, 102], [128, 175], [-128, 175]] },
{ c: '#A87BE8', pts: [[0, -167], [46, -150], [0, -133]] }
]
},
DESIGN: { w: 750, h: 1624 },
SAFE: { top: 88, bottom: 100 },
LAYOUT: {
topBarH: 112,
BOARD: { x: 8, y: 216, size: 734, h: 1132, bottom: 1348 },
PROGRESS: { x: 60, y: 954, w: 630, h: 16 },
PILE: {
cell: 8,
step: 12,
pad: 10,
jitter: 16,
minVisible: 0.58,
spanW: 700,
spanH: 348
},
TRAY: {
top: 958, bottom: 1338,
pad: 10
},
TRAY_OVERRIDE: {
tangram7: { top: 958, bottom: 1338 }
},
TOOLBAR: { y: 1372, w: 120, h: 100, gap: 16 },
BTN_EDGE: 2,
MIN_HIT: 88,
HOME: {
entryX: 104, entryW: 88, entryY0: 430, entryGap: 142,
entryIconScale: 2.2,
labelDy: 68, labelSize: 20,
startY: 1274, set4Y: 1030, set7Y: 1148,
setW: 408, setH: 100,
startGap: 126, setGap: 118
},
HUD: {
iconX: 96,
y0: 20,
rowGap: 66,
pillH: 56, pillDx: 6,
padL: 34, padR: 26,
fontSize: 30, fontWeight: '700',
textColor: '#4A3220',
pillFill: 'rgba(255,250,238,0.95)',
pillFillDark: 'rgba(255,250,238,0.95)',
pillStroke: 'rgba(201,168,118,0.95)',
border: 2.5,
plusR: 24, plusInset: 6, plusHit: 76, plusFill: '#5AA84A', plusPad: 34,
pillMinW: 172,
coinScale: 1.45, energyScale: 1.32,
rightAnchor: false
},
HUD_MIN: {
left: 32,
pillH: 42, rowGap: 50,
topPad: 2,
gapToCard: 20,
iconInset: 23, border: 2,
padL: 45, padR: 19,
fontSize: 27, subFontSize: 19,
minFontSize: 20,
fontWeight: '700',
maxW: 146,
textColor: '#4A3220',
pillFill: 'rgba(255,250,238,0.95)',
pillFillDark: 'rgba(255,250,238,0.95)',
pillStroke: 'rgba(201,168,118,0.95)',
coinScale: 0.90, energyScale: 0.82,
topShift: 0, rightAnchor: false
}
},
COLORS: {
bg: '#F7EBD7',
bgDeep: '#EFDDC2',
woodLine: 'rgba(176,132,86,0.14)',
card: '#FBF0DC',
cardEdge: '#D9B98A',
rim: '#FFFAEE',
face: '#F8E9CE',
board: '#FFFBF2',
text: '#4A3220',
textSub: '#8A7050',
textOn: '#FFF8EA',
btnText: '#5A3510',
gold: '#F5BE4E',
goldDeep: '#E29320',
goldEdge: '#B06F0C',
line: '#E4CCA6',
lineDeep: '#C9A876',
slotBg: 'rgba(122,88,52,0.07)',
disabledBg: '#EFE3CE',
disabledIcon: '#C4AE8C',
targetFill: '#F2E4CB',
targetEdge: '#B98F5E',
targetSilhouette: '#E6D3B4',
splitLine: 'rgba(120,90,56,0.45)',
track: '#EADCC2',
progressA: '#6FBF5A',
progressB: '#4E9E3C',
starOn: '#F5BE4E',
starOff: '#E4D2B2',
mask: 'rgba(58,38,22,0.46)',
snapRing: 'rgba(255,252,240,0.95)',
overlapFlash: '#E0574A',
shadow: 'rgba(96,64,32,0.18)',
shadowPiece: 'rgba(96,64,32,0.20)',
wood: '#8A5A33',
woodDark: '#6B4223',
woodLite: '#AC7C4C',
brass: '#E8C88F',
danger: '#D2553C',
dangerDeep: '#B23B28',
dangerEdge: '#8C2A1B',
ok: '#5AA84A',
okDeep: '#3F8A33',
info: '#4B85C4',
infoDeep: '#356CA6',
cream: '#FFF4D8',
iconLine: 'rgba(74,46,26,0.92)',
surface: 'rgba(255,250,238,0.97)',
surfaceHi: '#FFE9C4',
chipOff: 'rgba(246,232,208,0.97)',
disc: 'rgba(255,252,242,0.97)',
accentText: '#B4462C',
dangerText: '#C0392B',
textOnSurface: '#4A3220',
textOnSurfaceHi: '#8C3B22',
textOnChip: '#6B5233',
inkOnLight: '#3A2612',
pillBg: 'rgba(255,250,238,0.94)',
pillInk: '#5A3510'
},
CARD: {
radius: 34,
edgeW: 3,
edge: '#D9B98A',
rimW: 7,
topGlow: 'rgba(255,255,255,0.55)',
topGlowH: 0.22,
shadowBlur: 22,
shadowDy: 8,
shadow: 'rgba(96,64,32,0.20)'
},
BTN: {
rimW: 3,
edgeH: 7,
glossA: 0.30,
shadowBlur: 14,
shadowDy: 6,
tones: {
primary: { a: '#FFD873', b: '#F0A32B', edge: '#C27B12', ink: '#5A3510', rim: '#FFF6DC' },
danger: { a: '#E9714F', b: '#C7402B', edge: '#93291A', ink: '#FFF6E2', rim: '#FFE7CF' },
ok: { a: '#7CC766', b: '#4A9D3C', edge: '#357329', ink: '#FFF8E6', rim: '#E8F6D8' },
info: { a: '#77AFE2', b: '#3E7CBE', edge: '#2A5D93', ink: '#F6FAFF', rim: '#E1F0FF' },
secondary: { a: '#FFFCF3', b: '#F7E7C8', edge: '#E0C69A', ink: '#4A3220', rim: '#FFFFFF' }
}
},
ICON: {
sticker: true,
out: 1.5,
color: 'rgba(74,46,26,0.82)'
},
ICON_ART: {
enabled: true,
map: {
rank: { key: 'ic_rank', size: 32 },
online: { key: 'ic_online', size: 32 },
invite: { key: 'ic_invite', size: 32 },
gift: { key: 'ic_invite', size: 32 },
skin: { key: 'ic_skin', size: 32 },
gear: { key: 'ic_gear', size: 32 },
hint: { key: 'ic_hint', size: 32 },
coin: { key: 'ic_coin', size: 32 },
energy: { key: 'ic_energy', size: 32 },
heart: { key: 'ic_heart', size: 40 },
box: { key: 'ic_box', size: 72 }
},
offAlpha: 0.32,
star: { on: 'ic_star', off: 'ic_star_off', box: 2.02 }
},
FONT: {
body: '"Yuanti SC","YouYuan","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif',
display: '"QiaoDisplay","ZCOOL KuaiLe","Yuanti SC","YouYuan","PingFang SC",sans-serif',
displayFallback: '"Yuanti SC","YouYuan","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif',
file: 'assets/fonts/qiao-display.ttf',
family: 'QiaoDisplay'
},
PIECE: {
strokeW: 2,
seamBleed: 1.2,
highlightH: 1.5,
highlight: 'rgba(255,255,255,0.25)',
shadowBlur: 6,
shadowDy: 2
},
SNAP: {
vertex: 60,
grid: 65,
gridMax: 14,
switchHyst: 2,
breatheMs: 600,
pulseMs: 140,
ringMs: 180,
ringOffset: 4,
ringW: 4,
ringWEnd: 3,
ringAlpha: 0.95,
ringGlowAlpha: 0.42,
ringGlowBlur: 2.6,
vibrateMs: 8,
edge: 30,
edgeAngle: 6,
edgeMinOverlap: 0.3,
solDist: 120,
solAngle: 14
},
GESTURE: {
doubleTapMs: 300,
doubleTapMove: 10,
ringStep: 15,
ringSnap: 45,
handleVisual: 68,
handleRadius: 44,
handleOut: 22,
handleTapMove: 10
},
JUDGE: {
passCoverage: 0.99,
passOverflow: 0.01,
pairTol: 0.005,
lowCoverHint: 0.90,
missHintBelow: 0.99,
fitTol: 3.0,
minCoverage: 0.94,
pairOverlapTol: 0.004
},
FREE: {
on: true,
passDiff: 0.03,
nearDiff: 0.06,
bandCells: 2,
bandU: 0.083,
rawCapDiff: 0.25,
homeTol: 0.25,
inTol: 0.06,
holeTol: 0.20,
holeAbsTol: 0.018,
shapeTol: 0.22,
chunkR: 5,
chunkTol: 0.012,
tileTolU: 0.18,
tileMinFrac: 0.95,
inTolAlt: 0.18,
inPlaceTol: 0.12,
profiles: {},
autoDelay: 600,
cooldown: 2200,
failPenaltySec: 3,
diffHold: 1350,
dotGrid: 48,
dotAlpha: 0.10,
qcard: { dx: 16, dy: 30, w: 200, h: 230 },
hintZoom: true
},
STAR: { twoStarTimeFactor: 1.6, threeStarTimeFactor: 0.8 },
WIN: {
cardW: 620, cardH: 840, cy: 755,
streakY: 414, streakH: 54, streakX0: 96, streakX1: 654,
titleY: 462, titleSize: 29,
nameY: 474, nameSize: 19,
shapeY: 614, shapeBox: 196, shapeMax: 178,
starY: 744, starR: 21, starGap: 72,
statLabelY: 798, statValueY: 828,
rewardY: 874, rewardH: 52, rewardW: 500,
primaryY: 950, primaryH: 74, primaryW: 265, adMulW: 265, btnGap: 22,
row2Y: 1037, row2H: 64,
row3Y: 1108, row3H: 50
},
STREAK: { step: 5, coin: 60 },
RANK: {
tabs: ['全服榜', '好友榜', '本周榜'],
unit: ['★', '★', '★'],
useMock: false,
topN: 20,
list: { x: 92, w: 566, top: 584, step: 76, rowH: 68, rows: 7, h: 532 },
card: { w: 660, h: 1000, cy: 812 },
title: { y: 388, size: 40 },
info: { x: 92, w: 566, h: 42, y: 446, size: 20 },
tabsY: 495,
mine: { x: 92, w: 566, h: 110, y: 1140 },
foot: { y: 1252, size: 18 },
close: { y: 1372, r: 38 },
friendNote: '好友榜只显示已授权微信好友 · 数据来自微信关系链',
mock: {
0: [
{ n: '废的柴', v: 268, v2: 93, c: '#FF8A5B' },
{ n: '泡泡', v: 241, v2: 88, c: '#4FA8E0' },
{ n: '刘晓飞二大爷', v: 226, v2: 84, c: '#63C88B' },
{ n: '尼西ヾ゛26G', v: 189, v2: 71, c: '#A87BE8' },
{ n: 'wayne wong', v: 163, v2: 62, c: '#D96A9B' },
{ n: '彩云之川', v: 141, v2: 55, c: '#FFC53D' },
{ n: '木木不吃鱼', v: 120, v2: 47, c: '#3FB8B0' }
],
1: [
{ n: '木木不吃鱼', v: 246, v2: 86, c: '#3FB8B0' },
{ n: '小满', v: 198, v2: 74, c: '#A87BE8' },
{ n: '泡泡', v: 154, v2: 60, c: '#4FA8E0' },
{ n: '阿树', v: 121, v2: 48, c: '#FF8A5B' },
{ n: '彩云之川', v: 96, v2: 38, c: '#FFC53D' },
{ n: 'wayne wong', v: 71, v2: 29, c: '#D96A9B' },
{ n: '尼西ヾ゛26G', v: 60, v2: 24, c: '#63C88B' }
],
2: [
{ n: '连击王阿哲', v: 57, v2: 21, v3: 19, c: '#FF8A5B' },
{ n: '泡泡', v: 48, v2: 19, v3: 16, c: '#4FA8E0' },
{ n: '废的柴', v: 42, v2: 17, v3: 14, c: '#63C88B' },
{ n: '小满', v: 33, v2: 15, v3: 11, c: '#A87BE8' },
{ n: 'wayne wong', v: 27, v2: 13, v3: 9, c: '#D96A9B' },
{ n: '彩云之川', v: 18, v2: 9, v3: 6, c: '#FFC53D' },
{ n: '木木不吃鱼', v: 12, v2: 6, v3: 4, c: '#3FB8B0' }
]
}
},
CLOUD: {
enabled: true,
envId: 'cloud1-d4g6rm6duad5ba0aa',
fn: 'player',
pushDebounceMs: 3500,
pullOnBoot: true
},
PLAYER: {
nickMax: 12,
defaultName: '巧手',
authLabel: '使用微信昵称头像',
editLabel: '改昵称',
card: { w: 496, h: 160, dy: -166, avatarR: 46, gap: 20 },
authBtn: { w: 420, h: 96, dy: 0 },
rankAvatarR: 26
},
ADS: {
rewarded: {
unitId: '',
reviveOffer: 1
},
interstitial: {
unitId: '',
everyLevels: 3
}
},
ANIM: {
pressDown: 80,
pressUp: 120,
rotate: 120,
flip: 180,
grab: 100,
progressTween: 300,
panelFade: 200,
starStep: 120,
winShrink: 260,
winDelay: 640,
pageFade: 200,
hintShow: 3000
},
FLOWER: {
total: 1500,
budEnd: 90, bloomEnd: 400, settleEnd: 700,
overlayAt: 900, fadeEnd: 1500,
peakScale: 1.12,
main: { x: 375, y: 470, petals: 7, L: 88 },
satDelay: 45, satStart: 120, satDur: 240, satDist: 190, satYFactor: 0.82,
colors: ['#FF8A5B', '#4FA8E0', '#63C88B', '#A87BE8', '#D96A9B', '#FFC53D', '#3FB8B0'],
satellites: [
{ ang: -90, color: 1, size: 0.72, delay: 120 },
{ ang: -30, color: 5, size: 0.64, delay: 165 },
{ ang: 30, color: 2, size: 0.74, delay: 210 },
{ ang: 90, color: 4, size: 0.66, delay: 255 },
{ ang: 150, color: 3, size: 0.72, delay: 300 },
{ ang: 210, color: 6, size: 0.64, delay: 345 },
{ ang: -150, color: 3, size: 0.56, delay: 385 },
{ ang: 120, color: 0, size: 0.52, delay: 425 },
{ ang: 60, color: 2, size: 0.58, delay: 465 }
],
stream: {
from: 700,
gap0: 110,
gapMax: 520,
decay: 2600,
cycleEnd: 9000,
life: 1600,
minSize: 22, maxSize: 36,
petals: 5,
maxAlive: 16,
bandTop: 329,
bandTopMin: 150,
bandBottom: 1237,
bandBottomMax: 1360
}
},
WIN_FX: {
life: 8600,
fadeStart: 6.0,
fadeDur: 1.8,
drag: 1.35,
terminal: 300,
waves: [
{ at: 0, n: 14, sp: 290 },
{ at: 380, n: 30, sp: 340 },
{ at: 820, n: 48, sp: 390 },
{ at: 1340, n: 64, sp: 440 }
],
petalTotal: 3000,
petalColors: ['#C81D3A', '#E2405A', '#F26B80', '#FA9FB0', '#D22B45', '#F7CFD6'],
butterfly: [
{ w1: '#F49A16', w2: '#FFC24A', e: '#5A2A06', s: '#FFF3D6' },
{ w1: '#3E6FD8', w2: '#7CA6F2', e: '#12244D', s: '#DCE9FF' },
{ w1: '#F3E3F7', w2: '#FFF8FF', e: '#7A5C8E', s: '#CBA9DF' },
{ w1: '#EFC24E', w2: '#FADF8E', e: '#6C4B0A', s: '#FFF6D8' }
]
},
ECON: {
coinInit: 50,
starReward: [2, 3, 5],
coinWinAdMul: 10,
coinRevive: 80,
energyMax: 16,
energyInit: 16,
energyRecoverSec: 300,
energyCostLevel: 2,
freeEnergyPerDay: 3,
freeEnergyShare: 2,
freeEnergyAdMul: 5,
adSimMs: 1200,
adPerLevel: 3,
coinHint: 30
},
INVITE: {
needCleared: 4,
verifySec: 60,
maxPend: 12,
shareCdMs: 1200,
tiers: [
{ n: 1, coin: 30, hint: 1, label: '30 巧币 + 1 查找道具' },
{ n: 2, energy: 20, pstyle: 'neon', label: '20 体力 + 霓虹板件' },
{ n: 3, pstyle: 'crystal', bgfx: 'bubbles', label: '水晶板件 + 泡泡漂浮背景' },
{ n: 4, hint: 1, energy: 10, label: '1 查找道具 + 10 体力' },
{ n: 5, pstyle: 'jade', energy: 10, label: '玉石板件 + 10 体力' },
{ n: 6, hint: 1, coin: 50, label: '1 查找道具 + 50 巧币' },
{ n: 7, hint: 1, bgfx: 'petals', label: '1 查找道具 + 花瓣飘落背景' },
{ n: 8, pstyle: 'glow', hint: 1, label: '荧光板件 + 1 查找道具' }
]
},
ONLINE: {
persistSec: 15,
maxSec: 6 * 3600,
tiers: [
{ id: 'o1', at: 60, label: '1 分钟', energy: 6, coin: 5, hint: 0 },
{ id: 'o2', at: 300, label: '5 分钟', energy: 0, coin: 5, hint: 0 },
{ id: 'o3', at: 600, label: '10 分钟', energy: 6, coin: 5, hint: 0 },
{ id: 'o4', at: 1200, label: '20 分钟', energy: 0, coin: 10, hint: 0 },
{ id: 'o5', at: 2400, label: '40 分钟', energy: 6, coin: 0, hint: 1 },
{ id: 'o6', at: 3600, label: '60 分钟', energy: 20, coin: 10, hint: 1 }
]
},
HINT: {
coinCost: 30,
itemName: '查找道具',
labels: { place: '放这里', move: '移到此处', use: '用这块' }
},
TUTORIAL: {
on: true,
levels: 1,
freezeTimer: true,
ghostAlpha: 0.34,
textY: 74,
textSize: 26,
iconR: 30,
skipW: 116,
skipText: '跳过教学'
},
TIMER: {
fixedSec: 240,
minSec: 90,
maxSec: 240,
parFactor: 2.5,
hearts: 3,
reviveSec: 120,
warnSec: 20
},
FAIL_ANIM: {
flashMs: 360,
cardDelay: 460,
enterMs: 440,
heartMs: 700,
shardMs: 900,
bannerMs: 820
},
SKINS: {
warm: {
name: '暖木',
bg: '#F7EBD7', bgDeep: '#EFDDC2',
text: '#4A3220', textSub: '#8A7050',
gold: '#F5BE4E', goldDeep: '#E29320', goldEdge: '#B06F0C',
card: '#FBF0DC', line: '#E4CCA6', lineDeep: '#C9A876',
tint: null
},
mint: {
name: '薄荷',
bg: '#E9F7F1', bgDeep: '#D6EEE4',
text: '#4A3220', textSub: '#8A7050',
gold: '#F5BE4E', goldDeep: '#E29320', goldEdge: '#B06F0C',
card: '#FBF0DC', line: '#E4CCA6', lineDeep: '#C9A876',
tint: 'rgba(58,178,138,0.16)'
},
night: {
name: '夜空',
bg: '#E2E8FA', bgDeep: '#CFD8F0',
text: '#463A55', textSub: '#7C708E',
gold: '#F5BE4E', goldDeep: '#E29320', goldEdge: '#B06F0C',
card: '#FBF0DC', line: '#E4CCA6', lineDeep: '#C9A876',
tint: 'rgba(112,98,205,0.18)'
}
},
BG_FX: {
classic: { name: '暖木微光', desc: '原版柔光', mode: 'glow' },
bubbles: { name: '泡泡漂浮', desc: '彩色气泡上浮', mode: 'bubbles', price: 300 },
petals: { name: '花瓣飘落', desc: '花瓣随风飘落', mode: 'petals', price: 300 },
geometric: { name: '几何轻舞', desc: '碎片漂浮旋转', mode: 'geometric', price: 300 },
snow: { name: '初雪纷飞', desc: '白雪缓缓飘落', mode: 'snow', price: 300 },
firefly: { name: '萤火之森', desc: '林间点点萤火', mode: 'firefly', price: 300 }
},
BG_FX_PARTS: {
bubbles: { count: 32 },
petals: { count: 28 },
geometric: { count: 22 },
snow: { count: 62 },
firefly: { count: 40 }
},
PIECE_STYLES: {
classic: { name: '经典', desc: '纯色白边' },
wood: { name: '原木', desc: '木质纹理', price: 200 },
neon: { name: '霓虹', desc: '暗底发光', price: 200 },
crystal: { name: '水晶', desc: '通透高光棱面', price: 200 },
jade: { name: '玉石', desc: '温润云纹玉质', price: 200 },
glow: { name: '荧光', desc: '亮色柔光描边', price: 200 }
},
BOARD_BG: {
cream: { name: '奶油漆面', desc: '哑光暖白', veil: 'rgba(255,250,240,0.08)' },
felt: { name: '毛毡棉麻', desc: '细麻纹理', veil: 'rgba(255,246,226,0.34)', price: 200 },
cork: { name: '软木', desc: '颗粒软木', veil: 'rgba(255,247,232,0.40)', price: 200 },
oak: { name: '浅橡木', desc: '竖纹木片', veil: 'rgba(255,248,236,0.22)', price: 200 },
wood: { name: '木桌面', desc: '暖木台面', veil: 'rgba(255,246,230,0.30)', price: 200 },
clay: { name: '亚光陶土', desc: '赤陶素坯', veil: 'rgba(255,244,226,0.42)', price: 200 }
},
SFX_STYLES: {
wood: { name: '木质', desc: '梆子·笃', wave: 'sine', pitch: 1.00, decay: 1.00, bell: false },
bell: { name: '铃铛', desc: '铜钟余音', wave: 'triangle', pitch: 1.62, decay: 1.30, bell: true },
water: { name: '水滴', desc: '水滴清响', wave: 'sine', pitch: 1.34, decay: 0.72, bell: true },
retro: { name: '复古', desc: '8bit 街机', wave: 'square', pitch: 0.94, decay: 0.58, bell: false },
chime: { name: '风铃', desc: '铝管风铃', wave: 'sine', pitch: 1.90, decay: 1.85, bell: true },
marimba:{ name: '木琴', desc: '马林巴琴', wave: 'triangle', pitch: 1.15, decay: 0.62, bell: false },
bubble: { name: '泡泡', desc: '气泡啵啵', wave: 'sine', pitch: 1.55, decay: 0.42, bell: true },
synth: { name: '合成器', desc: '滤波锯齿', wave: 'sawtooth', pitch: 0.86, decay: 0.92, bell: false }
},
DARK_PAL: {
bg: '#101733', bgDeep: '#080D20', bgTop: '#1B2450',
text: '#F2F5FF', textSub: '#B9C6E6', textOn: '#FFFFFF', btnText: '#241700',
card: 'rgba(28,36,62,0.94)', cardEdge: 'rgba(170,190,235,0.28)', board: 'rgba(24,32,56,0.92)',
line: 'rgba(180,196,236,0.26)', lineDeep: 'rgba(180,196,236,0.45)',
gold: '#FFD166', goldDeep: '#FFB93D', goldEdge: '#E89B22',
disabledBg: 'rgba(255,255,255,0.08)', disabledIcon: 'rgba(200,212,240,0.35)',
targetFill: 'rgba(130,155,215,0.18)', targetEdge: '#A8BEF0', targetSilhouette: 'rgba(150,175,225,0.30)',
splitLine: 'rgba(190,208,245,0.65)', track: 'rgba(180,196,236,0.22)',
starOff: 'rgba(180,196,236,0.30)', slotBg: 'rgba(255,255,255,0.05)',
mask: 'rgba(6,10,24,0.68)', snapRing: 'rgba(255,255,255,0.98)',
shadow: 'rgba(0,0,0,0.32)', shadowPiece: 'rgba(0,0,0,0.40)',
surface: 'rgba(255,255,255,0.075)', surfaceHi: 'rgba(255,209,102,0.20)',
chipOff: 'rgba(255,255,255,0.10)', disc: 'rgba(255,255,255,0.16)',
accentText: '#FFC98A', dangerText: '#FF8B8B',
textOnSurface: '#F2F5FF', textOnSurfaceHi: '#FFD7A6',
textOnChip: '#E8EDF4', inkOnLight: '#202A36',
pillBg: 'rgba(10,15,24,0.62)', pillInk: '#F2F5FF'
},
HOME_VFX: {
titleGlow: true, titleStroke: 9,
ringPulseMs: 2600,
btnShineMs: 3200,
decoHalo: true, decoSparkN: 10,
titleFontFamily: '',
titleFill: '#FFF4D8', titleStroke: 10, titleStrokeColor: '#6B4223',
titleGlowColor: 'rgba(255,240,210,0.85)',
photoCrisp: true,
decoWithLogo: false
},
BGM: {
home: { name: '主页·暖阳' },
lv1: { name: '关卡 1 · Monkeys Spinning Monkeys' },
lv2: { name: '关卡 2 · Carefree' },
lv3: { name: '关卡 3 · we never（千年之后）' },
lv4: { name: '关卡 4 · Cheery Monday' },
scenes: ['lv1', 'lv2', 'lv3', 'lv4'],
levelsPerTrack: 5,
fadeMs: 320
},
SAVE_KEY: 'tangram_save_v1',
ART: {
enabled: true,
base: './assets/img/',
files: {
logo: 'logo.png',
home_bg: 'home_bg.jpg',
level_wall: 'level_wall.jpg',
play_wall: 'play_wall.jpg',
boot_bg: 'boot_bg.jpg',
board_cream: 'board_cream.jpg',
board_felt: 'board_felt.jpg',
board_cork: 'board_cork.jpg',
board_oak: 'board_oak.jpg',
board_wood: 'board_wood.jpg',
board_clay: 'board_clay.jpg',
ic_rank: 'ic_rank.png',
ic_online: 'ic_online.png',
ic_invite: 'ic_invite.png',
ic_skin: 'ic_skin.png',
ic_box: 'ic_box.png',
ic_hint: 'ic_hint.png',
ic_coin: 'ic_coin.png',
ic_star: 'ic_star.png',
ic_star_off: 'ic_star_off.png',
ic_energy: 'ic_energy.png',
ic_heart: 'ic_heart.png',
ic_gear: 'ic_gear.png'
}
},
BOOT_ART: {
src: { w: 1536, h: 2720 },
bar: { x0: 354, y0: 2303, x1: 1195, y1: 2354 },
logo: { w: 1000, cy: 404 },
pct: { right: 1027, cy: 2433, size: 46 },
pctColor: '#8B4109',
fillTop: '#FDCA4B', fillMid: '#FDC23A', fillLow: '#FBAA25', fillEnd: '#F1991D',
holdMs: 1400
},
HOME_LOGO: { w: 490, cy: 356 },
CARD_FADE: { h: 96 },
AUDIO: {
enabled: true,
base: './assets/audio/',
bgmPkg: 'audio-pkg/assets/audio/',
subpackage: 'audio',
files: {
sfx_tap: 'sfx_tap.wav',
sfx_pick: 'sfx_pick.wav',
sfx_snap: 'sfx_snap.wav',
sfx_fail: 'sfx_fail.wav',
sfx_win: 'sfx_win.wav',
sfx_timeup: 'sfx_timeup.wav'
},
bgm: {
home: 'bgm_home.mp3',
lv: ['bgm_lv1.mp3', 'bgm_lv2.mp3', 'bgm_lv3.mp3', 'bgm_lv4.mp3']
},
home: {
bpm: 100,
prog: [
{ b: 48, ch: [60, 64, 67] },
{ b: 55, ch: [59, 62, 67] },
{ b: 57, ch: [57, 60, 64] },
{ b: 53, ch: [57, 60, 65] },
{ b: 48, ch: [60, 64, 67] },
{ b: 55, ch: [59, 62, 67] },
{ b: 53, ch: [57, 60, 65] },
{ b: 55, ch: [59, 62, 67] }
],
arp: [0, 1, 2, 3, 2, 1, 0, 1],
melody: [
[0, 0, 76, 1], [0, 1, 79, 1], [0, 2, 81, 1.5],
[1, 0, 74, 1], [1, 1, 76, 0.5], [1, 1.5, 74, 0.5], [1, 2, 71, 1.5],
[2, 0, 72, 1], [2, 1, 76, 1], [2, 2, 81, 1], [2, 3, 79, 1],
[3, 0, 81, 1], [3, 1, 79, 1], [3, 2, 77, 0.5], [3, 2.5, 76, 1.5],
[4, 0, 79, 0.5], [4, 0.5, 81, 0.5], [4, 1, 84, 1], [4, 2, 81, 1], [4, 3, 79, 1],
[5, 0, 76, 1], [5, 1, 74, 0.5], [5, 1.5, 76, 0.5], [5, 2, 79, 1], [5, 3, 74, 1],
[6, 0, 81, 1], [6, 1, 79, 1], [6, 2, 76, 0.5], [6, 2.5, 74, 1.5],
[7, 0, 74, 1.5], [7, 1.5, 76, 0.5], [7, 2, 74, 2]
],
gain: { bass: 0.34, chord: 0.10, arp: 0.19, lead: 0.28 },
echo: { delay: 0.32, feedback: 0.24, wet: 0.22 }
},
bgmVolume: 0.55,
bgmDuckVolume: 0.20,
trim: { home: 1.70, bgm_home: 1.70, bgm_lv1: 1.53, bgm_lv2: 1.66, bgm_lv3: 0.65, bgm_lv4: 0.52 },
sfxVolume: 1.0,
sfxGain: { sfx_snap: 1.00, sfx_win: 0.95, sfx_pick: 0.85, sfx_tap: 0.72, sfx_fail: 0.72,
sfx_timeup: 0.95 },
fadeMs: 220,
tapGuardMs: 40,
snapVoices: 2
}
};
});
