(function (root, factory) {
var C = factory();
root.TANGRAM_CONFIG = C;
if (typeof module !== 'undefined' && module.exports) module.exports = C;
})(typeof window !== 'undefined' ? window : globalThis, function () {
'use strict';
return {
version: 'v0.145',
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
RENDER: {
pcMinDpr: 2, smoothing: 'high',
uiScaleOnWide: true, uiScaleMax: 1.25, uiScalePad: 120
},
LAYOUT: {
topBarH: 112,
BOARD: { x: 8, y: 216, size: 734, h: 1132, bottom: 1348 },
PROGRESS: { x: 60, y: 954, w: 630, h: 16 },
MSG: { y: 360 },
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
star: {
on: 'ic_star', off: 'ic_star_off', box: 2.02,
silver: 'ic_star_silver', bronze: 'ic_star_bronze'
}
},
FONT: {
story: '"PingFang SC","Heiti SC","Microsoft YaHei","Noto Sans CJK SC","Source Han Sans SC","Hiragino Sans GB",sans-serif',
body: '"PingFang SC","Heiti SC","Microsoft YaHei","Noto Sans CJK SC","Source Han Sans SC","Hiragino Sans GB",sans-serif',
display: '"PingFang SC","Heiti SC","Microsoft YaHei","Noto Sans CJK SC","Source Han Sans SC","Hiragino Sans GB",sans-serif',
displayFallback: '"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif',
singleWeight: false,
file: '',
family: ''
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
solAngle: 14,
freeOff: true,
overlapFrac: 0.65,
freeNear: 22,
freeNearV: 14,
freeNearTouch: 4,
freeNearAngle: 12,
freeNearOverlap: 0.28,
overlapSkip: 0.18,
hapticMs: 8
},
GESTURE: {
doubleTapMs: 360,
doubleTapMove: 14,
tapSlop: 8,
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
slotRelax: true,
slotTolU: 0.12,
slotTolAngle: 12,
passDiff: 0.03,
nearDiff: 0.06,
bandCells: 2,
bandU: 0.083,
rawCapDiff: 0.25,
rawAltCap: 0.13,
homeTol: 0.25,
inTol: 0.06,
holeTol: 0.20,
holeAbsTol: 0.021,
shapeTol: 0.12,
chunkR: 5,
chunkTol: 0.012,
tileTolU: 0.22,
tileMinFrac: 0.92,
tileMinAltFrac: 0.75,
inTolAlt: 0.18,
inTolAltAbs: 0.08,
inTolAltAbsMirror: 0.12,
gridTolDeg: 1.5,
altMinPieces: 4,
inPlaceTol: 0.08,
spinBadMax: 1,
relocMinU: 0.5,
wholeRot: 1,
profiles: {},
autoDelay: 600,
cooldown: 2200,
failPenaltySec: 0,
lastStepDiff: 0.10,
lastStepTip: '加油，只差最后一步啦',
lastStepTag: '',
diffOverlay: false,
diffHold: 1350,
dotGrid: 48,
dotAlpha: 0.10,
qcard: { dx: 16, dy: 30, w: 200, h: 230 },
hintZoom: true
},
STAR: { twoStarTimeFactor: 1.6, threeStarTimeFactor: 0.8 },
WIN: {
cardW: 620, cardH: 790, cy: 730,
streakY: 410, streakH: 54, streakX0: 116, streakX1: 646,
titleY: 432, titleSize: 29,
nameY: 470, nameSize: 19,
shapeY: 610, shapeBox: 196, shapeMax: 178,
starY: 740, starR: 21, starGap: 72,
statLabelY: 794, statValueY: 824,
rewardY: 870, rewardH: 52, rewardW: 500,
rewardAnimAt: 260, rewardAnimMs: 620,
mulAnimMs: 520, mulBurstMs: 700,
primaryY: 946, primaryH: 74, primaryW: 265, adMulW: 265, btnGap: 22,
row3Y: 1066, row3H: 50,
sideIconY: 730, sideIconS: 68,
sideIconL: 65, sideIconR: 685,
sideIconScale: 1.62,
shareIconColor: '#C17A2E'
},
STREAK: { step: 5, coin: 60 },
RANK: {
tabs: ['全国榜', '好友榜', '本周榜'],
unit: ['★', '★', '★'],
useMock: false,
topN: 100,
fetchTimeout: 6000,
cacheKey: 'tangram_rank_cache_v1',
list: { x: 92, w: 566, top: 632, step: 152, rowH: 136, rows: 4, h: 608,
row: {
rankCx: 56, avaCx: 150, nameX: 196, avaR: 34, medalH: 96,
nameSize: 26, subSize: 20, valSize: 28, rankSize: 30,
nameDy: -18, subDy: 20,
starR: 15, starBox: 2.02, vRight: 24, nameMax: 200, radius: 16
} },
view: { top: 522, bottom: 1085, pad: 12 },
bar: { x: 6, w: 6, pad: 4 },
starTier: {
0: [200, 100, 40],
2: [60, 30, 10]
},
starInk: ['#95580B', '#5E6A78', '#96522A', '#77654E'],
card: { w: 660, h: 1000, cy: 812 },
title: { y: 388, size: 40 },
info: { x: 92, w: 566, h: 42, y: 446, size: 20 },
tabsY: 495,
mine: { x: 92, w: 566, h: 110, y: 1140,
row: {
badgeCx: 44, badgeDy: -20, badgeR: 24, badgeSize: 22,
medalMax: 64, medalH: 58,
avaCx: 112, avaR: 30, nameX: 156, nameSize: 24, namePadR: 180,
valRight: 24, valSize: 22, starR: 14,
hintX: 24, hintDy: 30, hintSize: 18,
radius: 20, borderA: 0.35
} },
foot: { y: 1252, size: 18 },
close: { y: 1260, r: 38 },
friendNote: '好友榜只显示已授权微信好友 · 数据来自微信关系链',
friend: { pad: 16,
ss: 2,
card: true,
cardHint: '好友榜 · 按总星数排 · 通关的好友才会出现' },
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
DATA: {
epoch: 1
},
PLAYER: {
nickMax: 12,
defaultName: '巧手',
authLabel: '使用微信昵称头像',
editLabel: '改昵称',
card: { w: 496, h: 160, dy: -166, avatarR: 46, gap: 20 },
authBtn: { w: 420, h: 96, dy: 0 },
rankAvatarR: 26,
authRetryMs: 4 * 3600 * 1000,
rankAuthHint: '用微信头像昵称上榜',
rankAuthBtn: { w: 250, h: 56 }
},
ADS: {
rewarded: {
unitId: 'adunit-47753ec92cdf3bf5',
units: {
revive: 'adunit-47753ec92cdf3bf5',
hint: 'adunit-f2119517e8d93953',
coin10: 'adunit-fa3dc5c91fc0e285',
energy: 'adunit-e4b59e71a64b2218'
},
reviveOffer: 1,
devFallback: true
},
interstitial: {
unitId: '',
everyLevels: 3
}
},
SHARE: {
invite: '',
work: '',
theme: ''
},
SHARE_IMG: {
invite: 'assets/img/share_invite.jpg',
work: 'assets/img/share_work.jpg',
cover: 'assets/img/share_cover.jpg',
workLayout: {
clear: { x: 125, y: 38, w: 250, h: 232 },
stage: { cx: 250, cy: 156, w: 220, h: 190 },
footer: {
clear: { x: 132, y: 300, w: 236, h: 26 },
line1: { cx: 250, y: 313, size: 17, color: '#A6764A' },
line2: { cx: 250, y: 356, size: 27, color: '#5B3A20' }
}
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
WIN_CHECK: {
on: false,
delay: 110,
stroke: 340,
hold: 240,
yesAt: 430,
perfectAt: 430,
size: 190,
color: '#E23B2E',
halo: 'rgba(255,255,255,0.94)',
lineW: 22,
haloW: 34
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
stream: null
},
WIN_FX: {
life: 6200,
fadeStart: 4.8,
fadeDur: 1.4,
drag: 1.35,
terminal: 300,
waves: [
{ at: 0, n: 14 },
{ at: 380, n: 30 },
{ at: 820, n: 48 },
{ at: 1580, n: 64 }
],
petalTotal: 5200,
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
reviveMax: 1,
adSimMs: 1200,
adPerLevel: 3,
hintAdMax: 1,
coinHint: 30
},
INVITE: {
needCleared: 4,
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
stageW: 404,
stageH: 336,
stageOnUntil: 3,
demoMs: 4200,
handSize: 40,
handR: 25,
skipW: 116,
skipText: '跳过教学',
dotR: 7,
dotGap: 30
},
TIMER: {
fixedSec: 180,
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
home: { name: '主页 · 用户指定曲' },
lv1: { name: '关卡 · 关卡音乐' },
scenes: ['lv1'],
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
ic_star_silver: 'ic_star_silver.png',
ic_star_bronze: 'ic_star_bronze.png',
ic_energy: 'ic_energy.png',
ic_heart: 'ic_heart.png',
ic_gear: 'ic_gear.png',
ic_hand: 'ic_hand.png',
ic_medal1: 'ic_medal1.png',
ic_medal2: 'ic_medal2.png',
ic_medal3: 'ic_medal3.png',
share_work: 'share_work.jpg'
}
},
BOOT_ART: {
src: { w: 1536, h: 2720 },
bar: { x0: 354, y0: 2303, x1: 1195, y1: 2354 },
logo: { w: 1000, cy: 404 },
pct: { right: 1027, cy: 2433, size: 46 },
pctColor: '#8B4109',
fillTop: '#FDCA4B', fillMid: '#FDC23A', fillLow: '#FBAA25', fillEnd: '#F1991D',
minMs: 2200,
tailMs: 320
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
sfx_timeup: 'sfx_timeup.wav',
sfx_coin: 'sfx_coin.wav',
sfx_mul: 'sfx_mul.wav',
sfx_yes: 'sfx_yes.wav',
sfx_perfect: 'sfx_perfect.wav'
},
bgm: {
home: 'bgm_home.mp3',
lv: ['bgm_lv.mp3']
},
bgmVolume: 0.55,
bgmDuckVolume: 0.20,
trim: { home: 0.58, bgm_home: 0.58, bgm_lv: 0.42 },
sfxVolume: 1.0,
sfxGain: { sfx_snap: 1.00, sfx_win: 0.95, sfx_pick: 0.85, sfx_tap: 0.72, sfx_fail: 0.72,
sfx_timeup: 0.95, sfx_coin: 0.90,
sfx_mul: 0.95,
sfx_yes: 1.00,
sfx_perfect: 0.95 },
fadeMs: 220,
tapGuardMs: 40,
snapVoices: 2
}
};
});
