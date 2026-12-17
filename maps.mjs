// 三张地图与每图 3 组预设安全布局（纯数据，无 DOM，可 Node 导入）
// 坐标与尺寸共享 3600×2400；清场方向固定从左向右，回收区在右侧。

const BOUNDARY = [
  { x: 0, y: 0, w: 3600, h: 50, kind: 'boundary' },
  { x: 0, y: 2350, w: 3600, h: 50, kind: 'boundary' },
  { x: 0, y: 0, w: 50, h: 2400, kind: 'boundary' },
  { x: 3540, y: 0, w: 60, h: 2400, kind: 'boundary' },
];

const BANK_WALLS = [
  { x: 3120, y: 806, w: 400, h: 14, kind: 'barrier' },
  { x: 3120, y: 1700, w: 400, h: 14, kind: 'barrier' },
];

// 宽门 + 轻围栏捷径（三图共用同一规则，门洞 y=1100..1300）
const EAST_GATE = [
  { x: 2560, y: 50, w: 40, h: 1050, kind: 'wall' },
  { x: 2560, y: 1300, w: 40, h: 500, kind: 'wall' },
  { x: 2560, y: 1800, w: 40, h: 300, kind: 'fence' },
  { x: 2560, y: 2100, w: 40, h: 250, kind: 'wall' },
];

const COMMON_NO_SPAWN = [
  { x: 190, y: 1010, w: 580, h: 480, label: '起点与三挂初始化区' },
  { x: 2380, y: 1030, w: 340, h: 350, label: '宽门接近/拉直区' },
  { x: 2890, y: 790, w: 230, h: 930, label: '回收区入口' },
];

const YARD_WALLS = [
  ...BOUNDARY,
  // 集装箱障碍
  { x: 700, y: 420, w: 300, h: 140, kind: 'container', tint: 0 },
  { x: 700, y: 1840, w: 300, h: 140, kind: 'container', tint: 1 },
  { x: 1150, y: 620, w: 150, h: 300, kind: 'container', tint: 1 },
  { x: 1150, y: 1480, w: 150, h: 300, kind: 'container', tint: 0 },
  { x: 1600, y: 360, w: 340, h: 130, kind: 'container', tint: 2 },
  { x: 1600, y: 1900, w: 340, h: 130, kind: 'container', tint: 0 },
  { x: 2050, y: 720, w: 130, h: 300, kind: 'container', tint: 2 },
  { x: 2050, y: 1380, w: 130, h: 300, kind: 'container', tint: 1 },
  { x: 2820, y: 300, w: 150, h: 330, kind: 'container', tint: 1 },
  { x: 2820, y: 1760, w: 150, h: 330, kind: 'container', tint: 2 },
  // 黄黑低障
  { x: 930, y: 1020, w: 160, h: 26, kind: 'barrier' },
  { x: 1430, y: 1400, w: 160, h: 26, kind: 'barrier' },
  ...EAST_GATE,
  ...BANK_WALLS,
];

const LOOP_WALLS = [
  ...BOUNDARY,
  // 中央回形岛：上下两排交错，形成内圈连续反向弯；外圈沿北侧开阔通过
  { x: 1000, y: 700, w: 300, h: 800, kind: 'container', tint: 0 },
  { x: 1600, y: 1000, w: 250, h: 800, kind: 'container', tint: 1 },
  { x: 2150, y: 700, w: 150, h: 600, kind: 'container', tint: 2 },
  // 外圈接近门口前有转弯，为满载尾货保留额外净空。
  { x: 2560, y: 50, w: 40, h: 950, kind: 'wall' },
  { x: 2560, y: 1400, w: 40, h: 400, kind: 'wall' },
  { x: 2560, y: 1800, w: 40, h: 300, kind: 'fence' },
  { x: 2560, y: 2100, w: 40, h: 250, kind: 'wall' },
  ...BANK_WALLS,
];

const WAREHOUSE_WALLS = [
  ...BOUNDARY,
  // 北仓：上下长墙夹出可直穿取货廊道（西进东出）
  { x: 800, y: 260, w: 700, h: 100, kind: 'container', tint: 1 },
  { x: 800, y: 760, w: 700, h: 100, kind: 'container', tint: 0 },
  // 南仓：另一条可直穿取货廊道
  { x: 1200, y: 1600, w: 700, h: 100, kind: 'container', tint: 2 },
  { x: 1200, y: 2100, w: 700, h: 100, kind: 'container', tint: 1 },
  // 中央连接路上的低矮货柜，主路仍保持宽直
  { x: 1550, y: 950, w: 300, h: 120, kind: 'container', tint: 2 },
  { x: 1700, y: 1350, w: 300, h: 120, kind: 'container', tint: 0 },
  ...EAST_GATE,
  ...BANK_WALLS,
];

const YARD_BASE_CORRIDOR = {
  half: 85,
  pts: [[420, 1250], [2460, 1200], [2650, 1200], [3300, 1200]],
};

const LOOP_CORRIDORS = [
  // 外圈：北侧开阔长路，重载优先
  {
    half: 85,
    pts: [[420, 1250], [760, 800], [780, 450], [2430, 450], [2430, 1200], [2650, 1200], [3300, 1200]],
  },
  // 内圈：连续反向弯，低速满载可通过
  {
    half: 75,
    pts: [
      [420, 1250], [700, 1250], [820, 1700], [1400, 1700], [1550, 850],
      [1975, 850], [2075, 1700], [2320, 1700], [2430, 1200], [2650, 1200], [3300, 1200],
    ],
  },
];

const WAREHOUSE_CORRIDORS = [
  // 中央基础通路
  { half: 85, pts: [[420, 1250], [2460, 1200], [2650, 1200], [3300, 1200]] },
  // 北仓取货廊道
  {
    half: 75,
    pts: [[420, 1250], [600, 560], [820, 560], [1500, 560], [2430, 560], [2430, 1200], [2650, 1200], [3300, 1200]],
  },
  // 南仓取货廊道
  {
    half: 75,
    pts: [[420, 1250], [650, 1800], [1000, 1900], [1200, 1900], [1900, 1900], [2200, 1900], [2430, 1200], [2650, 1200], [3300, 1200]],
  },
];

const YARD_ROADS = [
  { pts: [[420, 1250], [2460, 1200], [2650, 1200], [3300, 1200]], width: 170, dashed: true },
];

const LOOP_ROADS = [
  { pts: [[420, 1250], [760, 800], [780, 450], [2430, 450], [2430, 1200], [2650, 1200], [3300, 1200]], width: 180 },
  {
    pts: [[420, 1250], [700, 1250], [820, 1700], [1400, 1700], [1550, 850], [1975, 850], [2075, 1700], [2320, 1700], [2430, 1200]],
    width: 150,
    dashed: true,
  },
];

const WAREHOUSE_ROADS = [
  { pts: [[420, 1250], [2430, 1200], [2650, 1200], [3300, 1200]], width: 180 },
  { pts: [[420, 1250], [600, 560], [820, 560], [1500, 560], [2430, 560], [2430, 1200]], width: 130, dashed: true },
  { pts: [[420, 1250], [650, 1800], [1000, 1900], [1200, 1900], [1900, 1900], [2200, 1900], [2430, 1200]], width: 130, dashed: true },
];

const yardEscape = [
  { type: 'scrap', x: 1060, y: 1800 },
  { type: 'light', x: 1320, y: 1150 },
  { type: 'heavy', x: 1730, y: 820 },
  { type: 'light', x: 2010, y: 1180 },
  { type: 'scrap', x: 2280, y: 940 },
  { type: 'light', x: 2860, y: 1000 },
  { type: 'heavy', x: 2760, y: 1980 },
  { type: 'light', x: 3340, y: 1960 },
  { type: 'scrap', x: 2400, y: 620 },
];

const yardPractice = [
  { type: 'light', x: 650, y: 1000 },
  { type: 'heavy', x: 760, y: 1450 },
  { type: 'scrap', x: 900, y: 1180 },
  { type: 'light', x: 560, y: 1650 },
  { type: 'heavy', x: 980, y: 880 },
  { type: 'scrap', x: 1080, y: 1620 },
];

const loopEscapeSpots = [
  { x: 1400, y: 470 },
  { x: 2000, y: 470 },
  { x: 1250, y: 2050 },
  { x: 2200, y: 2050 },
  { x: 1500, y: 1700 },
  { x: 1750, y: 850 },
  { x: 2050, y: 900 },
  { x: 2850, y: 850 },
  { x: 2850, y: 1500 },
];

const loopPracticeSpots = [
  { x: 700, y: 900 },
  { x: 900, y: 1450 },
  { x: 1500, y: 2050 },
  { x: 1750, y: 850 },
  { x: 2050, y: 1600 },
  { x: 2850, y: 1000 },
];

const warehouseEscapeSpots = [
  { x: 950, y: 470 },
  { x: 1250, y: 650 },
  { x: 1450, y: 470 },
  { x: 1350, y: 1950 },
  { x: 1650, y: 1800 },
  { x: 1850, y: 1990 },
  { x: 2250, y: 1050 },
  { x: 2850, y: 900 },
  { x: 2850, y: 1500 },
];

const warehousePracticeSpots = [
  { x: 700, y: 900 },
  { x: 1450, y: 1150 },
  { x: 2100, y: 800 },
  { x: 650, y: 1750 },
  { x: 2300, y: 1650 },
  { x: 2850, y: 1250 },
];

const withTypes = (spots, types) => spots.map((s, i) => ({ type: types[i], x: s.x, y: s.y }));

/* ---------------- 雪山峡湾 ----------------
 * 水域与岩壁都用低顶点多边形：绘制、碰撞、走廊校验与接挂视线共用同一组 points。
 * 湖泊整体在西南，峡湾从北边缘伸入内陆，山体在西北与正北；道路从起点沿
 * 湖岸与山脚绕到右侧回收区，中间 y≈740 的北侧支路用于取货看雪山。
 */
function ribbonPolygon(center, halfWidths) {
  const left = [];
  const right = [];
  for (let i = 0; i < center.length; i++) {
    const p = center[i];
    const a = center[Math.max(0, i - 1)];
    const b = center[Math.min(center.length - 1, i + 1)];
    let dx = b[0] - a[0];
    let dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    dx /= l;
    dy /= l;
    const nx = -dy;
    const ny = dx;
    const hw = halfWidths[i];
    left.push([Math.round(p[0] + nx * hw), Math.round(p[1] + ny * hw)]);
    right.push([Math.round(p[0] - nx * hw), Math.round(p[1] - ny * hw)]);
  }
  return left.concat(right.reverse());
}

const FJORD_CHANNEL = ribbonPolygon(
  [
    [2760, 0], [2850, 180], [2980, 380], [2900, 520],
    [2790, 640], [2830, 800], [2840, 930], [2820, 1000],
  ],
  [150, 175, 180, 160, 145, 125, 80, 25],
);

const FJORD_LAKE = [
  [700, 1700], [740, 1580], [850, 1490], [1000, 1450], [1180, 1440],
  [1380, 1460], [1560, 1500], [1740, 1560], [1860, 1650], [1910, 1770],
  [1890, 1900], [1810, 2010], [1680, 2080], [1500, 2120], [1300, 2130],
  [1100, 2100], [930, 2030], [820, 1930], [750, 1830], [700, 1750],
];

const FJORD_MASSIF = [
  [60, 60], [1480, 60], [1460, 170], [1340, 235], [1390, 330],
  [1300, 430], [1230, 520], [1090, 500], [980, 575], [840, 600],
  [700, 565], [560, 640], [430, 605], [300, 535], [200, 435],
  [120, 315], [60, 180],
];

const FJORD_RIDGE = [
  [1740, 60], [2400, 60], [2380, 175], [2270, 300], [2160, 385],
  [2040, 405], [1920, 345], [1840, 255], [1790, 160],
];

const FJORD_WEST_CLIFF = [
  [2605, 230], [2735, 235], [2780, 345], [2800, 470],
  [2740, 560], [2635, 500], [2605, 390],
];

const FJORD_EAST_CLIFF = [
  [3100, 260], [3290, 235], [3360, 360], [3320, 520],
  [3160, 650], [3020, 590], [3080, 460],
];

const FJORD_GATE = [
  { x: 2560, y: 50, w: 40, h: 950, kind: 'wall' },
  { x: 2560, y: 1400, w: 40, h: 400, kind: 'wall' },
  { x: 2560, y: 1800, w: 40, h: 300, kind: 'fence' },
  { x: 2560, y: 2100, w: 40, h: 250, kind: 'wall' },
];

const FJORD_WALLS = [
  ...BOUNDARY,
  ...FJORD_GATE,
  ...BANK_WALLS,
  { points: FJORD_MASSIF, kind: 'rock' },
  { points: FJORD_RIDGE, kind: 'rock' },
  { points: FJORD_WEST_CLIFF, kind: 'rock' },
  { points: FJORD_EAST_CLIFF, kind: 'rock' },
  { points: FJORD_LAKE, kind: 'water' },
  { points: FJORD_CHANNEL, kind: 'water' },
];

const FJORD_NO_SPAWN = [
  COMMON_NO_SPAWN[0],
  { x: 2380, y: 1030, w: 340, h: 350, label: '宽门接近/拉直区' },
  COMMON_NO_SPAWN[2],
];

const FJORD_ROADS = [
  { pts: [[420, 1250], [2380, 1200], [2650, 1200], [3300, 1200]], width: 190, dashed: true },
  {
    pts: [
      [420, 1250], [560, 1190], [660, 1040], [760, 880], [900, 790], [1100, 748],
      [1400, 742], [1650, 752], [1820, 805], [1960, 900], [2060, 1040],
      [2200, 1150], [2380, 1200],
    ],
    width: 160,
    dashed: true,
  },
];

const FJORD_CORRIDORS = [
  { half: 85, pts: [[420, 1250], [2460, 1200], [2650, 1200], [3300, 1200]] },
  {
    half: 75,
    pts: [
      [420, 1250], [560, 1190], [660, 1040], [760, 880], [900, 790], [1100, 748],
      [1400, 742], [1650, 752], [1820, 805], [1960, 900], [2060, 1040],
      [2200, 1150], [2380, 1200], [2650, 1200], [3300, 1200],
    ],
  },
];

// 固定地景：三组布局共用，只有货物组合与少量可推物位置变化。
const FJORD_PINES = [
  { kind: 'snowpine', x: 980, y: 630, rot: 0.08 },
  { kind: 'pine', x: 1160, y: 616, rot: -0.12 },
  { kind: 'snowpine', x: 1380, y: 620, rot: 0.16 },
  { kind: 'pine', x: 1600, y: 630, rot: 0.04 },
  { kind: 'snowpine', x: 1810, y: 672, rot: -0.1 },
  { kind: 'pine', x: 900, y: 930, rot: 0.1 },
  { kind: 'snowpine', x: 1080, y: 900, rot: -0.06 },
  { kind: 'pine', x: 1270, y: 895, rot: 0.14 },
  { kind: 'snowpine', x: 1520, y: 905, rot: -0.16 },
  { kind: 'pine', x: 1780, y: 945, rot: 0.06 },
  { kind: 'pine', x: 2280, y: 1430, rot: -0.08 },
  { kind: 'snowpine', x: 300, y: 1580, rot: 0.12 },
  { kind: 'pine', x: 520, y: 1670, rot: -0.04 },
  { kind: 'snowpine', x: 590, y: 1900, rot: 0.1 },
  { kind: 'pine', x: 2010, y: 1450, rot: -0.14 },
  { kind: 'snowpine', x: 2090, y: 1620, rot: 0.18 },
  { kind: 'pine', x: 2060, y: 1820, rot: -0.1 },
  { kind: 'snowpine', x: 1940, y: 1995, rot: 0.06 },
  { kind: 'pine', x: 1660, y: 2200, rot: -0.18 },
  { kind: 'snowpine', x: 1010, y: 2210, rot: 0.14 },
];

const FJORD_ESCAPE_SPOTS = [
  { x: 1000, y: 1120 }, { x: 1260, y: 1280 }, { x: 1500, y: 1180 },
  { x: 1760, y: 1300 }, { x: 2020, y: 1160 }, { x: 2280, y: 1260 },
  { x: 1080, y: 760 }, { x: 1460, y: 760 }, { x: 1820, y: 780 },
];

const FJORD_PRACTICE_SPOTS = [
  { x: 880, y: 1180 }, { x: 1140, y: 1260 }, { x: 1420, y: 1150 },
  { x: 1680, y: 1270 }, { x: 1120, y: 770 }, { x: 1560, y: 770 },
];

const FJORD_PROPS_1 = [
  { kind: 'rubble', x: 1400, y: 1370, rot: 0.1 },
  { kind: 'rubble', x: 2180, y: 1390, rot: -0.14 },
  { kind: 'barrel', x: 1200, y: 1090, rot: 0.06 },
  { kind: 'barrel', x: 2360, y: 1080, rot: -0.08 },
  { kind: 'cone', x: 1800, y: 1080, rot: 0.12 },
  { kind: 'cone', x: 2480, y: 980, rot: -0.1 },
];

const FJORD_PROPS_2 = [
  { kind: 'rubble', x: 1380, y: 1390, rot: -0.08 },
  { kind: 'rubble', x: 2180, y: 1390, rot: 0.16 },
  { kind: 'barrel', x: 1260, y: 1350, rot: -0.04 },
  { kind: 'barrel', x: 2360, y: 1080, rot: 0.1 },
  { kind: 'cone', x: 1780, y: 1060, rot: -0.14 },
  { kind: 'cone', x: 2480, y: 980, rot: 0.08 },
];

const FJORD_PROPS_3 = [
  { kind: 'rubble', x: 1420, y: 1400, rot: 0.18 },
  { kind: 'rubble', x: 2180, y: 1390, rot: -0.06 },
  { kind: 'barrel', x: 1200, y: 1090, rot: -0.12 },
  { kind: 'barrel', x: 2400, y: 990, rot: 0.04 },
  { kind: 'cone', x: 1800, y: 1080, rot: -0.1 },
  { kind: 'cone', x: 2520, y: 1450, rot: 0.14 },
];

const FJORD_SCENERY = {
  mountains: [
    { kind: 'mountain', x: 370, y: 330, w: 520, rot: 0.03 },
    { kind: 'mountain', x: 830, y: 300, w: 460, rot: -0.12 },
    { kind: 'mountain', x: 1120, y: 290, w: 360, rot: 0.16 },
    { kind: 'cliff', x: 600, y: 470, w: 230, rot: 0.1 },
    { kind: 'mountain', x: 2150, y: 200, w: 330, rot: 0.2 },
    { kind: 'cliff', x: 1920, y: 260, w: 210, rot: -0.15 },
    { kind: 'cliff', x: 2690, y: 370, w: 145, rot: 0.25 },
    { kind: 'cliff', x: 3200, y: 430, w: 235, rot: -0.15 },
  ],
  forest: [
    ['pine', 210, 160, 54], ['snowpine', 290, 205, 58], ['pine', 150, 250, 50],
    ['pine', 420, 175, 56], ['snowpine', 500, 220, 60], ['pine', 600, 175, 52],
    ['snowpine', 700, 225, 58], ['pine', 790, 175, 52], ['snowpine', 880, 225, 60],
    ['pine', 980, 175, 54], ['snowpine', 1080, 230, 58], ['pine', 1180, 180, 52],
    ['snowpine', 1290, 240, 56], ['pine', 1370, 205, 50],
    ['pine', 220, 390, 62], ['snowpine', 260, 450, 66], ['pine', 340, 490, 60],
    ['snowpine', 430, 530, 64], ['pine', 520, 560, 58], ['snowpine', 620, 570, 62],
    ['pine', 720, 545, 58], ['snowpine', 820, 580, 62], ['pine', 930, 540, 56],
    ['snowpine', 1020, 500, 60], ['pine', 1120, 480, 56], ['snowpine', 1210, 510, 58],
    ['pine', 960, 320, 46], ['snowpine', 1050, 300, 48], ['pine', 620, 350, 50],
    ['snowpine', 520, 330, 46],
    ['snowpine', 1830, 150, 52], ['pine', 1930, 120, 48], ['snowpine', 2030, 145, 52],
    ['pine', 2130, 120, 48], ['snowpine', 2230, 150, 52], ['pine', 2330, 120, 48],
    ['pine', 1930, 280, 50], ['snowpine', 1960, 300, 54], ['pine', 2250, 300, 50],
    ['snowpine', 2280, 220, 52], ['pine', 2040, 350, 48], ['snowpine', 2140, 350, 50],
  ],
  labels: [
    { text: '湖岸', x: 970, y: 1412 },
    { text: '山口', x: 1010, y: 690 },
    { text: '峡湾', x: 2890, y: 640, water: true },
  ],
};

export const MAPS = {
  yard: {
    id: 'yard',
    name: '回收场',
    tagline: '宽路、破障捷径与分散货物，熟悉的基准场地',
    order: 0,
    walls: YARD_WALLS,
    roads: YARD_ROADS,
    noSpawn: COMMON_NO_SPAWN,
    corridors: [YARD_BASE_CORRIDOR],
    layouts: [
      {
        name: '布局1',
        extraWalls: [],
        props: [
          { kind: 'rubble', x: 520, y: 760, rot: 0.12 },
          { kind: 'rubble', x: 1660, y: 1560, rot: -0.2 },
          { kind: 'rubble', x: 2340, y: 300, rot: 0.28 },
          { kind: 'rubble', x: 3050, y: 560, rot: 0.03 },
          { kind: 'rubble', x: 2980, y: 2200, rot: -0.14 },
          { kind: 'rubble', x: 620, y: 2140, rot: 0.2 },
          { kind: 'cone', x: 860, y: 1660, rot: 0.1 },
          { kind: 'cone', x: 2480, y: 1000, rot: -0.12 },
          { kind: 'cone', x: 2540, y: 1420, rot: 0.16 },
          { kind: 'barrel', x: 1520, y: 1050, rot: 0.05 },
          { kind: 'barrel', x: 2260, y: 1680, rot: -0.08 },
        ],
        escapeCargo: withTypes(
          [
            { x: 1060, y: 1800 }, { x: 1320, y: 1150 }, { x: 1730, y: 820 },
            { x: 2010, y: 1180 }, { x: 2280, y: 940 }, { x: 2860, y: 1000 },
            { x: 2760, y: 1980 }, { x: 3340, y: 1960 }, { x: 2400, y: 620 },
          ],
          ['scrap', 'light', 'heavy', 'light', 'scrap', 'light', 'heavy', 'light', 'scrap'],
        ),
        practiceLoose: yardPractice,
      },
      {
        name: '布局2',
        extraWalls: [{ x: 2150, y: 1620, w: 180, h: 26, kind: 'barrier' }],
        props: [
          { kind: 'rubble', x: 520, y: 760, rot: 0.18 },
          { kind: 'rubble', x: 1660, y: 1560, rot: 0.05 },
          { kind: 'rubble', x: 2340, y: 300, rot: -0.16 },
          { kind: 'rubble', x: 3050, y: 560, rot: 0.22 },
          { kind: 'rubble', x: 2980, y: 2200, rot: 0.1 },
          { kind: 'rubble', x: 560, y: 2020, rot: -0.24 },
          { kind: 'cone', x: 860, y: 1660, rot: 0.06 },
          { kind: 'cone', x: 2460, y: 990, rot: 0.14 },
          { kind: 'cone', x: 2520, y: 1440, rot: -0.1 },
          { kind: 'cone', x: 1980, y: 1760, rot: 0.2 },
          { kind: 'barrel', x: 1520, y: 1050, rot: -0.06 },
          { kind: 'barrel', x: 1900, y: 900, rot: 0.12 },
        ],
        escapeCargo: withTypes(
          [
            { x: 1060, y: 1800 }, { x: 1320, y: 1150 }, { x: 1730, y: 820 },
            { x: 2010, y: 1180 }, { x: 2280, y: 940 }, { x: 2860, y: 1000 },
            { x: 2760, y: 1980 }, { x: 3340, y: 1960 }, { x: 2400, y: 620 },
          ],
          ['light', 'heavy', 'light', 'scrap', 'heavy', 'light', 'scrap', 'light', 'scrap'],
        ),
        practiceLoose: withTypes(
          [
            { x: 650, y: 1000 }, { x: 760, y: 1450 }, { x: 900, y: 1180 },
            { x: 560, y: 1650 }, { x: 980, y: 880 }, { x: 1080, y: 1620 },
          ],
          ['scrap', 'light', 'heavy', 'light', 'scrap', 'heavy'],
        ),
      },
      {
        name: '布局3',
        extraWalls: [{ x: 1500, y: 700, w: 160, h: 26, kind: 'barrier' }],
        props: [
          { kind: 'rubble', x: 600, y: 600, rot: -0.1 },
          { kind: 'rubble', x: 1760, y: 2160, rot: 0.15 },
          { kind: 'rubble', x: 2340, y: 300, rot: 0.3 },
          { kind: 'rubble', x: 3050, y: 560, rot: 0.02 },
          { kind: 'rubble', x: 2980, y: 2200, rot: -0.2 },
          { kind: 'rubble', x: 620, y: 2140, rot: 0.08 },
          { kind: 'cone', x: 1200, y: 2000, rot: 0.12 },
          { kind: 'cone', x: 2700, y: 700, rot: -0.08 },
          { kind: 'cone', x: 2540, y: 1420, rot: 0.18 },
          { kind: 'barrel', x: 1450, y: 950, rot: 0.1 },
          { kind: 'barrel', x: 2260, y: 1680, rot: -0.04 },
        ],
        escapeCargo: withTypes(
          [
            { x: 1060, y: 1800 }, { x: 1320, y: 1150 }, { x: 1730, y: 820 },
            { x: 2010, y: 1180 }, { x: 2280, y: 940 }, { x: 2860, y: 1000 },
            { x: 2760, y: 1980 }, { x: 3340, y: 1960 }, { x: 2400, y: 620 },
          ],
          ['heavy', 'light', 'light', 'scrap', 'light', 'heavy', 'light', 'scrap', 'scrap'],
        ),
        practiceLoose: withTypes(
          [
            { x: 650, y: 1000 }, { x: 760, y: 1450 }, { x: 900, y: 1180 },
            { x: 560, y: 1650 }, { x: 980, y: 880 }, { x: 1080, y: 1620 },
          ],
          ['light', 'scrap', 'light', 'heavy', 'scrap', 'heavy'],
        ),
      },
    ],
  },

  loop: {
    id: 'loop',
    name: '回形货场',
    tagline: '外圈开阔跑得开，内圈反向弯抄近路',
    order: 1,
    walls: LOOP_WALLS,
    roads: LOOP_ROADS,
    noSpawn: [
      COMMON_NO_SPAWN[0],
      { x: 2340, y: 920, w: 380, h: 560, label: '宽门接近/拉直区' },
      COMMON_NO_SPAWN[2],
    ],
    corridors: LOOP_CORRIDORS,
    layouts: [
      {
        name: '布局1',
        extraWalls: [],
        props: [
          { kind: 'rubble', x: 600, y: 320, rot: 0.1 },
          { kind: 'rubble', x: 1800, y: 300, rot: -0.2 },
          { kind: 'rubble', x: 2700, y: 300, rot: 0.25 },
          { kind: 'rubble', x: 700, y: 2200, rot: 0.06 },
          { kind: 'rubble', x: 1450, y: 2200, rot: -0.12 },
          { kind: 'rubble', x: 2700, y: 2200, rot: 0.18 },
          { kind: 'barrel', x: 900, y: 300, rot: 0.04 },
          { kind: 'barrel', x: 1950, y: 1900, rot: -0.1 },
          { kind: 'barrel', x: 2650, y: 1950, rot: 0.14 },
          { kind: 'cone', x: 450, y: 1850, rot: 0.08 },
          { kind: 'cone', x: 2900, y: 600, rot: -0.16 },
          { kind: 'cone', x: 1150, y: 2000, rot: 0.12 },
          { kind: 'cone', x: 2750, y: 1000, rot: -0.06 },
        ],
        escapeCargo: withTypes(loopEscapeSpots, ['scrap', 'light', 'heavy', 'scrap', 'light', 'heavy', 'light', 'scrap', 'light']),
        practiceLoose: withTypes(loopPracticeSpots, ['light', 'heavy', 'heavy', 'light', 'scrap', 'heavy']),
      },
      {
        name: '布局2',
        extraWalls: [{ x: 1150, y: 2160, w: 200, h: 26, kind: 'barrier' }],
        props: [
          { kind: 'rubble', x: 600, y: 300, rot: -0.08 },
          { kind: 'rubble', x: 1800, y: 250, rot: 0.2 },
          { kind: 'rubble', x: 2900, y: 300, rot: -0.14 },
          { kind: 'rubble', x: 700, y: 2250, rot: 0.1 },
          { kind: 'rubble', x: 1500, y: 2250, rot: -0.22 },
          { kind: 'rubble', x: 3000, y: 2100, rot: 0.16 },
          { kind: 'barrel', x: 1000, y: 1950, rot: 0.08 },
          { kind: 'barrel', x: 2050, y: 600, rot: -0.12 },
          { kind: 'barrel', x: 2650, y: 1750, rot: 0.06 },
          { kind: 'cone', x: 450, y: 700, rot: -0.1 },
          { kind: 'cone', x: 2800, y: 700, rot: 0.14 },
          { kind: 'cone', x: 1300, y: 1850, rot: -0.06 },
          { kind: 'cone', x: 2650, y: 1600, rot: 0.18 },
        ],
        escapeCargo: withTypes(loopEscapeSpots, ['heavy', 'light', 'scrap', 'light', 'scrap', 'light', 'heavy', 'scrap', 'light']),
        practiceLoose: withTypes(loopPracticeSpots, ['scrap', 'light', 'heavy', 'scrap', 'light', 'heavy']),
      },
      {
        name: '布局3',
        extraWalls: [{ x: 900, y: 2100, w: 180, h: 26, kind: 'barrier' }],
        props: [
          { kind: 'rubble', x: 550, y: 450, rot: 0.12 },
          { kind: 'rubble', x: 2000, y: 300, rot: -0.18 },
          { kind: 'rubble', x: 2700, y: 300, rot: 0.22 },
          { kind: 'rubble', x: 650, y: 2250, rot: -0.06 },
          { kind: 'rubble', x: 2200, y: 2250, rot: 0.14 },
          { kind: 'rubble', x: 3050, y: 1900, rot: -0.1 },
          { kind: 'barrel', x: 1700, y: 700, rot: 0.05 },
          { kind: 'barrel', x: 2400, y: 1900, rot: -0.08 },
          { kind: 'barrel', x: 2900, y: 700, rot: 0.16 },
          { kind: 'cone', x: 800, y: 1850, rot: -0.12 },
          { kind: 'cone', x: 2750, y: 1340, rot: 0.1 },
          { kind: 'cone', x: 1900, y: 1300, rot: 0.2 },
        ],
        escapeCargo: withTypes(loopEscapeSpots, ['light', 'scrap', 'heavy', 'scrap', 'light', 'heavy', 'light', 'scrap', 'light']),
        practiceLoose: withTypes(loopPracticeSpots, ['light', 'scrap', 'heavy', 'light', 'heavy', 'scrap']),
      },
    ],
  },

  warehouses: {
    id: 'warehouses',
    name: '分区仓库',
    tagline: '南北两仓各有一条取货廊道，先跑哪边由你决定',
    order: 2,
    walls: WAREHOUSE_WALLS,
    roads: WAREHOUSE_ROADS,
    noSpawn: COMMON_NO_SPAWN,
    corridors: WAREHOUSE_CORRIDORS,
    layouts: [
      {
        name: '布局1',
        extraWalls: [],
        props: [
          { kind: 'rubble', x: 650, y: 300, rot: 0.1 },
          { kind: 'rubble', x: 1950, y: 300, rot: -0.18 },
          { kind: 'rubble', x: 2450, y: 300, rot: 0.24 },
          { kind: 'rubble', x: 650, y: 2250, rot: -0.06 },
          { kind: 'rubble', x: 2150, y: 2250, rot: 0.12 },
          { kind: 'rubble', x: 3000, y: 500, rot: 0.04 },
          { kind: 'rubble', x: 3000, y: 2200, rot: -0.16 },
          { kind: 'barrel', x: 2300, y: 700, rot: 0.08 },
          { kind: 'barrel', x: 2650, y: 1450, rot: -0.1 },
          { kind: 'barrel', x: 1000, y: 2250, rot: 0.14 },
          { kind: 'cone', x: 720, y: 1550, rot: -0.08 },
          { kind: 'cone', x: 2050, y: 1450, rot: 0.16 },
          { kind: 'cone', x: 2540, y: 800, rot: -0.12 },
          { kind: 'cone', x: 2750, y: 1750, rot: 0.06 },
        ],
        escapeCargo: withTypes(warehouseEscapeSpots, ['scrap', 'light', 'light', 'heavy', 'scrap', 'light', 'heavy', 'light', 'scrap']),
        practiceLoose: withTypes(warehousePracticeSpots, ['light', 'heavy', 'scrap', 'light', 'heavy', 'scrap']),
      },
      {
        name: '布局2',
        extraWalls: [{ x: 950, y: 1450, w: 26, h: 160, kind: 'barrier' }],
        props: [
          { kind: 'rubble', x: 650, y: 300, rot: -0.12 },
          { kind: 'rubble', x: 1950, y: 300, rot: 0.16 },
          { kind: 'rubble', x: 2450, y: 300, rot: -0.2 },
          { kind: 'rubble', x: 650, y: 2250, rot: 0.08 },
          { kind: 'rubble', x: 2150, y: 2250, rot: -0.14 },
          { kind: 'rubble', x: 3000, y: 500, rot: 0.2 },
          { kind: 'rubble', x: 3000, y: 2200, rot: 0.02 },
          { kind: 'barrel', x: 2100, y: 700, rot: -0.06 },
          { kind: 'barrel', x: 2750, y: 1450, rot: 0.1 },
          { kind: 'barrel', x: 950, y: 2250, rot: -0.16 },
          { kind: 'cone', x: 800, y: 1050, rot: 0.12 },
          { kind: 'cone', x: 2150, y: 1550, rot: -0.08 },
          { kind: 'cone', x: 2540, y: 800, rot: 0.18 },
          { kind: 'cone', x: 2750, y: 1750, rot: -0.04 },
        ],
        escapeCargo: withTypes(warehouseEscapeSpots, ['light', 'heavy', 'scrap', 'light', 'heavy', 'scrap', 'light', 'heavy', 'light']),
        practiceLoose: withTypes(warehousePracticeSpots, ['scrap', 'light', 'heavy', 'scrap', 'light', 'heavy']),
      },
      {
        name: '布局3',
        extraWalls: [{ x: 1980, y: 1650, w: 180, h: 26, kind: 'barrier' }],
        props: [
          { kind: 'rubble', x: 600, y: 350, rot: 0.14 },
          { kind: 'rubble', x: 1900, y: 250, rot: -0.1 },
          { kind: 'rubble', x: 2450, y: 250, rot: 0.2 },
          { kind: 'rubble', x: 600, y: 2300, rot: -0.18 },
          { kind: 'rubble', x: 2100, y: 2300, rot: 0.06 },
          { kind: 'rubble', x: 3050, y: 500, rot: -0.12 },
          { kind: 'rubble', x: 3050, y: 2250, rot: 0.16 },
          { kind: 'barrel', x: 1000, y: 700, rot: 0.08 },
          { kind: 'barrel', x: 2250, y: 900, rot: -0.14 },
          { kind: 'barrel', x: 2780, y: 1430, rot: 0.1 },
          { kind: 'cone', x: 330, y: 980, rot: -0.06 },
          { kind: 'cone', x: 2050, y: 1700, rot: 0.12 },
          { kind: 'cone', x: 2650, y: 600, rot: -0.16 },
          { kind: 'cone', x: 2750, y: 1850, rot: 0.18 },
        ],
        escapeCargo: withTypes(warehouseEscapeSpots, ['heavy', 'scrap', 'light', 'scrap', 'light', 'heavy', 'scrap', 'light', 'light']),
        practiceLoose: withTypes(warehousePracticeSpots, ['heavy', 'scrap', 'light', 'heavy', 'scrap', 'light']),
      },
    ],
  },

  fjord: {
    id: 'fjord',
    name: '雪山峡湾',
    tagline: '沿湖岸绕过雪山，从北侧峡湾口取货再冲回收站',
    order: 3,
    walls: FJORD_WALLS,
    roads: FJORD_ROADS,
    noSpawn: FJORD_NO_SPAWN,
    corridors: FJORD_CORRIDORS,
    scenery: FJORD_SCENERY,
    layouts: [
      {
        name: '布局1',
        extraWalls: [],
        props: [...FJORD_PINES, ...FJORD_PROPS_1],
        escapeCargo: withTypes(FJORD_ESCAPE_SPOTS, ['scrap', 'light', 'scrap', 'heavy', 'light', 'scrap', 'heavy', 'light', 'heavy']),
        practiceLoose: withTypes(FJORD_PRACTICE_SPOTS, ['light', 'heavy', 'scrap', 'light', 'heavy', 'scrap']),
      },
      {
        name: '布局2',
        extraWalls: [],
        props: [...FJORD_PINES, ...FJORD_PROPS_2],
        escapeCargo: withTypes(FJORD_ESCAPE_SPOTS, ['light', 'heavy', 'light', 'scrap', 'heavy', 'scrap', 'light', 'heavy', 'scrap']),
        practiceLoose: withTypes(FJORD_PRACTICE_SPOTS, ['heavy', 'scrap', 'light', 'heavy', 'scrap', 'light']),
      },
      {
        name: '布局3',
        extraWalls: [],
        props: [...FJORD_PINES, ...FJORD_PROPS_3],
        escapeCargo: withTypes(FJORD_ESCAPE_SPOTS, ['scrap', 'scrap', 'heavy', 'light', 'scrap', 'heavy', 'light', 'scrap', 'light']),
        practiceLoose: withTypes(FJORD_PRACTICE_SPOTS, ['scrap', 'light', 'heavy', 'scrap', 'light', 'heavy']),
      },
    ],
  },
};

export const MAP_IDS = ['yard', 'loop', 'warehouses', 'fjord'];

export const DEFAULT_MAP = 'yard';

export function isMapId(v) {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(MAPS, v);
}
