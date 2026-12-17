// Canvas2D 渲染：静态场地缓存 + 动态车货/绳索/清场/粒子

import { CFG, TYPES, MAPS, valueOf, pointInPolygon } from './engine.mjs';
import { createRoadMarkings } from './road-markings.mjs';
import { createFeedback, ropeGeometry } from './feedback.mjs';

const FONT = '-apple-system, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif';
const INK = '#20242c';
const CREAM = '#f3e2bf';

const TINTS = [
  { body: '#c8503f', lid: '#d96552' },
  { body: '#3f6f9e', lid: '#5789b8' },
  { body: '#8e5a3c', lid: '#a9714d' },
];

export function createRenderer(canvas, atlas, sprites, landscape, landscapeSprites) {
  const ctx = canvas.getContext('2d');
  const landSprites = landscapeSprites || null;
  let dpr = 1;
  let cssW = 1280;
  let cssH = 800;
  let cam = { x: 420, y: 1250 };
  let zoom = 1.1;
  let staticMap = null;
  let mapWorld = null;
  let staticMapId = null;
  let reduced = false;
  let particles = [];
  let skids = [];
  let dustAcc = 0;
  let skidAcc = 0;
  let time = 0;
  let view = null;
  const feedback = createFeedback();

  function resize(w, h, ratio) {
    cssW = Math.max(320, w);
    cssH = Math.max(240, h);
    dpr = Math.min(2, ratio || 1);
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';
    zoom = Math.max(0.62, Math.min(1.5, Math.min(cssW / 1180, cssH / 760)));
  }

  function setReduced(v) {
    reduced = !!v;
    if (reduced) {
      particles.length = 0;
      skids.length = 0;
    }
  }

  // 菜单背景：固定取景，不跟车；传 null 恢复跟车
  function setView(cx, cy, z) {
    if (cx === null || cx === undefined) {
      view = null;
      return;
    }
    view = { x: cx, y: cy, zoom: z || 1 };
  }

  function ensureStatic(world) {
    if (staticMap && mapWorld === world.walls && staticMapId === world.mapId) return;
    mapWorld = world.walls;
    staticMapId = world.mapId;
    staticMap = document.createElement('canvas');
    staticMap.width = CFG.mapW;
    staticMap.height = CFG.mapH;
    const g = staticMap.getContext('2d');
    paintGround(g, world);
    for (const w of world.walls) {
      if (w.broken) continue;
      if (w.kind === 'fence' || w.kind === 'water' || w.kind === 'rock') continue;
      paintWall(g, w);
    }
  }

  function paintGround(g, world) {
    if (world.mapId === 'fjord') {
      paintFjordGround(g, world);
      return;
    }
    paintGenericGround(g, world);
  }

  function paintGenericGround(g, world) {
    g.fillStyle = '#a9a29a';
    g.fillRect(0, 0, CFG.mapW, CFG.mapH);
    // 大块深浅补丁
    const blobs = [
      [300, 500, 420, 260, '#a29a92'],
      [1500, 1250, 700, 420, '#b0a89f'],
      [2500, 400, 500, 380, '#a49c94'],
      [900, 1950, 560, 300, '#a79f97'],
      [3000, 1400, 420, 520, '#a3998f'],
      [1900, 2100, 520, 200, '#aca49b'],
    ];
    for (const [x, y, w, h, c] of blobs) {
      g.fillStyle = c;
      g.beginPath();
      g.ellipse(x, y, w, h, 0.2, 0, Math.PI * 2);
      g.fill();
    }
    // 路面细纹
    g.strokeStyle = 'rgba(90,84,78,0.16)';
    g.lineWidth = 2;
    for (let i = 0; i < 26; i++) {
      const x = 120 + ((i * 977) % 3300);
      const y = 160 + ((i * 613) % 2080);
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(x + 60, y + 18, x + 130, y + 4);
      g.stroke();
    }
    // 小石点
    g.fillStyle = 'rgba(70,66,60,0.18)';
    for (let i = 0; i < 1400; i++) {
      const x = (i * 7919) % CFG.mapW;
      const y = (i * 104729) % CFG.mapH;
      g.fillRect(x, y, 2, 2);
    }
    // 行车路线（数据来自 maps.mjs，三图各自的引导线）
    const roads = (MAPS[world.mapId] && MAPS[world.mapId].roads) || [];
    for (const road of roads) {
      g.strokeStyle = road.faint ? '#afa89f' : '#b5aea4';
      g.lineWidth = road.width;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.setLineDash([]);
      polyline(g, road.pts);
      g.stroke();
    }
    const markingPlan = createRoadMarkings(roads, CFG.bankZone);
    paintRoadMarkings(g, markingPlan, 'rgba(240,232,214,0.34)');
    paintRecycleZone(g, markingPlan);
  }

  function paintRoadMarkings(g, plan, color) {
    g.save();
    g.setLineDash([]);
    g.strokeStyle = color;
    g.lineWidth = 5;
    g.lineCap = 'butt';
    g.beginPath();
    for (const segment of plan.segments) {
      g.moveTo(segment.start[0], segment.start[1]);
      g.lineTo(segment.end[0], segment.end[1]);
    }
    g.stroke();
    g.restore();
  }

  function paintRecycleZone(g, markingPlan) {
    // 回收区
    const z = CFG.bankZone;
    g.save();
    roundRect(g, z.x, z.y, z.w, z.h, 18);
    g.fillStyle = '#7fbf5e';
    g.fill();
    g.lineWidth = 6;
    g.strokeStyle = 'rgba(40,60,30,0.55)';
    g.stroke();
    g.fillStyle = 'rgba(255,255,255,0.20)';
    for (let i = 0; i < 7; i++) {
      const yy = z.y + 40 + i * 118;
      g.beginPath();
      g.moveTo(z.x + 20, yy);
      g.lineTo(z.x + 74, yy);
      g.lineTo(z.x + 40, yy + 54);
      g.closePath();
      g.fill();
    }
    g.restore();
    g.save();
    g.translate(z.x + z.w / 2, z.y + 190);
    g.fillStyle = 'rgba(255,255,255,0.92)';
    g.font = `700 64px ${FONT}`;
    g.textAlign = 'center';
    g.fillText('回收', 0, 0);
    g.font = `600 26px ${FONT}`;
    g.fillText('RECYCLE', 0, 40);
    g.restore();
    // 地面绿色箭头导入
    g.save();
    g.strokeStyle = 'rgba(255,255,255,0.75)';
    g.fillStyle = 'rgba(255,255,255,0.75)';
    g.lineWidth = 8;
    g.lineCap = 'round';
    for (const arrow of markingPlan.arrows) {
      g.save();
      g.translate(arrow.x, arrow.y);
      g.rotate(arrow.angle);
      g.beginPath();
      g.moveTo(0, -26);
      g.lineTo(34, 0);
      g.lineTo(0, 26);
      g.stroke();
      g.restore();
    }
    g.restore();
  }

  function polygonPath(g, pts) {
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
    g.closePath();
  }

  function drawLandSprite(g, kind, x, y, w, rot = 0) {
    if (!landscape || !landSprites || !landSprites[kind]) return false;
    const r = landSprites[kind];
    const h = w * (r.h / r.w);
    g.save();
    g.translate(x, y);
    g.rotate(rot);
    g.drawImage(landscape, r.x, r.y, r.w, r.h, -w / 2, -h / 2, w, h);
    g.restore();
    return true;
  }

  // 雪山峡湾：冷绿苔原、雪斑、岩体、图集山体/森林、完整湖面与北侧峡道
  function paintFjordGround(g, world) {
    const map = MAPS[world.mapId];
    g.fillStyle = '#6f7f6b';
    g.fillRect(0, 0, CFG.mapW, CFG.mapH);
    const grass = [
      [420, 1500, 520, 330, '#78886f', 0.16],
      [1450, 1260, 900, 420, '#7d8b74', 0.1],
      [2280, 780, 680, 400, '#778569', 0.12],
      [1900, 1980, 620, 300, '#72806a', 0.1],
      [320, 1020, 460, 300, '#7a8a70', 0.14],
      [2700, 1760, 480, 380, '#73816a', 0.1],
    ];
    for (const [x, y, w, h, c, rot] of grass) {
      g.fillStyle = c;
      g.beginPath();
      g.ellipse(x, y, w, h, rot, 0, Math.PI * 2);
      g.fill();
    }
    // 浅雪斑
    const snow = [
      [340, 260, 340, 160], [1660, 170, 460, 140], [2060, 470, 380, 110],
      [1740, 1040, 260, 70], [250, 1090, 230, 70], [2620, 1080, 260, 60],
      [760, 2140, 380, 90], [2100, 2140, 320, 80],
    ];
    for (const [x, y, w, h] of snow) {
      g.fillStyle = 'rgba(236,242,238,0.55)';
      g.beginPath();
      g.ellipse(x, y, w, h, 0.25, 0, Math.PI * 2);
      g.fill();
    }
    // 细碎岩点与草簇
    for (let i = 0; i < 900; i++) {
      const x = 80 + ((i * 7919) % (CFG.mapW - 160));
      const y = 80 + ((i * 104729) % (CFG.mapH - 160));
      g.fillStyle = i % 3 === 0 ? 'rgba(235,240,236,0.20)' : 'rgba(64,72,58,0.16)';
      g.fillRect(x, y, 3, 2);
    }

    // 岩壁：碰撞与绘制共用同一组 points
    for (const w of world.walls) {
      if (w.kind !== 'rock' || w.broken) continue;
      g.save();
      polygonPath(g, w.points);
      g.fillStyle = '#8b8d88';
      g.fill();
      g.clip();
      g.fillStyle = '#a0a29d';
      for (let i = 0; i < 7; i++) {
        const cx = w.x + 60 + ((i * 977) % Math.max(60, w.w - 120));
        const cy = w.y + 40 + ((i * 613) % Math.max(60, w.h - 80));
        g.beginPath();
        g.ellipse(cx, cy, 120 + (i % 3) * 60, 60 + (i % 2) * 30, 0.3, 0, Math.PI * 2);
        g.fill();
      }
      g.fillStyle = 'rgba(240,245,242,0.7)';
      for (let i = 0; i < 9; i++) {
        const cx = w.x + 40 + ((i * 1289) % Math.max(60, w.w - 80));
        const cy = w.y + 20 + ((i * 757) % Math.max(50, w.h * 0.55));
        g.beginPath();
        g.ellipse(cx, cy, 90 + (i % 3) * 40, 26 + (i % 2) * 16, 0.2, 0, Math.PI * 2);
        g.fill();
      }
      g.restore();
      polygonPath(g, w.points);
      g.strokeStyle = 'rgba(238,243,240,0.8)';
      g.lineWidth = 8;
      g.stroke();
      g.strokeStyle = 'rgba(74,80,72,0.65)';
      g.lineWidth = 3;
      g.stroke();
    }

    // 图集山体与峭壁
    if (map.scenery) {
      for (const m of map.scenery.mountains) {
        const ok = drawLandSprite(g, m.kind, m.x, m.y, m.w, m.rot || 0);
        if (!ok) {
          g.fillStyle = 'rgba(150,156,150,0.85)';
          g.beginPath();
          g.moveTo(m.x - m.w / 2, m.y + m.w / 2.4);
          g.lineTo(m.x, m.y - m.w / 2.4);
          g.lineTo(m.x + m.w / 2, m.y + m.w / 2.4);
          g.closePath();
          g.fill();
          g.fillStyle = 'rgba(245,248,246,0.9)';
          g.beginPath();
          g.moveTo(m.x - m.w * 0.12, m.y - m.w * 0.16);
          g.lineTo(m.x, m.y - m.w / 2.4);
          g.lineTo(m.x + m.w * 0.12, m.y - m.w * 0.16);
          g.closePath();
          g.fill();
        }
      }
      // 远景森林：位于不可通行岩壁/山脚，静态缓存
      for (const [kind, x, y, w] of map.scenery.forest) {
        drawLandSprite(g, kind, x, y, w, ((x * 13 + y * 7) % 20 - 10) * 0.01);
      }
    }

    // 水面：湖泊与北侧峡道，填充/岸线都以 points 为准
    for (const w of world.walls) {
      if (w.kind !== 'water' || w.broken) continue;
      g.save();
      polygonPath(g, w.points);
      g.clip();
      const grad = g.createLinearGradient(0, w.y, 0, w.y + Math.max(1, w.h));
      grad.addColorStop(0, '#5e8d99');
      grad.addColorStop(0.55, '#3f7280');
      grad.addColorStop(1, '#2c5563');
      g.fillStyle = grad;
      g.fillRect(w.x - 2, w.y - 2, w.w + 4, w.h + 4);
      // 静态水纹
      for (let i = 0; i < 9; i++) {
        const cx = w.x + 30 + ((i * 977) % Math.max(40, w.w - 60));
        const cy = w.y + 30 + ((i * 613) % Math.max(40, w.h - 60));
        g.strokeStyle = 'rgba(210,232,232,0.22)';
        g.lineWidth = 3;
        g.beginPath();
        g.ellipse(cx, cy, 46 + (i % 3) * 20, 9, 0.1, 0.2, Math.PI * 1.5);
        g.stroke();
      }
      g.restore();
      polygonPath(g, w.points);
      g.strokeStyle = 'rgba(238,245,243,0.9)';
      g.lineWidth = 7;
      g.stroke();
      g.strokeStyle = 'rgba(74,102,108,0.5)';
      g.lineWidth = 2.5;
      g.stroke();
    }

    // 碎石路：宽、浅灰，边缘更暗
    for (const road of map.roads || []) {
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.strokeStyle = 'rgba(62,66,58,0.45)';
      g.lineWidth = road.width + 18;
      polyline(g, road.pts);
      g.stroke();
    }
    for (const road of map.roads || []) {
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.strokeStyle = '#a8a091';
      g.lineWidth = road.width;
      polyline(g, road.pts);
      g.stroke();
    }
    const markingPlan = createRoadMarkings(map.roads || [], CFG.bankZone);
    paintRoadMarkings(g, markingPlan, 'rgba(242,235,216,0.4)');

    // 地名
    if (map.scenery) {
      for (const l of map.scenery.labels) {
        g.save();
        g.font = `700 46px ${FONT}`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.lineWidth = 7;
        g.strokeStyle = 'rgba(30,38,38,0.45)';
        g.strokeText(l.text, l.x, l.y);
        g.fillStyle = l.water ? 'rgba(236,248,248,0.92)' : 'rgba(246,242,231,0.9)';
        g.fillText(l.text, l.x, l.y);
        g.restore();
      }
    }

    paintRecycleZone(g, markingPlan);
  }

  function paintWall(g, w) {
    g.save();
    g.translate(w.x, w.y);
    const shadow = 10;
    if (w.kind === 'container' || w.kind === 'barrier' || w.kind === 'wall') {
      g.fillStyle = 'rgba(30,30,36,0.20)';
      roundRect(g, shadow, shadow, w.w, w.h, 8);
      g.fill();
    }
    if (w.kind === 'container') {
      const tint = TINTS[w.tint % TINTS.length];
      roundRect(g, 0, 0, w.w, w.h, 10);
      g.fillStyle = tint.body;
      g.fill();
      g.lineWidth = 7;
      g.strokeStyle = INK;
      g.stroke();
      roundRect(g, 12, 10, w.w - 24, w.h - 20, 6);
      g.fillStyle = tint.lid;
      g.fill();
      g.strokeStyle = 'rgba(30,30,40,0.55)';
      g.lineWidth = 3;
      if (w.w > w.h) {
        for (let x = 26; x < w.w - 20; x += 22) {
          g.beginPath();
          g.moveTo(x, 16);
          g.lineTo(x, w.h - 16);
          g.stroke();
        }
        g.fillStyle = 'rgba(255,255,255,0.20)';
        g.fillRect(16, 16, w.w - 32, 8);
      } else {
        for (let y = 26; y < w.h - 20; y += 22) {
          g.beginPath();
          g.moveTo(18, y);
          g.lineTo(w.w - 18, y);
          g.stroke();
        }
        g.fillStyle = 'rgba(255,255,255,0.18)';
        g.fillRect(18, 16, 10, w.h - 32);
      }
      g.fillStyle = 'rgba(30,30,40,0.8)';
      for (const [bx, by] of [[12, 12], [w.w - 12, 12], [12, w.h - 12], [w.w - 12, w.h - 12]]) {
        g.beginPath();
        g.arc(bx, by, 4, 0, Math.PI * 2);
        g.fill();
      }
    } else if (w.kind === 'barrier') {
      roundRect(g, 0, 0, w.w, w.h, 8);
      g.fillStyle = CREAM;
      g.fill();
      g.lineWidth = 5;
      g.strokeStyle = INK;
      g.stroke();
      g.save();
      roundRect(g, 4, 4, w.w - 8, w.h - 8, 5);
      g.clip();
      g.fillStyle = '#f0c33c';
      g.fillRect(0, 0, w.w, w.h);
      g.fillStyle = '#26262c';
      for (let x = -w.h; x < w.w + w.h; x += 34) {
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x + 17, 0);
        g.lineTo(x + 17 + w.h, w.h);
        g.lineTo(x + w.h, w.h);
        g.closePath();
        g.fill();
      }
      g.restore();
    } else if (w.kind === 'boundary' || w.kind === 'wall') {
      roundRect(g, 0, 0, w.w, w.h, 6);
      g.fillStyle = CREAM;
      g.fill();
      g.lineWidth = 6;
      g.strokeStyle = INK;
      g.stroke();
      // 分块接缝
      g.strokeStyle = 'rgba(90,70,45,0.45)';
      g.lineWidth = 4;
      const long = Math.max(w.w, w.h);
      const horiz = w.w >= w.h;
      for (let s = 90; s < long - 20; s += 90) {
        g.beginPath();
        if (horiz) {
          g.moveTo(s, 6);
          g.lineTo(s, w.h - 6);
        } else {
          g.moveTo(6, s);
          g.lineTo(w.w - 6, s);
        }
        g.stroke();
      }
      g.fillStyle = 'rgba(255,255,255,0.22)';
      if (horiz) g.fillRect(8, 8, w.w - 16, 6);
      else g.fillRect(8, 8, 6, w.h - 16);
    }
    g.restore();
  }

  function drawProp(g, p) {
    if (p.crushed) return;
    g.save();
    g.translate(p.x, p.y);
    g.rotate(p.rot || 0);
    if (p.kind === 'pine' || p.kind === 'snowpine') {
      g.rotate(-(p.rot || 0)); // 树保持竖直，rot 只作为个体差异留待动画
      const w = p.radius * 2.7;
      g.fillStyle = 'rgba(28,36,30,0.24)';
      g.beginPath();
      g.ellipse(6, p.radius * 0.5, p.radius * 1.05, p.radius * 0.42, 0.1, 0, Math.PI * 2);
      g.fill();
      const ok = drawLandSprite(g, p.kind, 0, -p.radius * 0.1, w, 0);
      if (!ok) {
        // 图集缺失时的兜底树形，避免树变成不可见障碍
        g.fillStyle = '#2f5a44';
        g.strokeStyle = INK;
        g.lineWidth = 3;
        g.beginPath();
        g.moveTo(0, -p.radius * 1.45);
        g.lineTo(p.radius * 0.95, p.radius * 0.55);
        g.lineTo(-p.radius * 0.95, p.radius * 0.55);
        g.closePath();
        g.fill();
        g.stroke();
        g.fillStyle = p.kind === 'snowpine' ? 'rgba(240,246,244,0.85)' : '#3d6d52';
        g.beginPath();
        g.moveTo(0, -p.radius * 1.45);
        g.lineTo(p.radius * 0.42, -p.radius * 0.35);
        g.lineTo(-p.radius * 0.42, -p.radius * 0.35);
        g.closePath();
        g.fill();
      }
      g.restore();
      return;
    }
    if (p.kind === 'rubble') {
      // 静态碎石堆：外轮廓与 radius=30 的碰撞圆一致
      g.fillStyle = 'rgba(30,30,36,0.20)';
      g.beginPath();
      g.ellipse(5, 7, 32, 25, 0, 0, Math.PI * 2);
      g.fill();
      const stones = [
        [-9, -7, 16], [9, -9, 14], [-15, 6, 13], [7, 10, 15], [0, -1, 17], [17, 3, 10],
      ];
      for (let i = 0; i < stones.length; i++) {
        const [sx, sy, s] = stones[i];
        g.fillStyle = i % 2 ? '#7d7a76' : '#6b6862';
        g.strokeStyle = INK;
        g.lineWidth = 3;
        g.beginPath();
        g.moveTo(sx - s, sy);
        g.lineTo(sx, sy - s * 0.82);
        g.lineTo(sx + s, sy - s * 0.18);
        g.lineTo(sx + s * 0.5, sy + s * 0.72);
        g.lineTo(sx - s * 0.7, sy + s * 0.6);
        g.closePath();
        g.fill();
        g.stroke();
      }
      g.fillStyle = 'rgba(255,255,255,0.14)';
      g.beginPath();
      g.arc(-6, -8, 5, 0, Math.PI * 2);
      g.fill();
    } else if (p.kind === 'cone') {
      g.fillStyle = 'rgba(30,30,36,0.2)';
      g.beginPath();
      g.ellipse(4, 6, 16, 10, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#e0653f';
      g.strokeStyle = INK;
      g.lineWidth = 3;
      g.beginPath();
      g.arc(0, 0, 13, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      g.fillStyle = '#f6e9cf';
      g.beginPath();
      g.arc(0, 0, 7, 0, Math.PI * 2);
      g.fill();
    } else {
      g.fillStyle = 'rgba(30,30,36,0.2)';
      g.beginPath();
      g.ellipse(4, 6, 20, 18, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#4b7d6a';
      g.strokeStyle = INK;
      g.lineWidth = 3.5;
      g.beginPath();
      g.arc(0, 0, 18, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      g.strokeStyle = 'rgba(20,40,30,0.7)';
      g.lineWidth = 2.5;
      g.beginPath();
      g.arc(0, 0, 11, 0, Math.PI * 2);
      g.stroke();
      g.strokeStyle = 'rgba(255,255,255,0.16)';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(-12, -6);
      g.lineTo(12, -6);
      g.stroke();
    }
    g.restore();
  }

  function drawWaterRipples(g, world) {
    const water = world.walls.filter((w) => w.kind === 'water' && !w.broken);
    if (!water.length) return;
    const spots = [
      [930, 1620], [1180, 1730], [1430, 1650], [1660, 1740], [1600, 1990],
      [2800, 470], [2880, 620], [2840, 800],
    ];
    g.save();
    g.lineCap = 'round';
    for (let i = 0; i < spots.length; i++) {
      const [x, y] = spots[i];
      if (!water.some((w) => pointInPolygon(x, y, w.points))) continue;
      const ph = (time * 0.5 + i * 0.37) % 1;
      const a = (1 - ph) * 0.26;
      g.strokeStyle = `rgba(214,236,234,${a.toFixed(3)})`;
      g.lineWidth = 2.2;
      g.beginPath();
      g.ellipse(x, y, 10 + ph * 36, 3 + ph * 8, 0.15, 0, Math.PI * 2);
      g.stroke();
      const ph2 = (ph + 0.5) % 1;
      g.strokeStyle = `rgba(214,236,234,${((1 - ph2) * 0.16).toFixed(3)})`;
      g.beginPath();
      g.ellipse(x + 14, y + 8, 6 + ph2 * 22, 2 + ph2 * 5, 0.2, 0, Math.PI * 2);
      g.stroke();
    }
    g.restore();
  }

  function reset(world) {
    feedback.reset();
    particles.length = 0;
    skids.length = 0;
    dustAcc = 0;
    skidAcc = 0;
    time = 0;
    view = null;
    if (world) {
      cam = { x: world.truck.x, y: world.truck.y };
    }
    mapWorld = null;
    staticMap = null;
  }

  function update(world, obs, dt) {
    time = world.time;
    if (!view) feedback.update(world, obs, reduced);
    const tr = world.truck;
    const sp = Math.hypot(tr.vx, tr.vy);
    if (view) {
      cam.x = view.x;
      cam.y = view.y;
    } else {
      const lead = 0.32;
      const tx = tr.x + tr.vx * lead;
      const ty = tr.y + tr.vy * lead;
      const k = Math.min(1, dt * 4.5);
      cam.x += (tx - cam.x) * k;
      cam.y += (ty - cam.y) * k;
    }
    const activeZoom = view ? view.zoom : zoom;
    const halfW = cssW / (2 * activeZoom);
    const halfH = cssH / (2 * activeZoom);
    cam.x = clamp(cam.x, halfW - 40, CFG.mapW - halfW + 40);
    cam.y = clamp(cam.y, halfH - 40, CFG.mapH - halfH + 40);
    if (CFG.mapW < halfW * 2) cam.x = CFG.mapW / 2;
    if (CFG.mapH < halfH * 2) cam.y = CFG.mapH / 2;

    if (view || reduced || world.status !== 'running') return;

    // 拖痕
    skidAcc += sp * dt;
    if (!tr.waterFraction && sp > 70 && Math.abs(tr.steer) > 0.18 && skidAcc > 26) {
      skidAcc = 0;
      for (const side of [-1, 1]) {
        const c = Math.cos(tr.angle);
        const s = Math.sin(tr.angle);
        const back = -26;
        const lateral = 17 * side;
        skids.push({
          x: tr.x + c * back - s * lateral,
          y: tr.y + s * back + c * lateral,
          a: tr.angle,
          t: time,
        });
      }
      if (skids.length > 700) skids.splice(0, skids.length - 700);
    }
    // 扬尘
    dustAcc += sp * dt;
    if (!tr.waterFraction && sp > 55 && dustAcc > 90) {
      dustAcc = 0;
      const c = Math.cos(tr.angle);
      const s = Math.sin(tr.angle);
      const bx = tr.x - c * 34;
      const by = tr.y - s * 34;
      particles.push({
        x: bx + (Math.random() - 0.5) * 26,
        y: by + (Math.random() - 0.5) * 26,
        vx: -c * 14 + (Math.random() - 0.5) * 30,
        vy: -s * 14 + (Math.random() - 0.5) * 30,
        life: 0,
        max: 0.7 + Math.random() * 0.5,
        r: 6 + Math.random() * 7,
      });
      if (particles.length > 110) particles.splice(0, particles.length - 110);
    }
    for (const p of particles) {
      p.life += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.96;
      p.vy *= 0.96;
      p.r += 9 * dt;
    }
    particles = particles.filter((p) => p.life < p.max);
    skids = skids.filter((s) => time - s.t < 7);
  }

  function draw(world, obs) {
    ensureStatic(world);
    const g = ctx;
    const activeZoom = view ? view.zoom : zoom;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#8b8378';
    g.fillRect(0, 0, cssW, cssH);

    g.save();
    const tx = dpr * (cssW / 2 - cam.x * activeZoom);
    const ty = dpr * (cssH / 2 - cam.y * activeZoom);
    g.setTransform(dpr * activeZoom, 0, 0, dpr * activeZoom, tx, ty);

    // 静态地面
    g.drawImage(staticMap, 0, 0);

    // 水面细波纹（少量、静态缓存之外；减少动态时关闭）
    if (!reduced && world.mapId === 'fjord') drawWaterRipples(g, world);

    // 清场吞没区暗化
    if (obs.crusherActive && obs.crusherX > 0) {
      g.fillStyle = 'rgba(38,34,32,0.26)';
      g.fillRect(0, 0, Math.max(0, obs.crusherX), CFG.mapH);
    }

    // 拖痕
    for (const s of skids) {
      const a = Math.max(0, 1 - (time - s.t) / 7) * 0.25;
      g.strokeStyle = `rgba(48,44,40,${a})`;
      g.lineWidth = 4;
      g.beginPath();
      g.moveTo(s.x, s.y);
      g.lineTo(s.x - Math.cos(s.a) * 10, s.y - Math.sin(s.a) * 10);
      g.stroke();
    }

    // 回收区脉冲边（动态）
    const z = obs.zone;
    if (world.mode === 'escape') {
      const pulse = 0.35 + 0.2 * Math.sin(time * 2.4);
      g.strokeStyle = `rgba(255,255,255,${pulse})`;
      g.lineWidth = 5;
      g.setLineDash([24, 18]);
      roundRect(g, z.x + 3, z.y + 3, z.w - 6, z.h - 6, 16);
      g.stroke();
      g.setLineDash([]);
    }

    // 轻围栏（动态，可破）
    for (const w of world.walls) {
      if (w.kind !== 'fence') continue;
      drawFence(g, w);
    }

    // 清场滚筒
    if (obs.crusherActive) drawCrusher(g, obs.crusherX, world);

    // 水面反馈铺在物件下方。
    drawFeedback(g, obs, 'water');

    // 场景实体（碎石堆/油桶/路锥）
    for (const p of obs.props) drawProp(g, p);

    // 货物
    const nearestId = obs.nearest ? obs.nearest.id : null;
    for (const c of obs.cargo) {
      if (c.banked || c.crushed) continue;
      drawCargo(g, c, obs, c.id === nearestId);
    }

    // 绳索
    for (const c of obs.cargo) {
      if (c.slot === null || c.banked || c.crushed) continue;
      const state = feedback.rope(c.id);
      const rope = ropeGeometry(obs.truck, c, CFG, TYPES[c.type].radius, state.force, state.twitch);
      g.lineCap = 'round';
      g.strokeStyle = 'rgba(30,32,40,0.9)';
      g.lineWidth = 3.4 + rope.force * .8;
      g.beginPath();
      g.moveTo(rope.hook.x, rope.hook.y);
      g.quadraticCurveTo(rope.control.x, rope.control.y, rope.end.x, rope.end.y);
      g.stroke();
      g.strokeStyle = rope.force > .25 ? `rgba(224,181,105,${.4 + rope.force * .45})` : 'rgba(240,235,220,0.35)';
      g.lineWidth = 1.1 + rope.force * .3;
      g.stroke();
      // A small solid hook accent communicates load even with reduced motion enabled.
      if (rope.force > .25) {
        g.fillStyle = '#d8ad70';
        g.beginPath();
        g.arc(rope.hook.x, rope.hook.y, 2 + rope.force, 0, Math.PI * 2);
        g.fill();
      }
    }

    // 车
    drawTruck(g, obs, world);

    // 尘
    for (const p of particles) {
      const a = Math.max(0, 1 - p.life / p.max) * 0.34;
      g.fillStyle = `rgba(196,180,150,${a})`;
      g.beginPath();
      g.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      g.fill();
    }

    // 小范围接触短线在车货上层可见，编号最后绘制。
    drawFeedback(g, obs, 'impact');

    // 编号牌
    const placedTags = [];
    for (const c of obs.cargo) {
      if (c.slot === null || c.banked || c.crushed) continue;
      drawNumberTag(g, c, c.slot + 1, obs, placedTags);
    }

    // 可接挂提示
    if (obs.nearest) {
      const c = obs.cargo.find((x) => x.id === obs.nearest.id);
      if (c) drawAttachHint(g, c);
    }

    g.restore();

    if (!view) drawMinimap(g, world, obs);
  }

  function clipWater(g, obs) {
    g.beginPath();
    for (const water of obs.walls) {
      if (water.kind !== 'water' || water.broken) continue;
      if (water.points) {
        g.moveTo(water.points[0][0], water.points[0][1]);
        for (const point of water.points.slice(1)) g.lineTo(point[0], point[1]);
        g.closePath();
      } else {
        g.rect(water.x, water.y, water.w, water.h);
      }
    }
    g.clip();
  }

  function drawFeedback(g, obs, layer) {
    g.save();
    g.lineCap = 'round';
    for (const e of feedback.effects) {
      if (layer !== 'impact' || e.kind !== 'impact') continue;
      const age = Math.max(0, time - e.t), f = Math.min(1, age / e.life);
      const angle = Math.atan2(e.ny, e.nx);
      const travel = reduced ? 0 : f * (7 + e.strength * 10);
      g.globalAlpha = (1 - f) * .85;
      g.strokeStyle = e.color;
      g.lineWidth = 2;
      for (const offset of [-1.4, 0, 1.4]) {
        const a = angle + offset, cs = Math.cos(a), sn = Math.sin(a);
        const start = 8 + travel;
        g.beginPath();
        g.moveTo(e.x + cs * start, e.y + sn * start);
        g.lineTo(e.x + cs * (start + 4 + e.strength * 4), e.y + sn * (start + 4 + e.strength * 4));
        g.strokeStyle = '#49463e';
        g.lineWidth = 3.4;
        g.stroke();
        g.strokeStyle = e.color;
        g.lineWidth = 1.8;
        g.stroke();
      }
    }
    g.globalAlpha = 1;
    if (layer === 'water' && !reduced && feedback.effects.some(e => e.kind !== 'impact')) {
      g.save();
      clipWater(g, obs);
      g.strokeStyle = '#d2f2ee';
      g.lineWidth = 1.7;
      for (const e of feedback.effects) {
        if (e.kind === 'impact') continue;
        const f = Math.max(0, Math.min(1, (time - e.t) / e.life));
        g.globalAlpha = (1 - f) * (.32 + e.strength * .32);
        g.save();
        g.translate(e.x, e.y);
        g.rotate(e.angle);
        if (e.kind === 'wake') {
          const radius = e.radius * .65 + f * 15;
          g.beginPath();
          g.ellipse(0, 0, radius, radius * .7, 0, .65, Math.PI * 2 - .65);
          g.stroke();
        } else {
          // Four small outward strokes leave the body centre and cargo labels clear.
          for (const a of [-1.1, 1.1, 2.1, 4.1]) {
            const r = 26 + f * 18;
            g.beginPath();
            g.moveTo(Math.cos(a) * r, Math.sin(a) * r);
            g.lineTo(Math.cos(a) * (r + 5), Math.sin(a) * (r + 5));
            g.stroke();
          }
        }
        g.restore();
      }
      g.restore();
    }
    g.restore();
  }

  function drawWaterContact(g, body, radius, obs) {
    if (!body.waterFraction) return;
    const expansion = reduced ? 0 : Math.sin(time * 3) * 2;
    g.save();
    clipWater(g, obs);
    g.strokeStyle = `rgba(210,247,252,${0.45 * body.waterFraction})`;
    g.lineWidth = 2;
    for (const extra of [7]) {
      g.beginPath();
      g.ellipse(body.x, body.y, radius + extra + expansion, radius * 0.65 + extra, body.angle || 0, 0.2, Math.PI * 1.8);
      g.stroke();
    }
    g.restore();
  }

  function drawTruck(g, obs, world) {
    const tr = obs.truck;
    drawWaterContact(g, tr, 43, obs);
    g.save();
    g.translate(tr.x, tr.y);
    // 阴影
    g.fillStyle = `rgba(30,30,36,${0.22 * (1 - (tr.waterFraction || 0))})`;
    g.beginPath();
    g.ellipse(5, 7, 47, 27, tr.angle, 0, Math.PI * 2);
    g.fill();
    g.rotate(tr.angle);
    const sp = sprites.truck;
    const w = 96;
    const h = w * (sp.h / sp.w);
    g.drawImage(atlas, sp.x, sp.y, sp.w, sp.h, -w / 2 + 2, -h / 2, w, h);
    // 刹车/倒车尾灯
    if (world.status === 'running') {
      const forwardSpeed = tr.vx * Math.cos(tr.angle) + tr.vy * Math.sin(tr.angle);
      const braking = world._lastBrake > 0 && forwardSpeed > 0.5;
      const reversing = forwardSpeed < -1;
      g.fillStyle = reversing ? '#fff2cf' : braking ? '#ff5547' : '#753e33';
      g.beginPath();
      g.arc(-40, -17, 3.4, 0, Math.PI * 2);
      g.arc(-40, 17, 3.4, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = 'rgba(255,240,200,0.9)';
      g.beginPath();
      g.arc(43, -13, 3, 0, Math.PI * 2);
      g.arc(43, 13, 3, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  }

  function drawCargo(g, c, obs, highlight) {
    const t = TYPES[c.type];
    drawWaterContact(g, c, t.radius, obs);
    g.save();
    g.translate(c.x, c.y);
    g.fillStyle = `rgba(30,30,36,${0.2 * (1 - (c.waterFraction || 0))})`;
    g.beginPath();
    g.ellipse(3, 5, t.radius * 0.95, t.radius * 0.72, c.angle, 0, Math.PI * 2);
    g.fill();
    g.rotate(c.angle);
    const sp = sprites[c.type === 'scrap' ? 'scrap' : c.type];
    const w = t.len;
    const h = w * (sp.h / sp.w);
    g.drawImage(atlas, sp.x, sp.y, sp.w, sp.h, -w / 2, -h / 2, w, h);
    const damageFlash = feedback.damage(c.id);
    if (damageFlash > 0) {
      g.strokeStyle = `rgba(230,147,77,${damageFlash})`;
      g.lineWidth = 2.5;
      g.strokeRect(-w / 2 - 2, -h / 2 - 2, w + 4, h + 4);
    }
    if (c.dead) {
      g.strokeStyle = 'rgba(40,20,16,0.85)';
      g.lineWidth = 4;
      g.beginPath();
      g.moveTo(-w * 0.3, -h * 0.3);
      g.lineTo(w * 0.3, h * 0.3);
      g.moveTo(w * 0.3, -h * 0.3);
      g.lineTo(-w * 0.3, h * 0.3);
      g.stroke();
    } else if (c.tier < 1 && c.type !== 'scrap') {
      g.strokeStyle = c.tier >= 0.7 ? 'rgba(120,80,30,0.65)' : 'rgba(110,40,30,0.8)';
      g.lineWidth = 2.4;
      g.beginPath();
      g.moveTo(-w * 0.24, -h * 0.28);
      g.lineTo(-w * 0.05, -h * 0.05);
      g.lineTo(-w * 0.18, h * 0.12);
      g.moveTo(w * 0.26, h * 0.02);
      g.lineTo(w * 0.09, h * 0.2);
      g.stroke();
    }
    g.restore();
    if (c.wet && !c.dead) {
      g.save();
      g.translate(c.x + t.radius * 0.68, c.y - t.radius * 0.65);
      g.beginPath();
      g.moveTo(0, -7);
      g.bezierCurveTo(-2, -3, -6, 0, -5, 4);
      g.bezierCurveTo(-4, 9, 4, 9, 5, 4);
      g.bezierCurveTo(6, 0, 2, -3, 0, -7);
      g.fillStyle = '#61d8f4';
      g.fill();
      g.strokeStyle = '#193846';
      g.lineWidth = 1.5;
      g.stroke();
      g.restore();
    }
    if (c.dead) {
      g.fillStyle = 'rgba(40,36,32,0.75)';
      g.beginPath();
      g.arc(c.x, c.y, t.radius * 0.85, 0, Math.PI * 2);
      g.fill();
    }
    if (highlight) {
      const pulse = 0.55 + 0.35 * Math.sin(time * 6);
      g.strokeStyle = `rgba(255,214,90,${pulse})`;
      g.lineWidth = 3;
      g.setLineDash([12, 8]);
      g.beginPath();
      g.arc(c.x, c.y, t.radius + 12, 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
    }
    void obs;
  }

  function drawNumberTag(g, c, n, obs, placedTags) {
    const outward = Math.atan2(c.y - obs.truck.y, c.x - obs.truck.x);
    let chosen = null;
    let bestScore = Infinity;
    for (const extra of [20, 38]) {
      for (const offset of [0, -0.65, 0.65, -1.3, 1.3, Math.PI]) {
        const distance = TYPES[c.type].radius + extra;
        const x = c.x + Math.cos(outward + offset) * distance;
        const y = c.y + Math.sin(outward + offset) * distance;
        let score = extra + Math.abs(offset) * 3;
        for (const other of obs.cargo) {
          if (other.banked || other.crushed) continue;
          const nearX = clamp(other.x, x - 14, x + 14);
          const nearY = clamp(other.y, y - 14, y + 14);
          if (Math.hypot(nearX - other.x, nearY - other.y) < TYPES[other.type].radius + 3) score += 1000;
        }
        if (Math.hypot(x - obs.truck.x, y - obs.truck.y) < 58) score += 1000;
        for (const tag of placedTags) {
          if (Math.abs(tag.x - x) < 30 && Math.abs(tag.y - y) < 30) score += 1000;
        }
        if (score < bestScore) {
          bestScore = score;
          chosen = { x, y };
        }
      }
    }
    const { x, y } = chosen;
    placedTags.push(chosen);
    g.save();
    g.strokeStyle = 'rgba(30,32,40,0.7)';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(c.x, c.y);
    g.lineTo(x, y);
    g.stroke();
    g.translate(x, y);
    g.fillStyle = INK;
    roundRect(g, -12, -12, 24, 24, 7);
    g.fill();
    g.strokeStyle = 'rgba(240,236,224,0.7)';
    g.lineWidth = 2;
    g.stroke();
    g.fillStyle = '#f7f2e4';
    g.font = `700 17px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(n), 0, 1);
    g.restore();
  }

  function drawAttachHint(g, c) {
    const y = c.y - TYPES[c.type].radius - 46;
    const pulse = 0.85 + 0.15 * Math.sin(time * 6);
    g.save();
    g.translate(c.x, y);
    g.globalAlpha = pulse;
    g.fillStyle = '#f2c23c';
    roundRect(g, -17, -15, 34, 30, 8);
    g.fill();
    g.strokeStyle = INK;
    g.lineWidth = 3;
    g.stroke();
    g.fillStyle = INK;
    g.font = `800 18px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('E', 0, 1);
    g.restore();
  }

  function drawFence(g, w) {
    g.save();
    g.translate(w.x, w.y);
    if (w.broken) {
      g.fillStyle = 'rgba(70,66,60,0.35)';
      for (let y = 20; y < w.h; y += 46) {
        g.fillRect(-6, y, 18, 6);
        g.fillRect(w.w - 12, y + 12, 20, 6);
      }
      g.strokeStyle = 'rgba(60,56,50,0.55)';
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(0, 4);
      g.lineTo(w.w, w.h - 6);
      g.stroke();
    } else {
      g.fillStyle = 'rgba(30,30,36,0.18)';
      g.fillRect(6, 6, w.w, w.h);
      roundRect(g, 0, 0, w.w, w.h, 4);
      g.fillStyle = '#f0c33c';
      g.fill();
      g.lineWidth = 3;
      g.strokeStyle = INK;
      g.stroke();
      g.save();
      roundRect(g, 0, 0, w.w, w.h, 4);
      g.clip();
      g.fillStyle = '#2b2b30';
      for (let y = -w.w; y < w.h + w.w; y += 30) {
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(w.w, y - w.w);
        g.lineTo(w.w, y - w.w + 14);
        g.lineTo(0, y + 14);
        g.closePath();
        g.fill();
      }
      g.restore();
      // 立柱
      g.fillStyle = CREAM;
      g.strokeStyle = INK;
      g.lineWidth = 2.5;
      for (let y = 12; y < w.h; y += 52) {
        g.beginPath();
        g.arc(w.w / 2, y, 5, 0, Math.PI * 2);
        g.fill();
        g.stroke();
      }
    }
    g.restore();
  }

  function drawCrusher(g, cx, world) {
    if (cx < -80) return;
    const y0 = 50;
    const y1 = CFG.mapH - 50;
    g.save();
    // 机身
    g.fillStyle = '#b8402f';
    g.strokeStyle = INK;
    g.lineWidth = 6;
    g.beginPath();
    g.rect(cx - 150, y0, 150, y1 - y0);
    g.fill();
    g.stroke();
    // 滚筒
    g.save();
    g.beginPath();
    g.rect(cx - 138, y0, 100, y1 - y0);
    g.clip();
    g.fillStyle = '#5b5f63';
    g.fillRect(cx - 138, y0, 100, y1 - y0);
    for (let y = y0 - 40; y < y1 + 40; y += 26) {
      g.strokeStyle = 'rgba(28,30,34,0.55)';
      g.lineWidth = 10;
      g.beginPath();
      g.moveTo(cx - 150, y);
      g.lineTo(cx - 26, y + 14);
      g.stroke();
    }
    g.fillStyle = 'rgba(255,255,255,0.10)';
    g.fillRect(cx - 138, y0, 12, y1 - y0);
    g.restore();
    // 黄黑警示条
    g.save();
    g.beginPath();
    g.rect(cx - 40, y0, 26, y1 - y0);
    g.clip();
    g.fillStyle = '#f0c33c';
    g.fillRect(cx - 40, y0, 26, y1 - y0);
    g.fillStyle = '#26262c';
    for (let y = y0 - 40; y < y1; y += 40) {
      g.beginPath();
      g.moveTo(cx - 44, y);
      g.lineTo(cx - 10, y + 26);
      g.lineTo(cx - 10, y + 46);
      g.lineTo(cx - 44, y + 20);
      g.closePath();
      g.fill();
    }
    g.restore();
    // 警灯
    for (let i = 0; i < 4; i++) {
      const ly = y0 + 180 + i * 560;
      const on = Math.sin(time * 6 + i * 1.7) > -0.2;
      g.fillStyle = on ? '#ff5a3c' : '#8d3527';
      g.beginPath();
      g.arc(cx - 70, ly, 15, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = INK;
      g.lineWidth = 3;
      g.stroke();
      if (on) {
        g.fillStyle = 'rgba(255,90,60,0.16)';
        g.beginPath();
        g.arc(cx - 70, ly, 44, 0, Math.PI * 2);
        g.fill();
      }
    }
    // 红色危险虚线（实际边界）
    g.strokeStyle = 'rgba(232,56,40,0.95)';
    g.lineWidth = 9;
    g.setLineDash([34, 26]);
    g.beginPath();
    g.moveTo(cx + 4, y0);
    g.lineTo(cx + 4, y1);
    g.stroke();
    g.setLineDash([]);
    g.restore();
    void world;
  }

  function drawMinimap(g, world, obs) {
    const mw = 208;
    const mh = Math.round((mw * CFG.mapH) / CFG.mapW);
    const x0 = cssW - mw - 18;
    const y0 = 18;
    g.save();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = 'rgba(24,26,30,0.72)';
    roundRect(g, x0 - 6, y0 - 6, mw + 12, mh + 12, 8);
    g.fill();
    const sx = mw / CFG.mapW;
    const sy = mh / CFG.mapH;
    g.fillStyle = 'rgba(170,163,152,0.9)';
    g.fillRect(x0, y0, mw, mh);
    // 地形/墙体：多边形状按真实 points 画，其余保持矩形
    for (const w of world.walls) {
      if (w.broken) continue;
      if (w.points) {
        g.fillStyle = w.kind === 'water' ? 'rgba(70,124,138,0.95)' : 'rgba(132,136,130,0.95)';
        polygonPath(g, w.points.map(([px, py]) => [x0 + px * sx, y0 + py * sy]));
        g.fill();
      } else {
        g.fillStyle = 'rgba(60,64,70,0.65)';
        g.fillRect(x0 + w.x * sx, y0 + w.y * sy, Math.max(1, w.w * sx), Math.max(1, w.h * sy));
      }
    }
    for (const p of obs.props) {
      if (p.crushed) continue;
      const tree = p.kind === 'pine' || p.kind === 'snowpine';
      g.fillStyle = tree ? '#2f5a44' : p.kind === 'rubble' ? '#55585e' : p.kind === 'barrel' ? '#4b7d6a' : '#e0653f';
      g.beginPath();
      g.arc(x0 + p.x * sx, y0 + p.y * sy, tree ? 2.2 : p.kind === 'rubble' ? 1.8 : 1.2, 0, Math.PI * 2);
      g.fill();
    }
    const z = obs.zone;
    g.fillStyle = 'rgba(110,190,90,0.9)';
    g.fillRect(x0 + z.x * sx, y0 + z.y * sy, z.w * sx, z.h * sy);
    if (obs.crusherActive) {
      g.strokeStyle = '#e8382a';
      g.lineWidth = 2;
      g.beginPath();
      const cx = x0 + Math.max(0, obs.crusherX) * sx;
      g.moveTo(cx, y0);
      g.lineTo(cx, y0 + mh);
      g.stroke();
    }
    for (const c of obs.cargo) {
      if (c.banked || c.crushed) continue;
      g.fillStyle = c.type === 'light' ? '#7fd8ca' : c.type === 'heavy' ? '#4b4b52' : '#9b9691';
      g.beginPath();
      g.arc(x0 + c.x * sx, y0 + c.y * sy, 2.4, 0, Math.PI * 2);
      g.fill();
    }
    g.save();
    g.translate(x0 + obs.truck.x * sx, y0 + obs.truck.y * sy);
    g.rotate(obs.truck.angle);
    g.fillStyle = '#f08a2c';
    g.strokeStyle = '#1d2026';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(7, 0);
    g.lineTo(-5, -5);
    g.lineTo(-5, 5);
    g.closePath();
    g.fill();
    g.stroke();
    g.restore();
    g.fillStyle = 'rgba(245,240,228,0.85)';
    g.font = `600 11px ${FONT}`;
    g.textAlign = 'left';
    g.fillText('出口', x0 + z.x * sx - 2, y0 + mh - 8);
    g.restore();
  }

  return {
    resize,
    reset,
    update,
    draw,
    setReduced,
    setView,
    feedbackStats: () => feedback.stats(),
    getZoom: () => (view ? view.zoom : zoom),
    getCam: () => ({ ...cam }),
    getView: () => (view ? { ...view } : null),
  };
}

function hookOf(truck, slot) {
  const c = Math.cos(truck.angle);
  const s = Math.sin(truck.angle);
  const lx = -CFG.hookBack;
  const ly = CFG.hookOffsets[slot] || 0;
  return { x: truck.x + lx * c - ly * s, y: truck.y + lx * s + ly * c };
}

function polyline(g, pts) {
  if (!pts || pts.length < 2) return;
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
}

function roundRect(g, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + rr, y);
  g.lineTo(x + w - rr, y);
  g.quadraticCurveTo(x + w, y, x + w, y + rr);
  g.lineTo(x + w, y + h - rr);
  g.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  g.lineTo(x + rr, y + h);
  g.quadraticCurveTo(x, y + h, x, y + h - rr);
  g.lineTo(x, y + rr);
  g.quadraticCurveTo(x, y, x + rr, y);
  g.closePath();
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export { valueOf };
