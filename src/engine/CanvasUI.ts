/**
 * CanvasUI.ts
 * 零 DOM 依赖纯 Canvas UI 系统：
 * 提供街机风 3D 按钮、物理参数滑动条、选项卡、星级图标与通用触控包围盒碰撞检测（Hit Testing）。
 */

import { TouchPoint } from '../platform/PlatformAdapter';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type CanvasButtonIcon = 'help' | 'sound_on' | 'sound_off' | 'pause';

export type CanvasPrefixIcon = 'play' | 'video' | 'retry' | 'heart' | 'help';

export type VectorIconKind =
  | CanvasPrefixIcon
  | 'check'
  | 'anchor'
  | 'shield'
  | 'honey'
  | 'magnet'
  | 'ring'
  | 'bolt'
  | 'flame'
  | 'crown'
  | 'burst'
  | 'sprout'
  | 'scale'
  | 'warn'
  | 'gift'
  | 'music'
  | 'sfx'
  | 'contrast'
  | 'motion'
  | 'drop'
  | 'pan'
  | 'tap';

export interface CanvasButtonDef {
  id: string;
  rect: Rect;
  label: string;
  subLabel?: string;
  bgTop: string;
  bgBottom: string;
  lipColor: string;
  textColor?: string;
  textStrokeColor?: string;
  textStrokeWidth?: number;
  outlineColor?: string;
  fontSize?: number;
  radius?: number;
  glossy?: boolean;
  icon?: CanvasButtonIcon;
  prefixIcon?: CanvasPrefixIcon;
  prefixIconColor?: string;
  disabled?: boolean;
  onClick: () => void;
}

export interface CanvasSliderDef {
  id: string;
  x: number;
  y: number;
  w: number;
  label: string;
  valueText: string;
  min: number;
  max: number;
  value: number;
  accentColor: string;
  onChange: (newVal: number) => void;
}

export function hitTestRect(px: number, py: number, r: Rect, pad = 2): boolean {
  return px >= r.x - pad && px <= r.x + r.w + pad && py >= r.y - pad && py <= r.y + r.h + pad;
}

export function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export function drawOutlinedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  font: string,
  fillStyle: string,
  strokeStyle = '#3B1A08',
  lineWidth = 4,
  align: CanvasTextAlign = 'center',
  baseline: CanvasTextBaseline = 'middle',
): void {
  ctx.save();
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  if (lineWidth > 0) {
    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = strokeStyle;
    ctx.strokeText(text, x, y);
  }
  ctx.fillStyle = fillStyle;
  ctx.fillText(text, x, y);
  ctx.restore();
}

export function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 2,
): string[] {
  if (!text) return [''];
  if (ctx.measureText(text).width <= maxWidth) return [text];

  const lines: string[] = [];
  let current = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = current + ch;
    if (ctx.measureText(next).width > maxWidth && current.length > 0) {
      lines.push(current);
      current = ch;
      if (lines.length === maxLines - 1) {
        let rest = text.slice(i);
        if (ctx.measureText(rest).width > maxWidth) {
          while (rest.length > 1 && ctx.measureText(rest + '…').width > maxWidth) {
            rest = rest.slice(0, -1);
          }
          rest += '…';
        }
        lines.push(rest);
        return lines;
      }
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  font: string,
  fillStyle: string,
  align: CanvasTextAlign = 'left',
  maxLines = 2,
): number {
  ctx.save();
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = fillStyle;
  const lines = wrapTextLines(ctx, text, maxWidth, maxLines);
  lines.forEach((line, idx) => {
    ctx.fillText(line, x, y + idx * lineHeight);
  });
  ctx.restore();
  return lines.length;
}

export function drawFittedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  font: string,
  fillStyle: string,
  align: CanvasTextAlign = 'left',
): void {
  ctx.save();
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = fillStyle;
  let out = text;
  if (ctx.measureText(out).width > maxWidth) {
    while (out.length > 1 && ctx.measureText(out + '…').width > maxWidth) {
      out = out.slice(0, -1);
    }
    out += '…';
  }
  ctx.fillText(out, x, y);
  ctx.restore();
}

export function drawStarIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  filled: boolean,
  strokeColor = '#3B1A08',
): void {
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < 5; i++) {
    const outerA = (i * Math.PI * 2) / 5 - Math.PI / 2;
    const innerA = outerA + Math.PI / 5;
    const r1 = radius;
    const r2 = radius * 0.45;
    if (i === 0) ctx.moveTo(cx + Math.cos(outerA) * r1, cy + Math.sin(outerA) * r1);
    else ctx.lineTo(cx + Math.cos(outerA) * r1, cy + Math.sin(outerA) * r1);
    ctx.lineTo(cx + Math.cos(innerA) * r2, cy + Math.sin(innerA) * r2);
  }
  ctx.closePath();
  ctx.fillStyle = filled ? '#FDE047' : 'rgba(255, 255, 255, 0.14)';
  ctx.fill();
  ctx.lineWidth = Math.max(1.4, radius * 0.18);
  ctx.strokeStyle = filled ? strokeColor : 'rgba(255, 255, 255, 0.32)';
  ctx.stroke();
  ctx.restore();
}

/**
 * 程序化矢量图标绘制器：
 * 彻底替代系统 emoji 与易被移动端着色渲染的 Unicode 符号（如 ▶、🔥、🍯、⚓、🛡 等），
 * 保证 iOS / Android / 微信小游戏 / Web 像素级一致。
 */
export function drawVectorIcon(
  ctx: CanvasRenderingContext2D,
  kind: VectorIconKind,
  cx: number,
  cy: number,
  size: number,
  color = '#FFFFFF',
  strokeColor?: string,
  strokeWidth = 0,
): void {
  const r = size * 0.5;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const fillAndMaybeStroke = () => {
    if (strokeColor && strokeWidth > 0) {
      ctx.lineWidth = strokeWidth;
      ctx.strokeStyle = strokeColor;
      ctx.stroke();
    }
    ctx.fillStyle = color;
    ctx.fill();
  };

  switch (kind) {
    case 'play': {
      // 柔和微圆角播放三角，视觉重心略向右偏 0.08r
      const xL = -r * 0.62;
      const xR = r * 0.82;
      const yT = -r * 0.78;
      const yB = r * 0.78;
      ctx.beginPath();
      ctx.moveTo(xL, yT);
      ctx.lineTo(xR, 0);
      ctx.lineTo(xL, yB);
      ctx.closePath();
      fillAndMaybeStroke();
      break;
    }

    case 'video': {
      // 激励视频小屏幕徽章（白底圆角屏 + 深色居中播放三角），小字号下极清晰
      const bw = size * 1.32;
      const bh = size * 0.96;
      const rx = -bw / 2;
      const ry = -bh / 2;
      roundRectPath(ctx, rx, ry, bw, bh, Math.max(2.6, size * 0.24));
      if (strokeColor && strokeWidth > 0) {
        ctx.lineWidth = Math.min(2.4, strokeWidth);
        ctx.strokeStyle = strokeColor;
        ctx.stroke();
      }
      ctx.fillStyle = color;
      ctx.fill();

      // 内嵌对比色播放三角
      const txL = -bw * 0.14;
      const txR = bw * 0.22;
      const ty = bh * 0.27;
      ctx.beginPath();
      ctx.moveTo(txL, -ty);
      ctx.lineTo(txR, 0);
      ctx.lineTo(txL, ty);
      ctx.closePath();
      ctx.fillStyle = strokeColor ?? '#3B1A08';
      ctx.fill();
      break;
    }

    case 'retry': {
      const rr = r * 0.74;
      const lw = Math.max(1.7, size * 0.16);
      const drawArc = () => {
        ctx.beginPath();
        ctx.arc(0, 0, rr, -Math.PI * 0.78, Math.PI * 0.72, false);
        ctx.stroke();
        // 顺时针箭头
        const ax = Math.cos(-Math.PI * 0.78) * rr;
        const ay = Math.sin(-Math.PI * 0.78) * rr;
        ctx.beginPath();
        ctx.moveTo(ax - r * 0.08, ay - r * 0.34);
        ctx.lineTo(ax + r * 0.34, ay - r * 0.04);
        ctx.lineTo(ax - r * 0.16, ay + r * 0.24);
        ctx.closePath();
      };
      if (strokeColor && strokeWidth > 0) {
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = lw + strokeWidth;
        drawArc();
        ctx.stroke();
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      drawArc();
      ctx.fillStyle = color;
      ctx.fill();
      break;
    }

    case 'heart': {
      ctx.beginPath();
      ctx.moveTo(0, r * 0.82);
      ctx.bezierCurveTo(-r * 1.15, r * 0.12, -r * 1.05, -r * 0.86, -r * 0.42, -r * 0.82);
      ctx.bezierCurveTo(-r * 0.12, -r * 0.8, 0, -r * 0.45, 0, -r * 0.36);
      ctx.bezierCurveTo(0, -r * 0.45, r * 0.12, -r * 0.8, r * 0.42, -r * 0.82);
      ctx.bezierCurveTo(r * 1.05, -r * 0.86, r * 1.15, r * 0.12, 0, r * 0.82);
      ctx.closePath();
      fillAndMaybeStroke();
      break;
    }

    case 'help': {
      const rr = r * 0.84;
      ctx.beginPath();
      ctx.arc(0, 0, rr, 0, Math.PI * 2);
      ctx.lineWidth = Math.max(1.5, size * 0.14);
      ctx.strokeStyle = color;
      ctx.stroke();
      ctx.font = `900 ${Math.round(size * 0.78)}px system-ui, -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = color;
      ctx.fillText('?', 0, 0.5);
      break;
    }

    case 'check': {
      const lw = Math.max(1.8, size * 0.2);
      ctx.beginPath();
      ctx.moveTo(-r * 0.68, r * 0.04);
      ctx.lineTo(-r * 0.16, r * 0.56);
      ctx.lineTo(r * 0.74, -r * 0.52);
      if (strokeColor && strokeWidth > 0) {
        ctx.lineWidth = lw + strokeWidth;
        ctx.strokeStyle = strokeColor;
        ctx.stroke();
      }
      ctx.lineWidth = lw;
      ctx.strokeStyle = color;
      ctx.stroke();
      break;
    }

    case 'anchor': {
      const lw = Math.max(1.5, size * 0.15);
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = lw;
      // 顶部圆环
      ctx.beginPath();
      ctx.arc(0, -r * 0.6, r * 0.22, 0, Math.PI * 2);
      ctx.stroke();
      // 竖杆与横杠
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.38);
      ctx.lineTo(0, r * 0.76);
      ctx.moveTo(-r * 0.44, -r * 0.12);
      ctx.lineTo(r * 0.44, -r * 0.12);
      ctx.stroke();
      // 底部锚爪弧
      ctx.beginPath();
      ctx.arc(0, r * 0.12, r * 0.66, 0.18 * Math.PI, 0.82 * Math.PI, false);
      ctx.stroke();
      break;
    }

    case 'shield': {
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.88);
      ctx.lineTo(r * 0.76, -r * 0.52);
      ctx.lineTo(r * 0.66, r * 0.14);
      ctx.quadraticCurveTo(r * 0.48, r * 0.66, 0, r * 0.9);
      ctx.quadraticCurveTo(-r * 0.48, r * 0.66, -r * 0.66, r * 0.14);
      ctx.lineTo(-r * 0.76, -r * 0.52);
      ctx.closePath();
      fillAndMaybeStroke();
      break;
    }

    case 'honey': {
      // 琥珀蜂蜜水滴
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.88);
      ctx.bezierCurveTo(r * 0.58, -r * 0.12, r * 0.74, r * 0.34, r * 0.56, r * 0.66);
      ctx.arc(0, r * 0.28, r * 0.62, 0.18 * Math.PI, 0.82 * Math.PI, false);
      ctx.bezierCurveTo(-r * 0.74, r * 0.34, -r * 0.58, -r * 0.12, 0, -r * 0.88);
      ctx.closePath();
      fillAndMaybeStroke();
      // 高光点
      ctx.beginPath();
      ctx.arc(-r * 0.18, r * 0.16, r * 0.16, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.fill();
      break;
    }

    case 'magnet': {
      const lw = Math.max(2, size * 0.24);
      ctx.lineCap = 'butt';
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(-r * 0.52, -r * 0.68);
      ctx.lineTo(-r * 0.52, r * 0.08);
      ctx.arc(0, r * 0.08, r * 0.52, Math.PI, 0, true);
      ctx.lineTo(r * 0.52, -r * 0.68);
      ctx.stroke();
      // 磁极银色端头
      ctx.strokeStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.moveTo(-r * 0.52, -r * 0.68);
      ctx.lineTo(-r * 0.52, -r * 0.36);
      ctx.moveTo(r * 0.52, -r * 0.68);
      ctx.lineTo(r * 0.52, -r * 0.36);
      ctx.stroke();
      break;
    }

    case 'ring': {
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1.5, size * 0.15);
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.32, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      break;
    }

    case 'bolt': {
      ctx.beginPath();
      ctx.moveTo(r * 0.16, -r * 0.92);
      ctx.lineTo(-r * 0.62, r * 0.08);
      ctx.lineTo(-r * 0.04, r * 0.08);
      ctx.lineTo(-r * 0.24, r * 0.92);
      ctx.lineTo(r * 0.64, -r * 0.12);
      ctx.lineTo(r * 0.06, -r * 0.12);
      ctx.closePath();
      fillAndMaybeStroke();
      break;
    }

    case 'flame': {
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.92);
      ctx.bezierCurveTo(r * 0.64, -r * 0.32, r * 0.82, r * 0.38, r * 0.34, r * 0.78);
      ctx.quadraticCurveTo(0, r * 0.98, -r * 0.38, r * 0.76);
      ctx.bezierCurveTo(-r * 0.84, r * 0.38, -r * 0.66, -r * 0.18, -r * 0.22, -r * 0.44);
      ctx.quadraticCurveTo(-r * 0.16, -r * 0.12, 0, -r * 0.92);
      ctx.closePath();
      fillAndMaybeStroke();
      break;
    }

    case 'crown': {
      ctx.beginPath();
      ctx.moveTo(-r * 0.76, r * 0.56);
      ctx.lineTo(-r * 0.86, -r * 0.36);
      ctx.lineTo(-r * 0.34, r * 0.06);
      ctx.lineTo(0, -r * 0.66);
      ctx.lineTo(r * 0.34, r * 0.06);
      ctx.lineTo(r * 0.86, -r * 0.36);
      ctx.lineTo(r * 0.76, r * 0.56);
      ctx.closePath();
      fillAndMaybeStroke();
      break;
    }

    case 'burst': {
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const aOuter = (i * Math.PI) / 4 - Math.PI / 2;
        const aInner = aOuter + Math.PI / 8;
        const ro = r * 0.9;
        const ri = r * 0.42;
        if (i === 0) ctx.moveTo(Math.cos(aOuter) * ro, Math.sin(aOuter) * ro);
        else ctx.lineTo(Math.cos(aOuter) * ro, Math.sin(aOuter) * ro);
        ctx.lineTo(Math.cos(aInner) * ri, Math.sin(aInner) * ri);
      }
      ctx.closePath();
      fillAndMaybeStroke();
      break;
    }

    case 'sprout': {
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = Math.max(1.5, size * 0.14);
      // 茎
      ctx.beginPath();
      ctx.moveTo(0, r * 0.82);
      ctx.lineTo(0, -r * 0.12);
      ctx.stroke();
      // 左叶
      ctx.beginPath();
      ctx.ellipse(-r * 0.38, -r * 0.24, r * 0.42, r * 0.24, -0.5, 0, Math.PI * 2);
      ctx.fill();
      // 右叶
      ctx.beginPath();
      ctx.ellipse(r * 0.38, -r * 0.34, r * 0.42, r * 0.24, 0.5, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'scale': {
      const lw = Math.max(1.4, size * 0.13);
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = lw;
      // 支架与底座
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.72);
      ctx.lineTo(0, r * 0.72);
      ctx.moveTo(-r * 0.44, r * 0.72);
      ctx.lineTo(r * 0.44, r * 0.72);
      // 横梁
      ctx.moveTo(-r * 0.72, -r * 0.42);
      ctx.lineTo(r * 0.72, -r * 0.42);
      ctx.stroke();
      // 左右秤盘
      ctx.beginPath();
      ctx.arc(-r * 0.62, r * 0.06, r * 0.28, 0, Math.PI, false);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(r * 0.62, r * 0.06, r * 0.28, 0, Math.PI, false);
      ctx.stroke();
      break;
    }

    case 'warn': {
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.84);
      ctx.lineTo(r * 0.86, r * 0.72);
      ctx.lineTo(-r * 0.86, r * 0.72);
      ctx.closePath();
      ctx.lineWidth = Math.max(1.5, size * 0.14);
      ctx.strokeStyle = color;
      ctx.stroke();
      // 感叹号
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.34);
      ctx.lineTo(0, r * 0.16);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, r * 0.44, Math.max(1, size * 0.08), 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      break;
    }

    case 'gift': {
      const lw = Math.max(1.3, size * 0.13);
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      // 盒身
      roundRectPath(ctx, -r * 0.68, -r * 0.22, r * 1.36, r * 0.96, Math.max(1.5, size * 0.12));
      ctx.stroke();
      // 盒盖横条与竖丝带
      ctx.beginPath();
      ctx.moveTo(-r * 0.78, -r * 0.22);
      ctx.lineTo(r * 0.78, -r * 0.22);
      ctx.moveTo(0, -r * 0.22);
      ctx.lineTo(0, r * 0.74);
      ctx.stroke();
      // 蝴蝶结双环
      ctx.beginPath();
      ctx.ellipse(-r * 0.26, -r * 0.48, r * 0.26, r * 0.16, -0.35, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(r * 0.26, -r * 0.48, r * 0.26, r * 0.16, 0.35, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }

    case 'music': {
      const lw = Math.max(1.5, size * 0.14);
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(-r * 0.26, r * 0.42);
      ctx.lineTo(-r * 0.26, -r * 0.62);
      ctx.lineTo(r * 0.62, -r * 0.8);
      ctx.lineTo(r * 0.62, r * 0.24);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(-r * 0.46, r * 0.48, r * 0.26, r * 0.19, -0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(r * 0.42, r * 0.3, r * 0.26, r * 0.19, -0.25, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'sfx': {
      ctx.fillStyle = color;
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1.4, size * 0.13);
      ctx.beginPath();
      ctx.moveTo(-r * 0.76, -r * 0.28);
      ctx.lineTo(-r * 0.34, -r * 0.28);
      ctx.lineTo(r * 0.12, -r * 0.72);
      ctx.lineTo(r * 0.12, r * 0.72);
      ctx.lineTo(-r * 0.34, r * 0.28);
      ctx.lineTo(-r * 0.76, r * 0.28);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.arc(r * 0.18, 0, r * 0.42, -0.7, 0.7);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(r * 0.18, 0, r * 0.72, -0.7, 0.7);
      ctx.stroke();
      break;
    }

    case 'contrast': {
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = Math.max(1.5, size * 0.14);
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.76, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.76, -Math.PI / 2, Math.PI / 2);
      ctx.closePath();
      ctx.fill();
      break;
    }

    case 'motion': {
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1.5, size * 0.14);
      for (const oy of [-r * 0.32, r * 0.32]) {
        ctx.beginPath();
        ctx.moveTo(-r * 0.76, oy);
        ctx.quadraticCurveTo(-r * 0.38, oy - r * 0.28, 0, oy);
        ctx.quadraticCurveTo(r * 0.38, oy + r * 0.28, r * 0.76, oy);
        ctx.stroke();
      }
      break;
    }

    case 'drop': {
      const lw = Math.max(2, size * 0.18);
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.74);
      ctx.lineTo(0, r * 0.62);
      ctx.moveTo(-r * 0.48, r * 0.18);
      ctx.lineTo(0, r * 0.7);
      ctx.lineTo(r * 0.48, r * 0.18);
      ctx.stroke();
      break;
    }

    case 'pan': {
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = Math.max(1.6, size * 0.16);
      // 披萨圆盘/烤盘 + 把手
      ctx.beginPath();
      ctx.arc(-r * 0.18, 0, r * 0.56, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(r * 0.36, 0);
      ctx.lineTo(r * 0.86, 0);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(-r * 0.18, 0, r * 0.2, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'tap': {
      // 同心触控涟漪 + 中心点击圆点
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = Math.max(1.4, size * 0.13);
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.34, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
  }

  ctx.restore();
}

export interface IconLabelOptions {
  icon: VectorIconKind;
  text: string;
  x: number;
  y: number;
  font: string;
  textColor: string;
  iconColor?: string;
  iconSize?: number;
  gap?: number;
  align?: 'center' | 'left';
  maxWidth?: number;
  strokeColor?: string;
  strokeWidth?: number;
}

/** 绘制「矢量图标 + 文字」水平组合（自动居中/左对齐与超宽截断），彻底告别系统 emoji。 */
export function drawIconLabel(ctx: CanvasRenderingContext2D, opts: IconLabelOptions): void {
  const {
    icon,
    text,
    x,
    y,
    font,
    textColor,
    iconColor = textColor,
    iconSize = 11,
    gap = 4,
    align = 'center',
    maxWidth,
    strokeColor,
    strokeWidth = 0,
  } = opts;

  ctx.save();
  ctx.font = font;
  const iconW = icon === 'video' ? iconSize * 1.18 : iconSize;
  let out = text;
  if (maxWidth !== undefined) {
    const textBudget = Math.max(16, maxWidth - iconW - gap);
    if (ctx.measureText(out).width > textBudget) {
      while (out.length > 1 && ctx.measureText(out + '…').width > textBudget) {
        out = out.slice(0, -1);
      }
      out += '…';
    }
  }
  const textW = ctx.measureText(out).width;
  const totalW = iconW + gap + textW;
  const startX = align === 'center' ? x - totalW / 2 : x;
  const iconCx = startX + iconW / 2;
  const textX = startX + iconW + gap;

  drawVectorIcon(
    ctx,
    icon,
    iconCx,
    y - 0.5,
    iconSize,
    iconColor,
    strokeWidth > 0 ? strokeColor : undefined,
    strokeWidth > 0 ? Math.max(1.4, strokeWidth * 0.65) : 0,
  );

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  if (strokeColor && strokeWidth > 0) {
    ctx.lineWidth = strokeWidth;
    ctx.strokeStyle = strokeColor;
    ctx.strokeText(out, textX, y);
  }
  ctx.fillStyle = textColor;
  ctx.fillText(out, textX, y);
  ctx.restore();
}

export class CanvasUIManager {
  private buttons: CanvasButtonDef[] = [];
  private sliders: CanvasSliderDef[] = [];
  private activeButtonId: string | null = null;
  private activeSliderId: string | null = null;

  public beginFrame(): void {
    this.buttons = [];
    this.sliders = [];
  }

  public registerButton(btn: CanvasButtonDef): void {
    this.buttons.push(btn);
  }

  public registerSlider(slider: CanvasSliderDef): void {
    this.sliders.push(slider);
  }

  public isPressed(id: string): boolean {
    return this.activeButtonId === id;
  }

  public clearActiveButton(): void {
    this.activeButtonId = null;
  }

  public isDraggingSlider(): boolean {
    return this.activeSliderId !== null;
  }

  public handleTouchStart(pt: TouchPoint): boolean {
    for (let i = this.sliders.length - 1; i >= 0; i--) {
      const s = this.sliders[i];
      const hitRect: Rect = { x: s.x - 14, y: s.y - 22, w: s.w + 28, h: 44 };
      if (hitTestRect(pt.x, pt.y, hitRect, 0)) {
        this.activeSliderId = s.id;
        this.updateSliderValue(s, pt.x);
        return true;
      }
    }

    for (let i = this.buttons.length - 1; i >= 0; i--) {
      const b = this.buttons[i];
      if (!b.disabled && hitTestRect(pt.x, pt.y, b.rect)) {
        this.activeButtonId = b.id;
        return true;
      }
    }

    return false;
  }

  public handleTouchMove(pt: TouchPoint): boolean {
    if (this.activeSliderId) {
      const s = this.sliders.find((item) => item.id === this.activeSliderId);
      if (s) {
        this.updateSliderValue(s, pt.x);
        return true;
      }
    }
    return false;
  }

  public handleTouchEnd(pt: TouchPoint): boolean {
    if (this.activeSliderId) {
      this.activeSliderId = null;
      return true;
    }

    if (this.activeButtonId) {
      const btn = this.buttons.find((b) => b.id === this.activeButtonId);
      this.activeButtonId = null;
      if (btn && !btn.disabled && hitTestRect(pt.x, pt.y, btn.rect, 8)) {
        btn.onClick();
      }
      return true;
    }
    return false;
  }

  private updateSliderValue(s: CanvasSliderDef, touchX: number): void {
    const ratio = Math.max(0, Math.min(1, (touchX - s.x) / s.w));
    const val = s.min + ratio * (s.max - s.min);
    s.onChange(val);
  }

  public drawButton(ctx: CanvasRenderingContext2D, btn: CanvasButtonDef): void {
    this.registerButton(btn);
    const pressed = !btn.disabled && this.isPressed(btn.id);
    const { x, y, w, h } = btn.rect;
    const radius = btn.radius ?? 14;
    const pressOffset = pressed ? 3 : 0;
    const lipDepth = btn.disabled ? 2 : 4;

    ctx.save();
    if (btn.disabled) {
      ctx.globalAlpha = 0.58;
    }

    if (!pressed) {
      roundRectPath(ctx, x, y + lipDepth, w, h, radius);
      ctx.fillStyle = btn.lipColor;
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = btn.outlineColor ?? '#3B1A08';
      ctx.stroke();
    }

    roundRectPath(ctx, x, y + pressOffset, w, h, radius);
    const grad = ctx.createLinearGradient(x, y + pressOffset, x, y + pressOffset + h);
    grad.addColorStop(0, btn.bgTop);
    grad.addColorStop(1, btn.bgBottom);
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.lineWidth = 2.2;
    ctx.strokeStyle = btn.outlineColor ?? '#3B1A08';
    ctx.stroke();

    // 仅在显式开启 glossy（主圆角大胶囊按钮）时绘制柔和反光，其余按钮保持干净纯粹无多余遮罩
    if (btn.glossy) {
      roundRectPath(
        ctx,
        x + 6,
        y + pressOffset + 3,
        w - 12,
        Math.max(6, h * 0.24),
        Math.max(4, radius - 5),
      );
      ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
      ctx.fill();
    }

    const cx = x + w / 2;
    const cy = y + pressOffset + h / 2 + (btn.subLabel ? -7 : 1);

    if (btn.icon) {
      this.drawButtonIcon(ctx, btn.icon, cx, y + pressOffset + h / 2);
    } else {
      const fontSize = btn.fontSize ?? 16;
      const textColor = btn.textColor ?? '#FFFFFF';
      const strokeColor =
        btn.textStrokeColor ??
        (textColor === '#3B1A08' ? 'rgba(255, 251, 235, 0.55)' : '#3B1A08');
      const strokeWidth =
        btn.textStrokeWidth ?? (textColor === '#3B1A08' ? 0 : 3.2);
      const labelFont = `900 ${fontSize}px system-ui, -apple-system, "PingFang SC", sans-serif`;

      if (btn.prefixIcon) {
        const iconSize = Math.max(9.5, Math.round(fontSize * 0.88));
        const gap = Math.max(4, Math.round(fontSize * 0.34));
        drawIconLabel(ctx, {
          icon: btn.prefixIcon,
          text: btn.label,
          x: cx,
          y: cy,
          font: labelFont,
          textColor,
          iconColor: btn.prefixIconColor ?? textColor,
          iconSize,
          gap,
          align: 'center',
          strokeColor,
          strokeWidth,
        });
      } else {
        drawOutlinedText(
          ctx,
          btn.label,
          cx,
          cy,
          labelFont,
          textColor,
          strokeColor,
          strokeWidth,
        );
      }

      if (btn.subLabel) {
        drawOutlinedText(
          ctx,
          btn.subLabel,
          cx,
          y + pressOffset + h / 2 + 12,
          `700 11px system-ui, -apple-system, "PingFang SC", sans-serif`,
          '#FEF3C7',
          '#3B1A08',
          2.5,
        );
      }
    }

    ctx.restore();
  }

  private drawButtonIcon(
    ctx: CanvasRenderingContext2D,
    icon: CanvasButtonIcon,
    cx: number,
    cy: number,
  ): void {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (icon === 'help') {
      drawOutlinedText(
        ctx,
        '?',
        cx,
        cy + 1,
        '900 22px system-ui, -apple-system, sans-serif',
        '#FFFFFF',
        '#3B1A08',
        3.6,
      );
    } else if (icon === 'pause') {
      for (const ox of [-4.5, 4.5]) {
        roundRectPath(ctx, cx + ox - 2.5, cy - 8, 5, 16, 2);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#3B1A08';
        ctx.stroke();
      }
    } else if (icon === 'sound_on' || icon === 'sound_off') {
      // 喇叭主体
      ctx.beginPath();
      ctx.moveTo(cx - 10, cy - 3.5);
      ctx.lineTo(cx - 5, cy - 3.5);
      ctx.lineTo(cx + 1, cy - 8.5);
      ctx.lineTo(cx + 1, cy + 8.5);
      ctx.lineTo(cx - 5, cy + 3.5);
      ctx.lineTo(cx - 10, cy + 3.5);
      ctx.closePath();
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = '#3B1A08';
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();

      if (icon === 'sound_on') {
        // 双重声波弧线
        ctx.strokeStyle = '#3B1A08';
        ctx.lineWidth = 3.8;
        ctx.beginPath();
        ctx.arc(cx + 2, cy, 5.5, -0.75, 0.75);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx + 2, cy, 9.5, -0.75, 0.75);
        ctx.stroke();

        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx + 2, cy, 5.5, -0.75, 0.75);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx + 2, cy, 9.5, -0.75, 0.75);
        ctx.stroke();
      } else {
        // 静音斜叉
        ctx.strokeStyle = '#3B1A08';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(cx + 4.5, cy - 4.5);
        ctx.lineTo(cx + 10.5, cy + 4.5);
        ctx.moveTo(cx + 10.5, cy - 4.5);
        ctx.lineTo(cx + 4.5, cy + 4.5);
        ctx.stroke();

        ctx.strokeStyle = '#FCA5A5';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(cx + 4.5, cy - 4.5);
        ctx.lineTo(cx + 10.5, cy + 4.5);
        ctx.moveTo(cx + 10.5, cy - 4.5);
        ctx.lineTo(cx + 4.5, cy + 4.5);
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  public drawSlider(ctx: CanvasRenderingContext2D, slider: CanvasSliderDef): void {
    this.registerSlider(slider);
    const { x, y, w, label, valueText, min, max, value, accentColor } = slider;
    const ratio = Math.max(0, Math.min(1, (value - min) / (max - min)));
    const knobX = x + ratio * w;
    const trackH = 10;

    ctx.save();

    ctx.font = '800 13px system-ui, -apple-system, "PingFang SC", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = '#FEF3C7';
    ctx.fillText(label, x, y - 13);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#FDE047';
    ctx.fillText(valueText, x + w, y - 13);

    roundRectPath(ctx, x, y - trackH / 2, w, trackH, trackH / 2);
    ctx.fillStyle = '#1E110B';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#5C2D16';
    ctx.stroke();

    if (ratio > 0.02) {
      roundRectPath(ctx, x, y - trackH / 2, Math.max(trackH, ratio * w), trackH, trackH / 2);
      ctx.fillStyle = accentColor;
      ctx.fill();
    }

    const isDragging = this.activeSliderId === slider.id;
    const knobR = isDragging ? 13 : 11;
    ctx.beginPath();
    ctx.arc(knobX, y, knobR, 0, Math.PI * 2);
    ctx.fillStyle = '#FDE047';
    ctx.fill();
    ctx.lineWidth = 2.8;
    ctx.strokeStyle = '#3B1A08';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(knobX - 2, y - 2, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();

    ctx.restore();
  }
}
