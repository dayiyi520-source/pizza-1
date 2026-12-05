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

      drawOutlinedText(
        ctx,
        btn.label,
        cx,
        cy,
        `900 ${fontSize}px system-ui, -apple-system, "PingFang SC", sans-serif`,
        textColor,
        strokeColor,
        strokeWidth,
      );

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
