/**
 * ResourceManager.ts
 * 统一资源预加载与管理模块：
 * 严禁使用 <img> 标签或 base64 内联大图，所有美术资产通过 PlatformAdapter 提供的离屏画布程序化烘焙。
 * 包含 6 款经典风味 + 3 款特制风味 + 专属第5层「锚定厚底披萨 (Anchor Pizza)」。
 */

import { IPlatformAdapter, OffscreenCanvasSurface } from '../platform/PlatformAdapter';

export type PizzaSpecialEffect =
  | 'none'
  | 'golden_bonus'
  | 'sticky_cheese'
  | 'heavy_anchor'
  | 'crispy_score'
  | 'anchor_fifth';

/** 披萨外观的配料风格（仅影响烘焙贴图，不影响物理/口感数值）。 */
export type PizzaSkinToppingStyle = 'classic' | 'extra_cheese' | 'hellfire' | 'frozen';

/** ResourceManager 只需要外观的绘制参数，避免反向依赖 GameCore 造成循环引用。 */
export interface PizzaSkinPaint {
  id: string;
  crustTint: string;
  toppingStyle: PizzaSkinToppingStyle;
}

export interface PizzaFlavorMeta {
  id: string;
  name: string;
  tagline: string;
  unlockStage: number;
  crustColor: string;
  crustRimColor: string;
  sauceColor: string;
  cheeseColor: string;
  mass: number;
  width: number;
  height: number;
  specialEffect: PizzaSpecialEffect;
  badgeLabel?: string;
  badgeColor?: string;
  scoreMult: number;
  catchBonus: number;
  windResist: number;
}

export const ANCHOR_FLAVOR_INDEX = 9;

export const PIZZA_FLAVORS: PizzaFlavorMeta[] = [
  {
    id: 'pepperoni',
    name: '经典腊肠',
    tagline: '意式烟熏腊肠 · 均衡标准款',
    unlockStage: 1,
    crustColor: '#E59A3C',
    crustRimColor: '#F5B85D',
    sauceColor: '#D9381E',
    cheeseColor: '#FDE047',
    mass: 1.0,
    width: 118,
    height: 28,
    specialEffect: 'none',
    scoreMult: 1.0,
    catchBonus: 0,
    windResist: 0.1,
  },
  {
    id: 'veggie',
    name: '田园鲜蔬',
    tagline: '青椒橄榄脆爽 · 轻盈易落盘',
    unlockStage: 2,
    crustColor: '#DF9132',
    crustRimColor: '#F3B455',
    sauceColor: '#DC2626',
    cheeseColor: '#FEF08A',
    mass: 0.92,
    width: 116,
    height: 27,
    specialEffect: 'none',
    scoreMult: 1.0,
    catchBonus: 0.04,
    windResist: 0,
  },
  {
    id: 'margherita',
    name: '玛格丽特',
    tagline: '罗勒番茄水牛芝士 · 均衡耐摆',
    unlockStage: 5,
    crustColor: '#D9852B',
    crustRimColor: '#F0AC4E',
    sauceColor: '#E11D48',
    cheeseColor: '#FFFBEB',
    mass: 0.96,
    width: 120,
    height: 28,
    specialEffect: 'none',
    scoreMult: 1.05,
    catchBonus: 0.04,
    windResist: 0.08,
  },
  {
    id: 'hawaiian',
    name: '夏威夷凤梨',
    tagline: '焦糖凤梨配烟肉 · 甜咸扎实',
    unlockStage: 11,
    crustColor: '#E89D3D',
    crustRimColor: '#F8C065',
    sauceColor: '#DC2626',
    cheeseColor: '#FACC15',
    mass: 1.05,
    width: 118,
    height: 29,
    specialEffect: 'none',
    scoreMult: 1.1,
    catchBonus: 0,
    windResist: 0.15,
  },
  {
    id: 'truffle',
    name: '黑松露菌菇',
    tagline: '白酱蘑菇风味 · 厚实稳重',
    unlockStage: 22,
    crustColor: '#C87C28',
    crustRimColor: '#E79F45',
    sauceColor: '#FDE68A',
    cheeseColor: '#FEF9C3',
    mass: 1.08,
    width: 122,
    height: 29,
    specialEffect: 'none',
    scoreMult: 1.15,
    catchBonus: 0.05,
    windResist: 0.2,
  },
  {
    id: 'golden',
    name: '黄金至尊',
    tagline: '蜂蜜冲刺稳塔回正 + 1.5倍得分',
    unlockStage: 8,
    crustColor: '#D97706',
    crustRimColor: '#FBBF24',
    sauceColor: '#EA580C',
    cheeseColor: '#FEF08A',
    mass: 1.15,
    width: 124,
    height: 30,
    specialEffect: 'golden_bonus',
    badgeLabel: '蜂蜜双倍',
    badgeColor: '#F59E0B',
    scoreMult: 1.5,
    catchBonus: 0.14,
    windResist: 0.35,
  },
  {
    id: 'sticky_cheese',
    name: '拉丝特浓芝士',
    tagline: '承接面 +25% · 强力黏合稳固塔身',
    unlockStage: 14,
    crustColor: '#F59E0B',
    crustRimColor: '#FDE68A',
    sauceColor: '#FDE047',
    cheeseColor: '#FEF9C3',
    mass: 1.02,
    width: 124,
    height: 29,
    specialEffect: 'sticky_cheese',
    badgeLabel: '黏合',
    badgeColor: '#EAB308',
    scoreMult: 1.2,
    catchBonus: 0.25,
    windResist: 0.2,
  },
  {
    id: 'double_meat',
    name: '重磅双层肉皇',
    tagline: '抗风 75% · 超强压阵但忌偏心',
    unlockStage: 32,
    crustColor: '#9A3412',
    crustRimColor: '#EA580C',
    sauceColor: '#B91C1C',
    cheeseColor: '#FBBF24',
    mass: 1.48,
    width: 120,
    height: 32,
    specialEffect: 'heavy_anchor',
    badgeLabel: '抗风',
    badgeColor: '#DC2626',
    scoreMult: 1.3,
    catchBonus: 0.05,
    windResist: 0.75,
  },
  {
    id: 'crispy_thin',
    name: '星厨黄金薄脆',
    tagline: '轻盈酥脆 · 得分 1.8倍 暴击',
    unlockStage: 42,
    crustColor: '#CA8A04',
    crustRimColor: '#FACC15',
    sauceColor: '#EA580C',
    cheeseColor: '#FEF08A',
    mass: 0.78,
    width: 112,
    height: 24,
    specialEffect: 'crispy_score',
    badgeLabel: '1.8倍',
    badgeColor: '#10B981',
    scoreMult: 1.8,
    catchBonus: 0,
    windResist: 0,
  },
  {
    id: 'anchor_pie',
    name: '海神锚定披萨',
    tagline: '每第 5 块必出 · 宽大厚重强力扶正倾斜高塔',
    unlockStage: 1,
    crustColor: '#B45309',
    crustRimColor: '#FCD34D',
    sauceColor: '#B91C1C',
    cheeseColor: '#FEF08A',
    mass: 1.6,
    width: 134,
    height: 33,
    specialEffect: 'anchor_fifth',
    badgeLabel: '锚定稳塔',
    badgeColor: '#06B6D4',
    scoreMult: 1.2,
    catchBonus: 0.28,
    windResist: 0.85,
  },
  {
    id: 'bbq_steak',
    name: '夜市炭火烤肉',
    tagline: '秘制辣酱配厚切烤肉，抗风 45%',
    unlockStage: 18,
    crustColor: '#B45309',
    crustRimColor: '#D97706',
    sauceColor: '#991B1B',
    cheeseColor: '#FDE047',
    mass: 1.25,
    width: 120,
    height: 30,
    specialEffect: 'heavy_anchor',
    badgeLabel: '抗风',
    badgeColor: '#EA580C',
    scoreMult: 1.35,
    catchBonus: 0.08,
    windResist: 0.45,
  },
  {
    id: 'cloud_caramel',
    name: '云端海盐焦糖',
    tagline: '轻盈绵密焦糖奶盖，承接面 +18%',
    unlockStage: 27,
    crustColor: '#EAB308',
    crustRimColor: '#FEF08A',
    sauceColor: '#D97706',
    cheeseColor: '#FFFBEB',
    mass: 0.9,
    width: 122,
    height: 28,
    specialEffect: 'none',
    badgeLabel: '宽盘',
    badgeColor: '#38BDF8',
    scoreMult: 1.45,
    catchBonus: 0.18,
    windResist: 0.3,
  },
  {
    id: 'volcano_lava',
    name: '火山熔岩培根',
    tagline: '熔岩浓芝强力黏合 + 1.5倍得分',
    unlockStage: 37,
    crustColor: '#7C2D12',
    crustRimColor: '#EA580C',
    sauceColor: '#DC2626',
    cheeseColor: '#FACC15',
    mass: 1.18,
    width: 122,
    height: 30,
    specialEffect: 'sticky_cheese',
    badgeLabel: '熔岩黏合',
    badgeColor: '#EF4444',
    scoreMult: 1.5,
    catchBonus: 0.2,
    windResist: 0.35,
  },
  {
    id: 'frost_berry',
    name: '极地冰霜蓝莓',
    tagline: '冰爽蓝莓凝脂，防滑黏合稳塔',
    unlockStage: 47,
    crustColor: '#64748B',
    crustRimColor: '#BAE6FD',
    sauceColor: '#4F46E5',
    cheeseColor: '#E0F2FE',
    mass: 1.1,
    width: 124,
    height: 29,
    specialEffect: 'sticky_cheese',
    badgeLabel: '防滑',
    badgeColor: '#0284C7',
    scoreMult: 1.55,
    catchBonus: 0.22,
    windResist: 0.4,
  },
  {
    id: 'michelin_truffle',
    name: '米其林金箔鱼子',
    tagline: '黑金松露鱼子酱，2.0倍传奇暴击',
    unlockStage: 53,
    crustColor: '#92400E',
    crustRimColor: '#FDE047',
    sauceColor: '#78350F',
    cheeseColor: '#FEF9C3',
    mass: 1.08,
    width: 126,
    height: 29,
    specialEffect: 'crispy_score',
    badgeLabel: '2.0倍',
    badgeColor: '#F59E0B',
    scoreMult: 2.0,
    catchBonus: 0.15,
    windResist: 0.55,
  },
];

function parseHexColor(hex: string): [number, number, number] {
  const raw = hex.replace('#', '');
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw;
  const n = Number.parseInt(full, 16);
  if (!Number.isFinite(n) || full.length !== 6) return [255, 255, 255];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mixHexColor(hex: string, target: string, amount: number): string {
  const a = parseHexColor(hex);
  const b = parseHexColor(target);
  const t = Math.max(0, Math.min(1, amount));
  const rgb = a.map((v, i) => Math.round(v + (b[i] - v) * t));
  return `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

function lightenHexColor(hex: string, amount: number): string {
  return mixHexColor(hex, '#FFFFFF', amount);
}

function darkenHexColor(hex: string, amount: number): string {
  return mixHexColor(hex, '#000000', amount);
}

export class ResourceManager {
  private platform: IPlatformAdapter;
  private pizzaSprites: OffscreenCanvasSurface[] = [];
  /** 按「外观 + 风味」懒烘焙缓存；classic/未指定外观时复用基础贴图。 */
  private skinSprites = new Map<string, OffscreenCanvasSurface>();
  private platterSprite: OffscreenCanvasSurface | null = null;
  private clawSprite: OffscreenCanvasSurface | null = null;
  private initialized = false;

  public readonly spritePad = 16;

  constructor(platform: IPlatformAdapter) {
    this.platform = platform;
  }

  public preloadAll(): void {
    if (this.initialized) return;
    this.pizzaSprites = PIZZA_FLAVORS.map((flavor, idx) => this.bakePizzaSprite(flavor, idx));
    this.platterSprite = this.bakePlatterSprite();
    this.clawSprite = this.bakeClawSprite();
    this.initialized = true;
  }

  public getPizzaSprite(index: number, paint?: PizzaSkinPaint): OffscreenCanvasSurface {
    if (!this.initialized) this.preloadAll();
    const safeIdx =
      ((index % this.pizzaSprites.length) + this.pizzaSprites.length) % this.pizzaSprites.length;
    if (!paint || paint.id === 'classic') return this.pizzaSprites[safeIdx];

    const cacheKey = `${paint.id}:${safeIdx}`;
    const cached = this.skinSprites.get(cacheKey);
    if (cached) return cached;

    const baked = this.bakePizzaSprite(PIZZA_FLAVORS[safeIdx], safeIdx, paint);
    this.skinSprites.set(cacheKey, baked);
    return baked;
  }

  public getPlatterSprite(): OffscreenCanvasSurface {
    if (!this.platterSprite) this.preloadAll();
    return this.platterSprite!;
  }

  public getClawSprite(): OffscreenCanvasSurface {
    if (!this.clawSprite) this.preloadAll();
    return this.clawSprite!;
  }

  private bakePizzaSprite(
    flavor: PizzaFlavorMeta,
    flavorIdx: number,
    paint?: PizzaSkinPaint,
  ): OffscreenCanvasSurface {
    const w = flavor.width;
    const h = flavor.height;
    const pad = this.spritePad;
    const surf = this.platform.createOffscreenCanvas(w + pad * 2, h + pad * 2, 2);
    const ctx = surf.ctx;

    const cx = pad + w / 2;
    const topCy = pad + h * 0.42;
    const rx = w / 2;
    const ry = h * 0.42;
    const hasSkin = Boolean(paint && paint.id !== 'classic');
    const crustColor = hasSkin && paint ? paint.crustTint : flavor.crustColor;
    const crustRimColor = hasSkin && paint
      ? lightenHexColor(paint.crustTint, 0.3)
      : flavor.crustRimColor;
    const crustSideDark = hasSkin && paint
      ? darkenHexColor(paint.crustTint, 0.35)
      : '#9A5114';
    const crustSideDarker = hasSkin && paint
      ? darkenHexColor(paint.crustTint, 0.5)
      : '#85420D';
    const sideDepth =
      flavorIdx === 8
        ? 7
        : flavorIdx === 9
          ? 14
          : flavorIdx === 7 || flavorIdx === 10 || flavorIdx === 12
            ? 13
            : 11;

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // 1. 底部烤焦饼底立体厚度 (2.5D 侧边)
    ctx.beginPath();
    ctx.ellipse(cx, topCy + sideDepth, rx, ry, 0, 0, Math.PI);
    ctx.lineTo(cx - rx, topCy);
    ctx.ellipse(cx, topCy, rx, ry, 0, Math.PI, 0, true);
    ctx.closePath();

    const sideGrad = ctx.createLinearGradient(cx - rx, topCy, cx + rx, topCy + sideDepth);
    sideGrad.addColorStop(0, crustSideDark);
    sideGrad.addColorStop(0.5, crustColor);
    sideGrad.addColorStop(1, crustSideDarker);
    ctx.fillStyle = sideGrad;
    ctx.fill();
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = '#3B1A08';
    ctx.stroke();

    // 锚定披萨侧边专属金色镶边腰带（如图2中间带金边红带的厚饼，一眼辨识）
    if (flavorIdx === ANCHOR_FLAVOR_INDEX) {
      ctx.beginPath();
      ctx.ellipse(cx, topCy + sideDepth * 0.52, rx * 0.99, ry * 0.98, 0, 0.08, Math.PI - 0.08);
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#DC2626';
      ctx.stroke();

      ctx.beginPath();
      ctx.ellipse(cx, topCy + sideDepth * 0.52, rx * 0.99, ry * 0.98, 0, 0.08, Math.PI - 0.08);
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 8]);
      ctx.strokeStyle = '#FDE047';
      ctx.stroke();
      ctx.setLineDash([]);
    }

    if (flavorIdx === 6) {
      ctx.fillStyle = '#FEF08A';
      ctx.strokeStyle = '#B45309';
      ctx.lineWidth = 1.4;
      for (const dx of [-36, -10, 18, 38]) {
        ctx.beginPath();
        ctx.moveTo(cx + dx - 4, topCy + ry * 0.85);
        ctx.quadraticCurveTo(cx + dx, topCy + ry * 0.85 + 11, cx + dx + 4, topCy + ry * 0.85);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }

    // 2. 顶部膨松饼边椭圆
    ctx.beginPath();
    ctx.ellipse(cx, topCy, rx, ry, 0, 0, Math.PI * 2);
    const rimGrad = ctx.createRadialGradient(cx - rx * 0.2, topCy - ry * 0.3, 4, cx, topCy, rx);
    rimGrad.addColorStop(0, hasSkin && paint ? lightenHexColor(paint.crustTint, 0.5) : '#FFE4A3');
    rimGrad.addColorStop(0.7, crustRimColor);
    rimGrad.addColorStop(1, crustColor);
    ctx.fillStyle = rimGrad;
    ctx.fill();
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = '#3B1A08';
    ctx.stroke();

    // 3. 饼边高温烤泡斑点
    const blisters = [
      [-0.78, -0.15, 3.2],
      [-0.45, 0.72, 2.6],
      [0.12, 0.85, 3.0],
      [0.64, 0.56, 2.8],
      [0.82, -0.25, 2.5],
      [-0.22, -0.78, 2.4],
    ];
    ctx.fillStyle = hasSkin && paint ? darkenHexColor(paint.crustTint, 0.42) : '#B45309';
    for (const [bx, by, br] of blisters) {
      ctx.beginPath();
      ctx.ellipse(cx + bx * rx * 0.9, topCy + by * ry * 0.86, br, br * 0.55, 0.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // 4. 番茄/白酱底圈
    const innerRx = rx * 0.83;
    const innerRy = ry * 0.76;
    ctx.beginPath();
    ctx.ellipse(cx, topCy, innerRx, innerRy, 0, 0, Math.PI * 2);
    ctx.fillStyle = flavor.sauceColor;
    ctx.fill();

    // 5. 拉丝芝士层
    ctx.beginPath();
    const lobes = 16;
    for (let i = 0; i <= lobes; i++) {
      const a = (i / lobes) * Math.PI * 2;
      const wobble = i % 2 === 0 ? 1.0 : 0.89;
      const px = cx + Math.cos(a) * innerRx * 0.96 * wobble;
      const py = topCy + Math.sin(a) * innerRy * 0.95 * wobble;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = flavor.cheeseColor;
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(180, 83, 9, 0.35)';
    ctx.stroke();

    // 6. 专属风味配料绘制
    this.drawToppings(ctx, flavorIdx, cx, topCy, innerRx * 0.78, innerRy * 0.72);

    // 6.5 披萨外观的配料风格叠加（不覆盖风味本体，保留辨识度）
    if (hasSkin && paint && paint.toppingStyle !== 'classic') {
      this.drawSkinToppings(ctx, paint.toppingStyle, cx, topCy, innerRx * 0.78, innerRy * 0.72);
    }

    // 7. 特殊款顶部亮边光环
    if (flavorIdx >= 5) {
      ctx.beginPath();
      ctx.ellipse(cx, topCy - 1, rx * 0.95, ry * 0.9, 0, Math.PI * 1.1, Math.PI * 1.9);
      ctx.lineWidth = 2;
      ctx.strokeStyle = flavorIdx === 9 ? '#67E8F9' : flavorIdx === 7 ? '#FCA5A5' : '#FEF9C3';
      ctx.stroke();
    }

    // 8. 顶部高光弧线
    ctx.beginPath();
    ctx.ellipse(cx - rx * 0.35, topCy - ry * 0.58, rx * 0.26, ry * 0.14, -0.15, 0, Math.PI);
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.stroke();

    return surf;
  }

  private drawToppings(
    ctx: CanvasRenderingContext2D,
    flavorIdx: number,
    cx: number,
    cy: number,
    rx: number,
    ry: number,
  ): void {
    const spots = [
      [-0.58, -0.25],
      [-0.15, -0.52],
      [0.42, -0.35],
      [-0.36, 0.35],
      [0.18, 0.42],
      [0.64, 0.12],
      [0.02, -0.02],
    ];

    if (flavorIdx === 0 || flavorIdx === 5) {
      for (const [sx, sy] of spots) {
        const px = cx + sx * rx;
        const py = cy + sy * ry;
        ctx.beginPath();
        ctx.ellipse(px, py, 7.5, 4.2, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#DC2626';
        ctx.fill();
        ctx.lineWidth = 1.3;
        ctx.strokeStyle = '#7F1D1D';
        ctx.stroke();

        ctx.fillStyle = '#FCA5A5';
        ctx.beginPath();
        ctx.arc(px - 2, py - 1, 1.1, 0, Math.PI * 2);
        ctx.arc(px + 2.2, py + 0.8, 0.9, 0, Math.PI * 2);
        ctx.fill();
      }
      if (flavorIdx === 5) {
        ctx.fillStyle = '#16A34A';
        for (const [sx, sy] of [
          [-0.25, 0.1],
          [0.32, -0.05],
        ]) {
          ctx.beginPath();
          ctx.ellipse(cx + sx * rx, cy + sy * ry, 4.5, 2.2, 0.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (flavorIdx === 1) {
      for (let i = 0; i < spots.length; i++) {
        const [sx, sy] = spots[i];
        const px = cx + sx * rx;
        const py = cy + sy * ry;
        if (i % 2 === 0) {
          ctx.beginPath();
          ctx.ellipse(px, py, 7, 3.8, 0.2, 0, Math.PI * 2);
          ctx.lineWidth = 2.4;
          ctx.strokeStyle = '#16A34A';
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.ellipse(px, py, 4.8, 2.8, 0, 0, Math.PI * 2);
          ctx.fillStyle = '#1E293B';
          ctx.fill();
          ctx.beginPath();
          ctx.ellipse(px, py, 2, 1.1, 0, 0, Math.PI * 2);
          ctx.fillStyle = '#FEF08A';
          ctx.fill();
        }
      }
    } else if (flavorIdx === 2) {
      for (let i = 0; i < spots.length; i++) {
        const [sx, sy] = spots[i];
        const px = cx + sx * rx;
        const py = cy + sy * ry;
        if (i % 2 === 0) {
          ctx.beginPath();
          ctx.ellipse(px, py, 7.2, 4, 0, 0, Math.PI * 2);
          ctx.fillStyle = '#EF4444';
          ctx.fill();
          ctx.lineWidth = 1.2;
          ctx.strokeStyle = '#991B1B';
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.ellipse(px, py, 6.2, 2.8, -0.4, 0, Math.PI * 2);
          ctx.fillStyle = '#15803D';
          ctx.fill();
          ctx.lineWidth = 1;
          ctx.strokeStyle = '#052E16';
          ctx.stroke();
        }
      }
    } else if (flavorIdx === 3) {
      for (let i = 0; i < spots.length; i++) {
        const [sx, sy] = spots[i];
        const px = cx + sx * rx;
        const py = cy + sy * ry;
        if (i % 2 === 0) {
          ctx.fillStyle = '#FDE047';
          ctx.strokeStyle = '#CA8A04';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(px - 5, py + 2);
          ctx.lineTo(px + 5, py + 2);
          ctx.lineTo(px, py - 4);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        } else {
          ctx.fillStyle = '#FB7185';
          ctx.strokeStyle = '#9F1239';
          ctx.lineWidth = 1.2;
          ctx.fillRect(px - 4.5, py - 2.5, 9, 5);
          ctx.strokeRect(px - 4.5, py - 2.5, 9, 5);
        }
      }
    } else if (flavorIdx === 4) {
      for (let i = 0; i < spots.length; i++) {
        const [sx, sy] = spots[i];
        const px = cx + sx * rx;
        const py = cy + sy * ry;
        ctx.fillStyle = '#78350F';
        ctx.strokeStyle = '#451A03';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.ellipse(px, py - 1, 6, 3.2, 0, Math.PI, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#D6D3D1';
        ctx.fillRect(px - 2, py - 1, 4, 3);
      }
    } else if (flavorIdx === 6) {
      for (let i = 0; i < spots.length; i++) {
        const [sx, sy] = spots[i];
        const px = cx + sx * rx;
        const py = cy + sy * ry;
        ctx.beginPath();
        ctx.ellipse(px, py, 6.8, 3.6, 0, 0, Math.PI * 2);
        ctx.fillStyle = i % 2 === 0 ? '#FFFFFF' : '#FDE047';
        ctx.fill();
        ctx.lineWidth = 1.1;
        ctx.strokeStyle = '#CA8A04';
        ctx.stroke();
      }
    } else if (flavorIdx === 7) {
      for (let i = 0; i < spots.length; i++) {
        const [sx, sy] = spots[i];
        const px = cx + sx * rx;
        const py = cy + sy * ry;
        ctx.fillStyle = i % 2 === 0 ? '#7F1D1D' : '#991B1B';
        ctx.strokeStyle = '#450A0A';
        ctx.lineWidth = 1.3;
        ctx.fillRect(px - 5.5, py - 3, 11, 6);
        ctx.strokeRect(px - 5.5, py - 3, 11, 6);
      }
    } else if (flavorIdx === 8) {
      for (let i = 0; i < spots.length; i++) {
        const [sx, sy] = spots[i];
        const px = cx + sx * rx;
        const py = cy + sy * ry;
        ctx.beginPath();
        ctx.ellipse(px, py, 5, 2.4, 0.3, 0, Math.PI * 2);
        ctx.fillStyle = i % 2 === 0 ? '#EF4444' : '#FEF9C3';
        ctx.fill();
      }
    } else if (flavorIdx === ANCHOR_FLAVOR_INDEX) {
      // Anchor Pie: criss-cross golden lattice crust + central cream crown
      ctx.strokeStyle = '#D97706';
      ctx.lineWidth = 2.4;
      for (let dx = -0.6; dx <= 0.6; dx += 0.3) {
        ctx.beginPath();
        ctx.moveTo(cx + dx * rx, cy - ry * 0.72);
        ctx.lineTo(cx + dx * rx, cy + ry * 0.72);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(cx - rx * 0.8, cy - ry * 0.25);
      ctx.lineTo(cx + rx * 0.8, cy - ry * 0.25);
      ctx.moveTo(cx - rx * 0.8, cy + ry * 0.25);
      ctx.lineTo(cx + rx * 0.8, cy + ry * 0.25);
      ctx.stroke();

      // 中心奶油星花
      ctx.beginPath();
      ctx.ellipse(cx, cy - 1, 9, 5, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = '#92400E';
      ctx.stroke();
    } else if (flavorIdx === 10) {
      // 夜市炭火烤肉：烤肉块 + 翠绿葱花辣椒圈
      for (let i = 0; i < spots.length; i++) {
        const [sx, sy] = spots[i];
        const px = cx + sx * rx;
        const py = cy + sy * ry;
        ctx.fillStyle = '#78350F';
        ctx.strokeStyle = '#451A03';
        ctx.lineWidth = 1.2;
        ctx.fillRect(px - 6, py - 3, 12, 6);
        ctx.strokeRect(px - 6, py - 3, 12, 6);
        if (i % 2 === 0) {
          ctx.beginPath();
          ctx.ellipse(px + 4, py - 2, 3.2, 1.8, 0, 0, Math.PI * 2);
          ctx.strokeStyle = '#EF4444';
          ctx.lineWidth = 1.6;
          ctx.stroke();
        }
      }
    } else if (flavorIdx === 11) {
      // 云端海盐焦糖：焦糖旋涡 + 冰糖晶盐
      ctx.strokeStyle = '#B45309';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx * 0.65, ry * 0.55, 0, 0, Math.PI * 1.6);
      ctx.stroke();
      for (const [sx, sy] of spots) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(cx + sx * rx - 2, cy + sy * ry - 1.5, 4, 3);
      }
    } else if (flavorIdx === 12) {
      // 火山熔岩培根：红亮辣酱滴 + 酥脆培根片
      for (let i = 0; i < spots.length; i++) {
        const [sx, sy] = spots[i];
        const px = cx + sx * rx;
        const py = cy + sy * ry;
        ctx.fillStyle = i % 2 === 0 ? '#DC2626' : '#FB923C';
        ctx.beginPath();
        ctx.ellipse(px, py, 6.2, 3.2, 0.25, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (flavorIdx === 13) {
      // 极地冰霜蓝莓：蓝莓果粒 + 冰薄荷叶
      for (let i = 0; i < spots.length; i++) {
        const [sx, sy] = spots[i];
        const px = cx + sx * rx;
        const py = cy + sy * ry;
        if (i % 2 === 0) {
          ctx.beginPath();
          ctx.ellipse(px, py, 4.6, 3.2, 0, 0, Math.PI * 2);
          ctx.fillStyle = '#312E81';
          ctx.fill();
          ctx.fillStyle = '#93C5FD';
          ctx.fillRect(px - 1.5, py - 1.2, 2, 1.4);
        } else {
          ctx.beginPath();
          ctx.ellipse(px, py, 5, 2.3, -0.4, 0, Math.PI * 2);
          ctx.fillStyle = '#34D399';
          ctx.fill();
        }
      }
    } else if (flavorIdx === 14) {
      // 米其林金箔鱼子：黑鱼子酱珠 + 24K 金箔片
      for (let i = 0; i < spots.length; i++) {
        const [sx, sy] = spots[i];
        const px = cx + sx * rx;
        const py = cy + sy * ry;
        ctx.beginPath();
        ctx.ellipse(px, py, 4.2, 2.8, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#1C1917';
        ctx.fill();
        if (i % 2 === 0) {
          ctx.fillStyle = '#FDE047';
          ctx.fillRect(px - 3, py - 3.5, 6, 2.5);
        }
      }
    }
  }

  /**
   * 外观专属配料叠加：
   * 只做视觉差异，不改 flavor 的物理/口感参数；
   * 叠在风味配料之上，保证同一款披萨换外观后仍能认出本体。
   */
  private drawSkinToppings(
    ctx: CanvasRenderingContext2D,
    style: PizzaSkinToppingStyle,
    cx: number,
    cy: number,
    rx: number,
    ry: number,
  ): void {
    const s = Math.max(0.7, rx / 37);

    if (style === 'extra_cheese') {
      // 超厚芝士：额外的融化芝士块 + 拉丝
      const blobs = [
        [-0.45, -0.12, 5.4, 2.6],
        [-0.08, 0.28, 5.8, 2.8],
        [0.36, -0.2, 5.0, 2.4],
        [0.12, -0.48, 4.4, 2.1],
        [0.58, 0.22, 4.8, 2.2],
      ];
      for (const [bx, by, bw, bh] of blobs) {
        const px = cx + bx * rx;
        const py = cy + by * ry;
        ctx.beginPath();
        ctx.ellipse(px, py, bw * s, bh * s, 0.15, 0, Math.PI * 2);
        ctx.fillStyle = '#FFF7D6';
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = '#FBBF24';
        ctx.stroke();
      }
      ctx.strokeStyle = '#FEF3C7';
      ctx.lineWidth = 1.8 * s;
      ctx.lineCap = 'round';
      for (const [sx, sy, ex, ey] of [
        [-0.2, 0.1, 0.05, 0.55],
        [0.3, -0.05, 0.5, 0.4],
        [-0.5, 0.25, -0.28, 0.5],
      ]) {
        ctx.beginPath();
        ctx.moveTo(cx + sx * rx, cy + sy * ry);
        ctx.quadraticCurveTo(
          cx + ((sx + ex) / 2) * rx,
          cy + ((sy + ey) / 2) * ry + 3 * s,
          cx + ex * rx,
          cy + ey * ry,
        );
        ctx.stroke();
      }
      return;
    }

    if (style === 'hellfire') {
      // 地狱火辣：辣椒碎 + 辣籽
      const flakes = [
        [-0.52, 0.05, -0.15],
        [-0.2, -0.38, 0.2],
        [0.12, 0.45, -0.1],
        [0.44, -0.12, 0.25],
        [0.3, 0.28, 0.1],
        [-0.05, 0.08, 0.35],
      ];
      for (const [fx, fy, fr] of flakes) {
        const px = cx + fx * rx;
        const py = cy + fy * ry;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(fr);
        ctx.beginPath();
        ctx.moveTo(-3.2 * s, 1.6 * s);
        ctx.lineTo(0, -2.6 * s);
        ctx.lineTo(3.2 * s, 1.6 * s);
        ctx.closePath();
        ctx.fillStyle = '#B91C1C';
        ctx.fill();
        ctx.lineWidth = 0.9;
        ctx.strokeStyle = '#7F1D1D';
        ctx.stroke();
        ctx.restore();
      }
      ctx.fillStyle = '#F59E0B';
      for (const [sx, sy] of [
        [-0.32, -0.1],
        [0.18, 0.18],
        [0.5, -0.2],
      ]) {
        ctx.beginPath();
        ctx.ellipse(cx + sx * rx, cy + sy * ry, 1.6 * s, 1.1 * s, 0.3, 0, Math.PI * 2);
        ctx.fill();
      }
      return;
    }

    if (style === 'frozen') {
      // 冰冻蔬菜：霜冻斑 + 薄荷叶
      const frosts = [
        [-0.46, -0.2, 4.8, 2.3],
        [-0.12, 0.3, 5.2, 2.4],
        [0.32, -0.28, 4.4, 2.0],
        [0.58, 0.22, 3.8, 1.8],
      ];
      for (const [fx, fy, fw, fh] of frosts) {
        ctx.beginPath();
        ctx.ellipse(cx + fx * rx, cy + fy * ry, fw * s, fh * s, 0.2, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(186, 230, 253, 0.82)';
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(103, 232, 249, 0.9)';
        ctx.stroke();
      }
      for (const [lx, ly, lr] of [
        [-0.28, 0.05, -0.45],
        [0.22, 0.18, 0.35],
      ]) {
        ctx.save();
        ctx.translate(cx + lx * rx, cy + ly * ry);
        ctx.rotate(lr);
        ctx.beginPath();
        ctx.ellipse(0, 0, 4.2 * s, 1.9 * s, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#34D399';
        ctx.fill();
        ctx.lineWidth = 0.8;
        ctx.strokeStyle = '#065F46';
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  private bakePlatterSprite(): OffscreenCanvasSurface {
    const w = 176;
    const h = 68;
    const surf = this.platform.createOffscreenCanvas(w, h, 2);
    const ctx = surf.ctx;
    const cx = w / 2;

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    ctx.beginPath();
    ctx.ellipse(cx, 56, 56, 9, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(cx - 16, 28);
    ctx.lineTo(cx + 16, 28);
    ctx.lineTo(cx + 34, 54);
    ctx.lineTo(cx - 34, 54);
    ctx.closePath();
    const pedGrad = ctx.createLinearGradient(cx - 30, 30, cx + 30, 54);
    pedGrad.addColorStop(0, '#B45309');
    pedGrad.addColorStop(0.5, '#FBBF24');
    pedGrad.addColorStop(1, '#92400E');
    ctx.fillStyle = pedGrad;
    ctx.fill();
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = '#3B1A08';
    ctx.stroke();

    ctx.beginPath();
    ctx.ellipse(cx, 25, 76, 17, 0, 0, Math.PI);
    ctx.lineTo(cx - 76, 19);
    ctx.ellipse(cx, 19, 76, 17, 0, Math.PI, 0, true);
    ctx.closePath();
    ctx.fillStyle = '#D97706';
    ctx.fill();
    ctx.strokeStyle = '#3B1A08';
    ctx.lineWidth = 2.6;
    ctx.stroke();

    ctx.beginPath();
    ctx.ellipse(cx, 19, 76, 17, 0, 0, Math.PI * 2);
    const plateGrad = ctx.createRadialGradient(cx, 16, 10, cx, 19, 76);
    plateGrad.addColorStop(0, '#FDE68A');
    plateGrad.addColorStop(0.75, '#D97706');
    plateGrad.addColorStop(1, '#92400E');
    ctx.fillStyle = plateGrad;
    ctx.fill();
    ctx.strokeStyle = '#FEF3C7';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    return surf;
  }

  private bakeClawSprite(): OffscreenCanvasSurface {
    const w = 52;
    const h = 44;
    const surf = this.platform.createOffscreenCanvas(w, h, 2);
    const ctx = surf.ctx;
    const cx = w / 2;
    ctx.beginPath();
    ctx.arc(cx, 22, 8, 0, Math.PI * 2);
    ctx.fillStyle = '#FDE047';
    ctx.fill();
    return surf;
  }
}
