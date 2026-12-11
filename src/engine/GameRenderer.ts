/**
 * GameRenderer.ts
 * 单 Canvas 全场景渲染器：
 * 还原温馨烛光意式餐厅氛围（护墙板木纹、暖光吊灯、摇曳烛台、餐桌旗帜、无机械爪悬浮披萨与下落速度线），
 * 随海拔攀升平滑演进至城市屋顶、流云与璀璨星空；绘制逐块局部倾角摇晃、完美金色光环与连击星爆徽章、
 * 以及全套零 DOM 的精致玻璃描金主界面、闯关选关、图鉴、趣味工坊、挑战码键盘、排行榜与结算弹窗。
 */

import {
  drawScoreCardGraphic,
  IPlatformAdapter,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  ScoreCardData,
  TouchPoint,
} from '../platform/PlatformAdapter';
import {
  CanvasUIManager,
  drawFittedText,
  drawIconLabel,
  drawOutlinedText,
  drawStarIcon,
  drawVectorIcon,
  drawWrappedText,
  Rect,
  roundRectPath,
  VectorIconKind,
  wrapTextLines,
} from './CanvasUI';
import {
  BoosterType,
  CAMPAIGN_STAGES,
  CRITICAL_TILT_RAD,
  DEFAULT_PHYSICS,
  GameCore,
  GlazeRing,
  LeaderboardTab,
  LAB_HOT_PAGE_SIZE,
  MAX_BOOSTER_STOCK,
  FREE_DAILY_BOOSTERS,
  BOOSTER_AD_DAILY_CAP,
  PLATTER_WORLD_Y,
  STACK_STEP_Y,
  STAGE_CHAPTERS,
  StarburstBadge,
  WORLD_CENTER_X,
  PIZZA_SKINS,
} from './GameCore';
import { ANCHOR_FLAVOR_INDEX, PIZZA_FLAVORS, ResourceManager } from './ResourceManager';

const KEYPAD_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

export class GameRenderer {
  private platform: IPlatformAdapter;
  private core: GameCore;
  private resources: ResourceManager;
  public readonly ui: CanvasUIManager;

  private lastSliderSoundTime = 0;

  /** 以设计区 + 四周 bleed 铺满全屏（用于弹窗遮罩/背景，避免安全区外露出黑边）。 */
  private fillViewport(ctx: CanvasRenderingContext2D, color: string): void {
    const v = this.platform.getViewport();
    ctx.fillStyle = color;
    ctx.fillRect(
      -v.bleedLeft,
      -v.bleedTop,
      LOGICAL_WIDTH + v.bleedLeft + v.bleedRight,
      LOGICAL_HEIGHT + v.bleedTop + v.bleedBottom,
    );
  }

  constructor(platform: IPlatformAdapter, core: GameCore, resources: ResourceManager) {
    this.platform = platform;
    this.core = core;
    this.resources = resources;
    this.ui = new CanvasUIManager();
  }

  public handleTouchStart(pt: TouchPoint): void {
    const consumed = this.ui.handleTouchStart(pt);
    if (consumed || this.core.adModal?.active) return;

    if (this.core.state === 'PLAYING' && pt.y > 72) {
      this.core.triggerDrop();
    }
  }

  public handleTouchMove(pt: TouchPoint): void {
    this.ui.handleTouchMove(pt);
  }

  public handleTouchEnd(pt: TouchPoint): void {
    this.ui.handleTouchEnd(pt);
  }

  public render(): void {
    const { ctx } = this.platform.getCanvas();
    this.ui.beginFrame();

    ctx.save();

    if (this.core.shakeTime > 0 && !this.core.reducedMotion) {
      const mag = this.core.shakeMagnitude * (this.core.shakeTime / 0.25);
      const sx = (Math.random() - 0.5) * 2 * mag;
      const sy = (Math.random() - 0.5) * 2 * mag;
      ctx.translate(sx, sy);
    }

    this.drawBackdrop(ctx);
    this.drawWorld(ctx);

    switch (this.core.state) {
      case 'TITLE':
        this.drawTitleScreen(ctx);
        break;
      case 'STAGE_SELECT':
        this.drawStageSelectScreen(ctx);
        break;
      case 'SUPPLY':
        this.drawTitleScreen(ctx);
        this.drawSupplyModal(ctx);
        break;
      case 'CATALOG':
        this.drawCatalogScreen(ctx);
        break;
      case 'PLAYING':
        this.drawPlayingHUD(ctx);
        if (this.core.preRunLoadoutOpen) this.drawPreRunLoadout(ctx);
        else if (this.core.stageBoosterDrawerOpen) this.drawStageBoosterDrawer(ctx);
        break;
      case 'PAUSED':
        this.drawPlayingHUD(ctx);
        this.drawPauseModal(ctx);
        break;
      case 'HOW_TO_PLAY':
        if (this.core.howToPlayReturnState === 'TITLE') {
          this.drawTitleScreen(ctx);
        } else {
          this.drawPlayingHUD(ctx);
        }
        this.drawHowToPlayModal(ctx);
        break;
      case 'ROUND_SUMMARY':
        this.drawPlayingHUD(ctx);
        this.drawRoundSummaryModal(ctx);
        break;
      case 'SCORE_CARD':
        this.drawPlayingHUD(ctx);
        this.drawScoreCardModal(ctx);
        break;
      case 'LAB':
        this.drawLabScreen(ctx);
        break;
      case 'LEADERBOARD':
        this.drawLeaderboardScreen(ctx);
        break;
      case 'CODE_INPUT':
        this.drawLabScreen(ctx);
        this.drawCodeInputModal(ctx);
        break;
      case 'GAME_OVER':
        this.drawPlayingHUD(ctx);
        this.drawGameOverModal(ctx);
        break;
      case 'DAILY_CHALLENGE':
        this.drawTitleScreen(ctx);
        this.drawDailyChallengeModal(ctx);
        break;
      case 'EVENTS':
        this.drawEventsScreen(ctx);
        break;
      case 'DAILY_SIGNIN':
        if (this.core.previousState === 'CATALOG') {
          this.drawCatalogScreen(ctx);
        } else if (this.core.previousState === 'EVENTS') {
          this.drawEventsScreen(ctx);
        } else if (this.core.previousState === 'STAGE_SELECT') {
          this.drawStageSelectScreen(ctx);
        } else {
          this.drawTitleScreen(ctx);
        }
        this.drawSigninModal(ctx);
        break;
      case 'CHAPTER_STORY':
        if (this.core.chapterStoryView.mode === 'list' || this.core.previousState === 'STAGE_SELECT') {
          this.drawStageSelectScreen(ctx);
        } else {
          this.drawPlayingHUD(ctx);
        }
        this.drawChapterStoryScreen(ctx);
        break;
    }

    if (this.core.adModal?.active) {
      this.drawAdOverlay(ctx);
    }

    this.drawToast(ctx);

    ctx.restore();
  }

  private drawBackdrop(ctx: CanvasRenderingContext2D): void {
    const w = LOGICAL_WIDTH;
    const h = LOGICAL_HEIGHT;
    const v = this.platform.getViewport();
    const left = -v.bleedLeft;
    const top = -v.bleedTop;
    const fullW = w + v.bleedLeft + v.bleedRight;
    const fullH = h + v.bleedTop + v.bleedBottom;
    const bottom = top + fullH;
    const camY = this.core.cameraY;

    const duskProgress = Math.min(1, Math.max(0, (camY - 40) / 170));
    const spaceProgress = Math.min(1, Math.max(0, (camY - 190) / 240));

    // 1. 墙面/天空渐变底色
    const bgGrad = ctx.createLinearGradient(0, top, 0, bottom);
    if (spaceProgress > 0.45) {
      bgGrad.addColorStop(0, '#090D1F');
      bgGrad.addColorStop(0.55, '#1E1B4B');
      bgGrad.addColorStop(1, '#3B1927');
    } else if (duskProgress > 0.35) {
      bgGrad.addColorStop(0, '#2B1726');
      bgGrad.addColorStop(0.55, '#6B2A14');
      bgGrad.addColorStop(1, '#3E170A');
    } else {
      bgGrad.addColorStop(0, '#4E2012');
      bgGrad.addColorStop(0.52, '#783319');
      bgGrad.addColorStop(1, '#3A160B');
    }
    ctx.fillStyle = bgGrad;
    ctx.fillRect(left, top, fullW, fullH);

    // 2. 城市屋顶剪影（攀升中段可见）
    const cityY = 480 + camY * 0.45;
    if (cityY < bottom + 120 && camY > 12) {
      ctx.save();
      ctx.globalAlpha = Math.min(0.65, duskProgress * 0.75);
      ctx.fillStyle = '#1E1324';
      const buildings = [
        [0, 56, 85],
        [52, 48, 120],
        [96, 62, 74],
        [154, 44, 110],
        [194, 58, 92],
        [248, 52, 130],
        [296, 82, 82],
      ];
      for (const [bx, bw, bh] of buildings) {
        ctx.fillRect(bx, cityY - bh, bw, bh + 180);
        ctx.fillStyle = 'rgba(253, 224, 71, 0.45)';
        for (let wy = cityY - bh + 12; wy < cityY - 10; wy += 18) {
          for (let wx = bx + 8; wx < bx + bw - 10; wx += 14) {
            if ((wx + wy) % 3 !== 0) ctx.fillRect(wx, wy, 6, 8);
          }
        }
        ctx.fillStyle = '#1E1324';
      }
      ctx.restore();
    }

    // 3. 漂浮流云
    if (duskProgress > 0.15) {
      ctx.save();
      const cloudAlpha = Math.min(0.3, duskProgress * 0.34) * (1 - spaceProgress * 0.6);
      ctx.fillStyle = `rgba(254, 243, 199, ${cloudAlpha})`;
      const clouds = [
        [0.18, 180, 38],
        [0.72, 260, 44],
        [0.42, 360, 32],
      ];
      for (const [rx, cy, cw] of clouds) {
        const drift = ((this.core.elapsedTime * 12 + rx * w) % (w + 100)) - 50;
        const py = cy + (camY * 0.28) % 240;
        ctx.beginPath();
        ctx.ellipse(drift, py, cw, 14, 0, 0, Math.PI * 2);
        ctx.ellipse(drift - cw * 0.45, py + 4, cw * 0.6, 10, 0, 0, Math.PI * 2);
        ctx.ellipse(drift + cw * 0.45, py + 4, cw * 0.6, 10, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 4. 温馨木质护墙板、暖光窗格与挂饰（低空室内可见，随相机平滑下移）
    const roomAlpha = Math.max(0, 1 - camY / 230);
    if (roomAlpha > 0.02) {
      ctx.save();
      ctx.globalAlpha = roomAlpha;

      // 上墙面暖光窗格（右上方温馨格子窗，呼应参考视频）
      this.drawWarmWindow(ctx, w - 74, 154 + camY * 0.6, 46, 56);
      this.drawWallFrame(ctx, 42, 168 + camY * 0.6);

      // 护墙板垂直木条纹（从 y=268 向下到餐桌）
      const wainscotY = 268 + camY * 0.78;
      if (wainscotY < bottom) {
        ctx.fillStyle = '#5E2914';
        ctx.fillRect(left, wainscotY, fullW, bottom - wainscotY);

        // 垂直木板缝
        ctx.strokeStyle = 'rgba(34, 12, 4, 0.42)';
        ctx.lineWidth = 1.5;
        for (let sx = left + 16; sx < left + fullW; sx += 22) {
          ctx.beginPath();
          ctx.moveTo(sx, wainscotY + 10);
          ctx.lineTo(sx, bottom);
          ctx.stroke();
        }

        // 护墙板顶部雕花压条
        ctx.fillStyle = '#854020';
        ctx.fillRect(left, wainscotY, fullW, 10);
        ctx.fillStyle = 'rgba(253, 224, 71, 0.14)';
        ctx.fillRect(left, wainscotY, fullW, 2);
      }
      ctx.restore();
    }

    // 5. 高空星辰
    if (spaceProgress > 0.05) {
      ctx.save();
      const starSeeds = [
        [42, 70, 2],
        [110, 45, 1.5],
        [285, 58, 2.2],
        [330, 120, 1.6],
        [65, 185, 1.8],
        [240, 155, 1.4],
        [312, 225, 2.1],
        [152, 92, 1.5],
        [88, 265, 1.7],
        [210, 48, 2.0],
      ];
      ctx.fillStyle = '#FEF08A';
      for (const [sx, sy, sr] of starSeeds) {
        const twinkle = 0.6 + 0.4 * Math.sin(this.core.elapsedTime * 3.2 + sx);
        ctx.globalAlpha = spaceProgress * twinkle;
        ctx.beginPath();
        ctx.arc(sx, sy, sr, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 6. 高度里程碑虚线标尺 + 历史最佳 BEST 标旗（对应图1）
    if (
      this.core.state === 'PLAYING' ||
      this.core.state === 'PAUSED' ||
      this.core.state === 'HOW_TO_PLAY'
    ) {
      ctx.save();
      ctx.font = '800 11px system-ui, sans-serif';
      ctx.textAlign = 'right';
      const targetH = this.core.activeStage?.targetHeight;
      for (let tier = 5; tier <= 100; tier += 5) {
        const markerY = PLATTER_WORLD_Y - tier * STACK_STEP_Y + camY;
        if (markerY > 95 && markerY < h - 80) {
          ctx.strokeStyle = this.core.highContrast
            ? 'rgba(253, 224, 71, 0.42)'
            : 'rgba(253, 224, 71, 0.2)';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([6, 6]);
          ctx.beginPath();
          ctx.moveTo(22, markerY);
          ctx.lineTo(w - 22, markerY);
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.fillStyle = 'rgba(253, 224, 71, 0.62)';
          ctx.fillText(`${tier} 层`, w - 26, markerY - 5);
        }
      }

      if (!targetH && this.core.bestHeight >= 2) {
        const bestY = PLATTER_WORLD_Y - this.core.bestHeight * STACK_STEP_Y + camY;
        if (bestY > 90 && bestY < h - 75) {
          ctx.strokeStyle = 'rgba(251, 191, 36, 0.72)';
          ctx.lineWidth = 1.8;
          ctx.setLineDash([7, 5]);
          ctx.beginPath();
          ctx.moveTo(24, bestY);
          ctx.lineTo(w - 64, bestY);
          ctx.stroke();
          ctx.setLineDash([]);

          // 右侧 最高 标旗
          roundRectPath(ctx, w - 60, bestY - 11, 46, 22, 4);
          ctx.fillStyle = '#991B1B';
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = '#FBBF24';
          ctx.stroke();

          ctx.font = '900 10px system-ui, "PingFang SC", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#FEF3C7';
          ctx.fillText('最高', w - 37, bestY);
        }
      }

      if (targetH) {
        const goalY = PLATTER_WORLD_Y - targetH * STACK_STEP_Y + camY;
        if (goalY > 90 && goalY < h - 75) {
          ctx.strokeStyle = '#34D399';
          ctx.lineWidth = 2.2;
          ctx.setLineDash([8, 5]);
          ctx.beginPath();
          ctx.moveTo(16, goalY);
          ctx.lineTo(w - 16, goalY);
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.fillStyle = '#6EE7B7';
          ctx.textAlign = 'left';
          ctx.fillText(`订单终点 ${targetH}层`, 20, goalY - 6);
        }
      }
      ctx.restore();
    }

    // 7. 温馨琥珀玻璃吊灯（随空气轻微摇曳）
    const lampAlpha = Math.max(0, 1 - camY / 210);
    if (lampAlpha > 0.02) {
      ctx.save();
      ctx.globalAlpha = lampAlpha;
      this.drawAmberLantern(ctx, 48, 72 + Math.sin(this.core.elapsedTime * 1.4) * 2, 0.92);
      this.drawAmberLantern(ctx, w - 48, 86 + Math.cos(this.core.elapsedTime * 1.3) * 2, 0.85);
      ctx.restore();
    }

    // 8. 底部实木长桌、米色条纹桌旗、两侧摇曳烛台与装饰水果
    const tableY = PLATTER_WORLD_Y + 22 + camY;
    if (tableY < bottom + 40) {
      // 餐桌受光面渐变
      const tblGrad = ctx.createLinearGradient(0, tableY, 0, bottom);
      tblGrad.addColorStop(0, '#9A5226');
      tblGrad.addColorStop(0.25, '#783B19');
      tblGrad.addColorStop(1, '#3D1B09');
      ctx.fillStyle = tblGrad;
      ctx.fillRect(left, tableY, fullW, bottom - tableY + 40);

      // 桌沿高光与暗边
      ctx.fillStyle = '#B86A35';
      ctx.fillRect(left, tableY, fullW, 5);
      ctx.fillStyle = '#2B1005';
      ctx.fillRect(left, tableY + 56, fullW, 6);

      // 中央米白与陶红条纹桌旗
      const runnerW = 84;
      const runnerX = (w - runnerW) / 2;
      ctx.fillStyle = '#F5E6CC';
      ctx.beginPath();
      ctx.moveTo(runnerX + 8, tableY + 4);
      ctx.lineTo(runnerX + runnerW - 8, tableY + 4);
      ctx.lineTo(runnerX + runnerW + 6, tableY + 70);
      ctx.lineTo(runnerX - 6, tableY + 70);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#D97745';
      ctx.fillRect(runnerX + 10, tableY + 4, 5, 66);
      ctx.fillRect(runnerX + runnerW - 15, tableY + 4, 5, 66);

      // 左右两侧温馨摇曳烛台与桌面点缀
      this.drawCandleStick(ctx, 34, tableY + 26);
      this.drawCandleStick(ctx, w - 34, tableY + 26);
      this.drawTableGarnish(ctx, 64, tableY + 34, '#EA580C');
      this.drawTableGarnish(ctx, w - 66, tableY + 36, '#D97706');
    }
  }

  private drawWarmWindow(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
    ctx.save();
    const glow = ctx.createRadialGradient(x + w / 2, y + h / 2, 6, x + w / 2, y + h / 2, 60);
    glow.addColorStop(0, 'rgba(251, 191, 36, 0.25)');
    glow.addColorStop(1, 'rgba(251, 191, 36, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x + w / 2, y + h / 2, 60, 0, Math.PI * 2);
    ctx.fill();

    roundRectPath(ctx, x, y, w, h, 4);
    ctx.fillStyle = 'rgba(245, 158, 11, 0.42)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#3B1A08';
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(x + w / 2, y);
    ctx.lineTo(x + w / 2, y + h);
    ctx.moveTo(x, y + h / 2);
    ctx.lineTo(x + w, y + h / 2);
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#4A210D';
    ctx.stroke();
    ctx.restore();
  }

  private drawWallFrame(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    ctx.save();
    roundRectPath(ctx, x, y, 36, 44, 4);
    ctx.fillStyle = 'rgba(254, 243, 199, 0.14)';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#3B1A08';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(x + 18, y + 22, 9, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(245, 158, 11, 0.35)';
    ctx.fill();
    ctx.restore();
  }

  private drawAmberLantern(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number): void {
    ctx.save();
    ctx.translate(x, 0);
    ctx.scale(scale, scale);

    ctx.strokeStyle = '#2B1005';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, y);
    ctx.stroke();

    const glow = ctx.createRadialGradient(0, y + 18, 4, 0, y + 18, 66);
    glow.addColorStop(0, 'rgba(253, 224, 71, 0.45)');
    glow.addColorStop(0.5, 'rgba(245, 158, 11, 0.16)');
    glow.addColorStop(1, 'rgba(245, 158, 11, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, y + 18, 66, 0, Math.PI * 2);
    ctx.fill();

    // 提灯外框与暖光玻璃
    roundRectPath(ctx, -11, y + 4, 22, 26, 6);
    ctx.fillStyle = '#FDE047';
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = '#3B1A08';
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(0, y + 17, 5, 0, Math.PI * 2);
    ctx.fill();

    // 顶帽
    ctx.beginPath();
    ctx.moveTo(-13, y + 5);
    ctx.lineTo(13, y + 5);
    ctx.lineTo(8, y);
    ctx.lineTo(-8, y);
    ctx.closePath();
    ctx.fillStyle = '#451A03';
    ctx.fill();
    ctx.restore();
  }

  private drawCandleStick(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    const flicker = Math.sin(this.core.elapsedTime * 11 + x) * 1.4;
    ctx.save();

    // 柔和烛光晕
    const halo = ctx.createRadialGradient(x, y - 34, 2, x, y - 34, 42);
    halo.addColorStop(0, 'rgba(254, 240, 138, 0.52)');
    halo.addColorStop(1, 'rgba(245, 158, 11, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(x, y - 34, 42, 0, Math.PI * 2);
    ctx.fill();

    // 金色烛台底座
    ctx.fillStyle = '#D97706';
    ctx.strokeStyle = '#3B1A08';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(x, y, 10, 4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 白蜡烛身
    ctx.fillStyle = '#FFFBEB';
    ctx.fillRect(x - 3.5, y - 26, 7, 25);
    ctx.strokeRect(x - 3.5, y - 26, 7, 25);

    // 跳跃烛火
    ctx.beginPath();
    ctx.moveTo(x, y - 40 + flicker * 0.4);
    ctx.quadraticCurveTo(x + 5, y - 31, x, y - 27);
    ctx.quadraticCurveTo(x - 5, y - 31, x, y - 40 + flicker * 0.4);
    ctx.fillStyle = '#FDE047';
    ctx.fill();
    ctx.restore();
  }

  private drawTableGarnish(ctx: CanvasRenderingContext2D, x: number, y: number, color: string): void {
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(x, y, 9, 7, 0, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#3B1A08';
    ctx.stroke();
    ctx.fillStyle = '#16A34A';
    ctx.fillRect(x - 1, y - 10, 2, 4);
    ctx.restore();
  }

  private drawWorld(ctx: CanvasRenderingContext2D): void {
    const camY = this.core.cameraY;
    const platterX = WORLD_CENTER_X + this.core.platterOffsetX;
    const platterScreenY = PLATTER_WORLD_Y + camY - (this.core.state === 'TITLE' ? 62 : 0);

    // 0. 移动餐盘滑轨指示（支持主厨闯关与无尽动态阶段）
    const activePlatterAmp = this.core.getActivePlatterMoveAmp();
    if (activePlatterAmp > 0 && platterScreenY < LOGICAL_HEIGHT + 70) {
      ctx.save();
      const amp = activePlatterAmp + 52;
      roundRectPath(ctx, WORLD_CENTER_X - amp, platterScreenY + 28, amp * 2, 10, 5);
      ctx.fillStyle = '#1E293B';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#94A3B8';
      ctx.stroke();
      ctx.restore();
    }

    // 1. 餐盘底座（加暖光底晕 + 空盘靶心光圈指引）
    const platterSurf = this.resources.getPlatterSprite();
    if (platterScreenY < LOGICAL_HEIGHT + 70) {
      const dangerJitter =
        this.core.wobbleDanger > 0.72 && !this.core.isCollapsing && !this.core.reducedMotion
          ? Math.sin(this.core.elapsedTime * 42) * 1.8
          : 0;

      ctx.save();
      ctx.translate(platterX + dangerJitter, platterScreenY + 12);
      ctx.rotate(this.core.towerAngle * 0.14);

      const plateGlow = ctx.createRadialGradient(0, -4, 8, 0, -4, 78);
      plateGlow.addColorStop(0, 'rgba(253, 224, 71, 0.25)');
      plateGlow.addColorStop(1, 'rgba(253, 224, 71, 0)');
      ctx.fillStyle = plateGlow;
      ctx.beginPath();
      ctx.ellipse(0, -4, 78, 24, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.drawImage(
        platterSurf.canvas,
        -platterSurf.width / 2,
        -platterSurf.height / 2,
        platterSurf.width,
        platterSurf.height,
      );

      // 底部空餐盘上的双层缩放指引光环（中心白环 + 外围黄环）
      if (this.core.stack.length === 0 && !this.core.isCollapsing) {
        this.drawTargetBullseyeRing(ctx, 0, -15, 146, 1.05);
      }
      ctx.restore();
    }

    // 2. 已堆叠披萨塔（含单块局部摇晃倾角 + 锚定稳塔光柱特效 + 顶部光圈指引）
    //    标题/选关/图鉴是"非对局界面"，即使有残留状态也不应把塔画出来
    const isMenuScene =
      this.core.state === 'TITLE' || this.core.state === 'STAGE_SELECT' || this.core.state === 'CATALOG';
    if (!this.core.isCollapsing && !isMenuScene) {
      ctx.save();
      ctx.translate(platterX, platterScreenY);
      ctx.rotate(this.core.towerAngle);

      const isStabilized =
        (this.core.stabilizeTimer > 0 || this.core.shieldBoostTimer > 0) &&
        this.core.stack.length > 0;
      const activeStabTimer = Math.max(this.core.stabilizeTimer, this.core.shieldBoostTimer);
      const stabAlpha = isStabilized
        ? Math.min(1, activeStabTimer * 1.5) * (0.72 + 0.28 * Math.sin(this.core.elapsedTime * 7))
        : 0;

      // 第 5 块锚定披萨稳固塔身：左右双侧青金色稳固光柱护盾（包裹塔身）
      if (isStabilized) {
        const topItem = this.core.stack[this.core.stack.length - 1];
        const towerTopY = topItem.localY - PLATTER_WORLD_Y - 12;
        const towerBottomY = 6;
        const pillarH = Math.max(40, towerBottomY - towerTopY);

        for (const side of [-1, 1]) {
          const px = topItem.localOffset * 0.5 + side * 72;
          const pGrad = ctx.createLinearGradient(px, towerBottomY, px, towerTopY);
          pGrad.addColorStop(0, `rgba(34, 211, 238, ${0.42 * stabAlpha})`);
          pGrad.addColorStop(0.5, `rgba(253, 224, 71, ${0.52 * stabAlpha})`);
          pGrad.addColorStop(1, `rgba(34, 211, 238, 0)`);
          ctx.fillStyle = pGrad;
          ctx.fillRect(px - 3, towerTopY, 6, pillarH);
        }
      }

      for (let i = 0; i < this.core.stack.length; i++) {
        const item = this.core.stack[i];
        const relY = item.localY - PLATTER_WORLD_Y + (item.bounceY || 0);
        const sprite = this.resources.getPizzaSprite(
          item.flavorIndex,
          this.getSelectedSkinPaint(),
        );
        const sx = 1 + item.squash * 0.25;
        const sy = 1 - item.squash * 0.35;

        ctx.save();
        ctx.translate(item.localOffset, relY);
        ctx.rotate(item.localTilt);
        ctx.scale(sx, sy);

        if (this.core.highContrast) {
          ctx.beginPath();
          ctx.ellipse(0, 1, item.width * 0.52, 14, 0, 0, Math.PI * 2);
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 2;
          ctx.stroke();
        }

        ctx.drawImage(
          sprite.canvas,
          -sprite.width / 2,
          -sprite.height / 2,
          sprite.width,
          sprite.height,
        );

        // 塔身稳固期间：在锚定饼与每隔 2 层披萨周围亮起发光稳固光环带
        if (isStabilized && (item.flavorIndex === ANCHOR_FLAVOR_INDEX || i % 2 === 0 || i === this.core.stack.length - 1)) {
          ctx.beginPath();
          ctx.ellipse(0, 1, item.width * 0.57, 15, 0, 0, Math.PI * 2);
          ctx.strokeStyle =
            item.flavorIndex === ANCHOR_FLAVOR_INDEX
              ? `rgba(103, 232, 249, ${0.95 * stabAlpha})`
              : `rgba(253, 224, 71, ${0.65 * stabAlpha})`;
          ctx.lineWidth = item.flavorIndex === ANCHOR_FLAVOR_INDEX ? 3.2 : 2;
          ctx.stroke();
        }

        // 在最顶层披萨表面绘制双层缩放落点指引（中心白环 + 外围黄环）
        if (i === this.core.stack.length - 1 && this.core.state === 'PLAYING') {
          this.drawTargetBullseyeRing(ctx, 0, -4, item.width, 1.0);
        }

        ctx.restore();
      }
      ctx.restore();
    } else {
      for (const item of this.core.stack) {
        const sprite = this.resources.getPizzaSprite(
          item.flavorIndex,
          this.getSelectedSkinPaint(),
        );
        ctx.save();
        ctx.translate(item.fallX, item.fallY);
        ctx.rotate(item.fallRot);
        ctx.drawImage(
          sprite.canvas,
          -sprite.width / 2,
          -sprite.height / 2,
          sprite.width,
          sprite.height,
        );
        ctx.restore();
      }
    }

    // 2.5 空中收缩糖霜环（自然随机环与道具环分开绘制）
    if (this.core.glazeRing?.active && !this.core.isCollapsing) {
      this.drawGlazeRing(ctx, this.core.glazeRing);
    }
    if (this.core.boosterGlazeRing?.active && !this.core.isCollapsing) {
      this.drawGlazeRing(ctx, this.core.boosterGlazeRing);
    }

    // 3. 正在下落的披萨 + 向上垂直动感速度拖影线
    if (this.core.fallingPizza.active) {
      const fp = this.core.fallingPizza;
      const sprite = this.resources.getPizzaSprite(
        fp.flavorIndex,
        this.getSelectedSkinPaint(),
      );
      ctx.save();
      ctx.translate(fp.x, fp.y);

      // 垂直速度光线
      if (!this.core.reducedMotion) {
        const streakLen = Math.min(82, Math.max(26, fp.vy * 0.14));
        for (const ox of [-42, -22, 0, 22, 42]) {
          const sGrad = ctx.createLinearGradient(ox, -6, ox, -6 - streakLen);
          sGrad.addColorStop(0, 'rgba(254, 243, 199, 0.52)');
          sGrad.addColorStop(1, 'rgba(254, 243, 199, 0)');
          ctx.strokeStyle = sGrad;
          ctx.lineWidth = ox === 0 ? 3 : 2;
          ctx.beginPath();
          ctx.moveTo(ox, -6);
          ctx.lineTo(ox, -6 - streakLen * (ox === 0 ? 1.15 : 0.85));
          ctx.stroke();
        }
      }

      ctx.rotate(fp.rotation);
      ctx.drawImage(
        sprite.canvas,
        -sprite.width / 2,
        -sprite.height / 2,
        sprite.width,
        sprite.height,
      );
      ctx.restore();
    }

    // 4. 无机械爪悬浮待投放披萨
    if (
      (this.core.state === 'PLAYING' ||
        this.core.state === 'TITLE' ||
        this.core.state === 'PAUSED' ||
        this.core.state === 'HOW_TO_PLAY') &&
      !this.core.isCollapsing &&
      !this.core.fallingPizza.active &&
      this.core.spawnCooldown <= 0
    ) {
      this.drawFloatingPizza(ctx);
    }

    this.drawRings(ctx);
    this.drawParticles(ctx);
    this.drawCollapseImpactFlash(ctx);
    this.drawStarburstBadges(ctx);
    this.drawFloatingTexts(ctx);
  }

  private drawTargetBullseyeRing(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    targetWidth: number,
    scale: number,
  ): void {
    const wave = this.core.reducedMotion ? 0 : Math.sin(this.core.elapsedTime * 5.2);
    const outerPulse = 1.0 + 0.18 * wave;
    const innerPulse = 1.0 + 0.44 * wave;

    const outerRx = targetWidth * 0.56 * outerPulse;
    const outerRy = targetWidth * 0.15 * outerPulse;
    const innerRx = 19 * scale * innerPulse;
    const innerRy = 6.2 * scale * innerPulse;

    ctx.save();

    // 0. 向外扩散的金色涟漪回响环（增强呼吸节奏可视度）
    if (!this.core.reducedMotion) {
      const ripplePhase = (this.core.elapsedTime * 1.1) % 1;
      const rippleRx = targetWidth * 0.52 * (0.95 + 0.28 * ripplePhase);
      const rippleRy = targetWidth * 0.14 * (0.95 + 0.28 * ripplePhase);
      ctx.save();
      ctx.globalAlpha = (1 - ripplePhase) * 0.65;
      ctx.beginPath();
      ctx.ellipse(x, y, rippleRx, rippleRy, 0, 0, Math.PI * 2);
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = '#FDE047';
      ctx.stroke();
      ctx.restore();
    }

    // 1. 披萨外围黄色缩放指引光环（外圈暖金发光晕 + 高亮黄环）
    ctx.save();
    if (!this.core.reducedMotion) {
      ctx.shadowColor = '#FACC15';
      ctx.shadowBlur = 14;
    }
    ctx.beginPath();
    ctx.ellipse(x, y, outerRx, outerRy, 0, 0, Math.PI * 2);
    ctx.lineWidth = 8.5;
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.38)';
    ctx.stroke();

    if (this.core.highContrast) {
      ctx.beginPath();
      ctx.ellipse(x, y, outerRx, outerRy, 0, 0, Math.PI * 2);
      ctx.lineWidth = 6;
      ctx.strokeStyle = 'rgba(28, 11, 3, 0.85)';
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.ellipse(x, y, outerRx, outerRy, 0, 0, Math.PI * 2);
    ctx.lineWidth = this.core.highContrast ? 4.2 : 3.8;
    ctx.strokeStyle = '#FEF08A';
    ctx.stroke();
    ctx.restore();

    // 2. 披萨中心白色大幅度缩放指引光环（柔白内晕 + 高亮纯白环）
    ctx.save();
    if (!this.core.reducedMotion) {
      ctx.shadowColor = '#FFFFFF';
      ctx.shadowBlur = 12;
    }
    const centerGlow = ctx.createRadialGradient(x, y, 2, x, y, innerRx * 1.55);
    centerGlow.addColorStop(0, 'rgba(255, 255, 255, 0.45)');
    centerGlow.addColorStop(0.65, 'rgba(253, 224, 71, 0.2)');
    centerGlow.addColorStop(1, 'rgba(253, 224, 71, 0)');
    ctx.fillStyle = centerGlow;
    ctx.beginPath();
    ctx.ellipse(x, y, innerRx * 1.55, innerRy * 1.7, 0, 0, Math.PI * 2);
    ctx.fill();

    if (this.core.highContrast) {
      ctx.beginPath();
      ctx.ellipse(x, y, innerRx, innerRy, 0, 0, Math.PI * 2);
      ctx.lineWidth = 6.5;
      ctx.strokeStyle = 'rgba(28, 11, 3, 0.85)';
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.ellipse(x, y, innerRx, innerRy, 0, 0, Math.PI * 2);
    ctx.lineWidth = this.core.highContrast ? 4.6 : 4.2;
    ctx.strokeStyle = '#FFFFFF';
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }

  private drawGlazeRing(ctx: CanvasRenderingContext2D, gr: GlazeRing): void {
    const r = gr.radius;
    const ry = r * 0.28;
    const urgency = 1 - gr.life / gr.maxLife;

    ctx.save();
    // 外层金色柔光环
    ctx.beginPath();
    ctx.ellipse(gr.x, gr.y, r + 4, ry + 2.5, 0, 0, Math.PI * 2);
    ctx.lineWidth = 6;
    ctx.strokeStyle = `rgba(253, 224, 71, ${0.35 + 0.25 * urgency})`;
    ctx.stroke();

    // 亮白金糖霜主环
    ctx.beginPath();
    ctx.ellipse(gr.x, gr.y, r, ry, 0, 0, Math.PI * 2);
    ctx.lineWidth = this.core.highContrast ? 4.2 : 3.2;
    ctx.strokeStyle = '#FFFBEB';
    ctx.stroke();

    // 缩圈提示文字
    drawOutlinedText(
      ctx,
      this.core.honeyRushActive ? '糖霜环 双倍!' : '穿过糖霜环!',
      gr.x,
      gr.y - ry - 12,
      '800 10px system-ui, "PingFang SC", sans-serif',
      '#FEF08A',
      '#3B1A08',
      3,
    );
    ctx.restore();
  }

  private getSelectedSkinPaint() {
    return PIZZA_SKINS.find((skin) => skin.id === this.core.selectedPizzaSkin);
  }

  private drawFloatingPizza(ctx: CanvasRenderingContext2D): void {
    const sx = this.core.swingX;
    const sy = this.core.swingY;
    const pizza = this.resources.getPizzaSprite(
      this.core.nextFlavorIndex,
      this.getSelectedSkinPaint(),
    );
    const flavor = PIZZA_FLAVORS[this.core.nextFlavorIndex];

    ctx.save();

    // 柔和金光悬浮底座光晕（取代机械钢丝与夹具爪）
    const aura = ctx.createRadialGradient(sx, sy + 6, 6, sx, sy + 6, 68);
    aura.addColorStop(0, 'rgba(254, 240, 138, 0.34)');
    aura.addColorStop(1, 'rgba(254, 240, 138, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.ellipse(sx, sy + 6, 68, 22, 0, 0, Math.PI * 2);
    ctx.fill();

    // 新手试营业（第1关）3秒未操作时显示垂直对准虚线引导
    if (
      this.core.state === 'PLAYING' &&
      this.core.activeStage?.id === 1 &&
      this.core.stage1IdleTimer >= 3.0
    ) {
      const targetTopY =
        this.core.stack.length === 0
          ? PLATTER_WORLD_Y + this.core.cameraY - 4
          : this.core.stack[this.core.stack.length - 1].localY + this.core.cameraY - 8;
      if (targetTopY > sy + 28) {
        const pulse = 0.5 + 0.35 * Math.sin(this.core.elapsedTime * 6);
        ctx.save();
        ctx.setLineDash([6, 6]);
        ctx.strokeStyle = `rgba(253, 224, 71, ${pulse})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(sx, sy + 20);
        ctx.lineTo(sx, targetTopY);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(1, pulse + 0.15)})`;
        ctx.beginPath();
        ctx.arc(sx, targetTopY, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // 新手第一次投放引导：放在悬浮披萨下方、托盘上方，避开顶部得分板/阶段条/toast
    if (this.core.state === 'PLAYING' && this.core.stack.length === 0) {
      const bob = Math.sin(this.core.elapsedTime * 5) * 3.5;
      drawOutlinedText(
        ctx,
        '轻触屏幕投放',
        WORLD_CENTER_X,
        sy + 58 + bob,
        '900 16px system-ui, "PingFang SC", sans-serif',
        '#FFFFFF',
        '#3B1A08',
        4,
      );
      // 向下指示双折线（纯矢量绘制，避免 Android 字体缺字或偏位）
      ctx.save();
      ctx.translate(WORLD_CENTER_X, sy + 76 + bob);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(-6, -3);
      ctx.lineTo(0, 3);
      ctx.lineTo(6, -3);
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#3B1A08';
      ctx.stroke();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#FDE047';
      ctx.stroke();
      ctx.restore();
    }

    ctx.translate(sx, sy);
    ctx.rotate(this.core.swingAngle);
    ctx.drawImage(pizza.canvas, -pizza.width / 2, -pizza.height / 2, pizza.width, pizza.height);

    if (this.core.state === 'PLAYING' && flavor.badgeLabel) {
      drawOutlinedText(
        ctx,
        `${flavor.name} · ${flavor.badgeLabel}`,
        0,
        -28,
        '900 11px system-ui, "PingFang SC", sans-serif',
        '#FEF08A',
        '#3B1A08',
        3,
      );
    }

    ctx.restore();
  }

  private drawRings(ctx: CanvasRenderingContext2D): void {
    for (const r of this.core.rings) {
      const alpha = Math.max(0, r.life / r.maxLife);
      const lw = r.lineWidth ?? 3.8;
      ctx.save();
      ctx.globalAlpha = alpha * 0.95;

      if (r.circular) {
        // 圆形爆裂冲击波（外圈光晕 + 主爆裂波 + 内侧高亮芯）
        ctx.beginPath();
        ctx.arc(r.x, r.y, r.radius + 4, 0, Math.PI * 2);
        ctx.lineWidth = lw + 5;
        ctx.strokeStyle = 'rgba(251, 146, 60, 0.35)';
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
        ctx.lineWidth = lw;
        ctx.strokeStyle = r.color;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(r.x, r.y, r.radius * 0.84, 0, Math.PI * 2);
        ctx.lineWidth = Math.max(1.8, lw * 0.45);
        ctx.strokeStyle = '#FFFFFF';
        ctx.stroke();
      } else {
        // 外圈金色扩散光晕（强化视觉冲击力）
        ctx.beginPath();
        ctx.ellipse(r.x, r.y, r.radius + 3, r.radius * 0.34 + 2, 0, 0, Math.PI * 2);
        ctx.lineWidth = lw + 4;
        ctx.strokeStyle = 'rgba(253, 224, 71, 0.38)';
        ctx.stroke();

        ctx.beginPath();
        ctx.ellipse(r.x, r.y, r.radius, r.radius * 0.32, 0, 0, Math.PI * 2);
        ctx.lineWidth = lw;
        ctx.strokeStyle = r.color;
        ctx.stroke();

        ctx.beginPath();
        ctx.ellipse(r.x, r.y, r.radius * 0.78, r.radius * 0.24, 0, 0, Math.PI * 2);
        ctx.lineWidth = Math.max(1.8, lw * 0.55);
        ctx.strokeStyle = '#FFFFFF';
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  /** 倒塌爆开瞬间的高对比核心闪光 + 放射状冲击线 + 全屏红金边缘震荡 */
  private drawCollapseImpactFlash(ctx: CanvasRenderingContext2D): void {
    if (this.core.collapseFlashTimer <= 0 || this.core.reducedMotion) return;
    const t = Math.min(1, this.core.collapseFlashTimer / this.core.collapseFlashDuration);
    const bx = this.core.collapseBlastX;
    const by = this.core.collapseBlastY;

    ctx.save();
    // 1. 中心亮白/金橙爆裂闪光球
    const coreR = 72 + (1 - t) * 145;
    const blastGrad = ctx.createRadialGradient(bx, by, 4, bx, by, coreR);
    blastGrad.addColorStop(0, `rgba(255, 255, 255, ${(t * 0.78).toFixed(3)})`);
    blastGrad.addColorStop(0.38, `rgba(253, 224, 71, ${(t * 0.55).toFixed(3)})`);
    blastGrad.addColorStop(0.75, `rgba(239, 68, 68, ${(t * 0.25).toFixed(3)})`);
    blastGrad.addColorStop(1, 'rgba(239, 68, 68, 0)');
    ctx.fillStyle = blastGrad;
    ctx.beginPath();
    ctx.arc(bx, by, coreR, 0, Math.PI * 2);
    ctx.fill();

    // 2. 14 道放射状漫画速度冲击线
    const rayCount = 14;
    const progress = 1 - t;
    for (let i = 0; i < rayCount; i++) {
      const a = (Math.PI * 2 * i) / rayCount + (i % 2 === 0 ? 0.08 : -0.06);
      const innerR = 26 + progress * 95;
      const outerR = innerR + 42 + (i % 3) * 26;
      ctx.beginPath();
      ctx.moveTo(bx + Math.cos(a) * innerR, by + Math.sin(a) * innerR);
      ctx.lineTo(bx + Math.cos(a) * outerR, by + Math.sin(a) * outerR);
      ctx.lineWidth = (i % 2 === 0 ? 3.4 : 2.2) * (0.4 + t * 0.6);
      ctx.lineCap = 'round';
      ctx.strokeStyle = i % 2 === 0
        ? `rgba(255, 251, 235, ${(t * 0.92).toFixed(3)})`
        : `rgba(251, 146, 60, ${(t * 0.82).toFixed(3)})`;
      ctx.stroke();
    }

    // 3. 瞬间红金冲击全屏边缘闪
    if (t > 0.2) {
      const edgeAlpha = (t - 0.2) * 0.24;
      this.fillViewport(ctx, `rgba(239, 68, 68, ${edgeAlpha.toFixed(3)})`);
    }
    ctx.restore();
  }

  private drawStarburstBadges(ctx: CanvasRenderingContext2D): void {
    for (const sb of this.core.starbursts) {
      this.drawSingleStarburstBadge(ctx, sb);
    }
  }

  private drawSingleStarburstBadge(ctx: CanvasRenderingContext2D, sb: StarburstBadge): void {
    const age = sb.maxLife - sb.life;
    const popScale = this.core.reducedMotion
      ? 1
      : age < 0.14
        ? 0.65 + (age / 0.14) * 0.42
        : age < 0.24
          ? 1.07 - ((age - 0.14) / 0.1) * 0.07
          : 1;
    const alpha = Math.min(1, sb.life * 3.2);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(sb.x, sb.y);
    ctx.scale(popScale, popScale);

    // 12 齿星爆底徽（对照图2效果）
    const spikes = 12;
    ctx.beginPath();
    for (let i = 0; i < spikes * 2; i++) {
      const a = (i * Math.PI) / spikes;
      const rX = i % 2 === 0 ? 54 : 35;
      const rY = i % 2 === 0 ? 38 : 25;
      if (i === 0) ctx.moveTo(Math.cos(a) * rX, Math.sin(a) * rY);
      else ctx.lineTo(Math.cos(a) * rX, Math.sin(a) * rY);
    }
    ctx.closePath();
    ctx.fillStyle = '#FFFBEB';
    ctx.fill();
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = sb.isPerfect ? '#D97706' : sb.accentColor;
    ctx.stroke();

    // 内层淡金星爆填充
    ctx.beginPath();
    for (let i = 0; i < spikes * 2; i++) {
      const a = (i * Math.PI) / spikes;
      const rX = i % 2 === 0 ? 47 : 31;
      const rY = i % 2 === 0 ? 32 : 21;
      if (i === 0) ctx.moveTo(Math.cos(a) * rX, Math.sin(a) * rY);
      else ctx.lineTo(Math.cos(a) * rX, Math.sin(a) * rY);
    }
    ctx.closePath();
    ctx.fillStyle = sb.isPerfect ? '#FDE68A' : '#FEF3C7';
    ctx.fill();

    // 中央粗体加分数字
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 18px system-ui, sans-serif';
    ctx.fillStyle = '#3B1A08';
    ctx.fillText(sb.pointsText, 0, -10);

    // 橙/绿胶囊判定标签（PERFECT! / GREAT! / ANCHOR!）
    const pillW = 78;
    const pillH = 20;
    roundRectPath(ctx, -pillW / 2, 1, pillW, pillH, 7);
    ctx.fillStyle = sb.accentColor;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#FFFBEB';
    ctx.stroke();

    ctx.font = '900 10px system-ui, sans-serif';
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(sb.titleText, 0, 11);

    // 底部暗棕小胶囊提示（2 MORE FOR 2X 等）
    if (sb.subText) {
      const subW = 92;
      roundRectPath(ctx, -subW / 2, 24, subW, 17, 8.5);
      ctx.fillStyle = '#2B1306';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#F59E0B';
      ctx.stroke();

      ctx.font = '800 8.5px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = '#FDE047';
      ctx.fillText(sb.subText, 0, 32.5);
    }

    ctx.restore();
  }

  private drawParticles(ctx: CanvasRenderingContext2D): void {
    for (const p of this.core.particles) {
      const alpha = Math.max(0, p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(p.x, p.y);
      ctx.fillStyle = p.color;

      if (p.shape === 'spark') {
        const angle = Math.atan2(p.vy, p.vx);
        ctx.rotate(angle);
        const len = p.size * (0.7 + alpha * 0.6);
        ctx.beginPath();
        ctx.moveTo(len * 0.65, 0);
        ctx.lineTo(0, -2.4);
        ctx.lineTo(-len * 0.65, 0);
        ctx.lineTo(0, 2.4);
        ctx.closePath();
        ctx.fill();
      } else if (p.shape === 'crust') {
        ctx.rotate(p.rot);
        ctx.beginPath();
        ctx.moveTo(0, -p.size * 0.65);
        ctx.lineTo(p.size * 0.6, p.size * 0.45);
        ctx.lineTo(-p.size * 0.55, p.size * 0.35);
        ctx.closePath();
        ctx.fill();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = '#78350F';
        ctx.stroke();
      } else {
        ctx.rotate(p.rot);
        if (p.shape === 'star') {
          ctx.beginPath();
          for (let i = 0; i < 5; i++) {
            const outerA = (i * Math.PI * 2) / 5 - Math.PI / 2;
            const innerA = outerA + Math.PI / 5;
            const r1 = p.size;
            const r2 = p.size * 0.45;
            if (i === 0) ctx.moveTo(Math.cos(outerA) * r1, Math.sin(outerA) * r1);
            else ctx.lineTo(Math.cos(outerA) * r1, Math.sin(outerA) * r1);
            ctx.lineTo(Math.cos(innerA) * r2, Math.sin(innerA) * r2);
          }
          ctx.closePath();
          ctx.fill();
        } else if (p.shape === 'cheese') {
          ctx.beginPath();
          ctx.ellipse(0, 0, p.size * 1.1, p.size * 0.55, 0, 0, Math.PI * 2);
          ctx.fill();
        } else if (p.shape === 'crumb') {
          ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.75);
        } else {
          ctx.beginPath();
          ctx.arc(0, 0, p.size * 0.65, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }
  }

  private drawFloatingTexts(ctx: CanvasRenderingContext2D): void {
    for (const ft of this.core.floatingTexts) {
      const alpha = Math.min(1, (ft.life / ft.maxLife) * 1.4);
      ctx.save();
      ctx.globalAlpha = alpha;
      drawOutlinedText(
        ctx,
        ft.text,
        ft.x,
        ft.y,
        `900 ${Math.round(18 * ft.scale)}px system-ui, "PingFang SC", sans-serif`,
        ft.color,
        '#3B1A08',
        4.2,
      );
      if (ft.subText) {
        drawOutlinedText(
          ctx,
          ft.subText,
          ft.x,
          ft.y + 19,
          '800 11px system-ui, "PingFang SC", sans-serif',
          '#FFFFFF',
          '#3B1A08',
          3,
        );
      }
      ctx.restore();
    }
  }

  private drawTitleScreen(ctx: CanvasRenderingContext2D): void {
    const w = LOGICAL_WIDTH;
    const cx = w / 2;

    const signinClaimed = this.core.signinState.claimedToday;
    const hasReturnHook = !this.core.dailyState.claimed || !signinClaimed;

    // 顶部左侧：活动中心（订单/怪物理/周挑战/签到合并入口）与补给站
    this.ui.drawButton(ctx, {
      id: 'title_events',
      rect: { x: 14, y: 16, w: 44, h: 44 },
      label: '活动',
      bgTop: '#8B5CF6',
      bgBottom: '#6D28D9',
      lipColor: '#4C1D95',
      outlineColor: '#EDE9FE',
      fontSize: 12,
      radius: 12,
      onClick: () => {
        this.platform.playSound('click');
        this.core.openEvents();
      },
    });
    if (hasReturnHook) {
      ctx.beginPath();
      ctx.arc(54, 20, 5, 0, Math.PI * 2);
      ctx.fillStyle = '#EF4444';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#FFFBEB';
      ctx.stroke();
    }

    // 顶部左侧第三个位置：游戏圈入口（仅微信端且配置了 openlink 时显示）
    if (this.platform.isGameClubEnabled()) {
      this.ui.drawButton(ctx, {
        id: 'title_game_club',
        rect: { x: 68, y: 16, w: 44, h: 44 },
        label: '圈子',
        bgTop: '#38BDF8',
        bgBottom: '#0284C7',
        lipColor: '#075985',
        outlineColor: '#E0F2FE',
        fontSize: 12,
        radius: 12,
        onClick: () => {
          this.platform.playSound('click');
          void this.platform.openGameClub().then((ok) => {
            if (!ok) this.core.showToast('游戏圈暂时打不开，请稍后重试');
          });
        },
      });
    }

    // 顶部右侧：玩法指南与音效控制（系统指引与设置，间距增加至 10px）
    this.ui.drawButton(ctx, {
      id: 'title_help',
      rect: { x: w - 112, y: 16, w: 44, h: 44 },
      label: '?',
      icon: 'help',
      bgTop: '#FBBF24',
      bgBottom: '#D97706',
      lipColor: '#78350F',
      outlineColor: '#FFFBEB',
      radius: 12,
      onClick: () => {
        this.platform.playSound('click');
        this.core.openHowToPlay('TITLE');
      },
    });

    this.drawMuteButton(ctx, w - 58, 16);

    // 兼容历史按钮标识
    this.ui.registerButton({
      id: 'title_daily',
      rect: { x: 0, y: 0, w: 0, h: 0 },
      label: '',
      bgTop: '',
      bgBottom: '',
      lipColor: '',
      onClick: () => this.core.openEvents(),
    });
    this.ui.registerButton({
      id: 'title_rank',
      rect: { x: 0, y: 0, w: 0, h: 0 },
      label: '',
      bgTop: '',
      bgBottom: '',
      lipColor: '',
      onClick: () => this.core.openLeaderboard(),
    });

    // 玻璃描金通透主标题牌
    const cardX = 36;
    const cardY = 96;
    const cardW = w - 72;
    const cardH = 148;

    ctx.save();
    roundRectPath(ctx, cardX, cardY, cardW, cardH, 24);
    ctx.fillStyle = 'rgba(38, 16, 8, 0.72)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.72)';
    ctx.stroke();

    roundRectPath(ctx, cardX + 6, cardY + 6, cardW - 12, cardH - 12, 19);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.25)';
    ctx.stroke();

    // 顶部星徽圆章
    ctx.beginPath();
    ctx.arc(cx, cardY, 17, 0, Math.PI * 2);
    ctx.fillStyle = '#F59E0B';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#FFFBEB';
    ctx.stroke();
    drawStarIcon(ctx, cx, cardY, 8.5, true, '#3B1A08');

    ctx.font = '800 12px system-ui, "PingFang SC", sans-serif';
    ctx.fillStyle = '#FDE68A';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('美味堆叠大作战', cx, cardY + 34);

    drawOutlinedText(
      ctx,
      '再来一块披萨',
      cx,
      cardY + 72,
      '900 29px system-ui, "PingFang SC", sans-serif',
      '#FFFFFF',
      '#2B1005',
      4.5,
    );

    // 副标题横幅
    roundRectPath(ctx, cx - 96, cardY + 104, 192, 26, 13);
    ctx.fillStyle = 'rgba(217, 119, 6, 0.85)';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#FDE68A';
    ctx.stroke();

    ctx.font = '800 11px system-ui, "PingFang SC", sans-serif';
    ctx.fillStyle = '#FFFBEB';
    ctx.fillText('稳稳堆叠 · 叠向星空', cx, cardY + 117);
    ctx.restore();

    const clearedStages = this.core.getClearedStageCount();
    const totalStars = this.core.getTotalStars();
    const stage = this.core.getTitlePreviewStage();
    const allCleared = clearedStages >= CAMPAIGN_STAGES.length;
    const bestShare = this.core.getBestChallengeShare();
    const hasBest = bestShare.height > 0 || bestShare.score > 0;
    const shareBest = () => {
      this.platform.playSound('click');
      const code = bestShare.code;
      const h = bestShare.height || undefined;
      const s = bestShare.score || undefined;
      this.core.trackEvent('share_click', { channel: 'home_best_score' });
      void this.platform
        .shareChallenge(code, h, s, this.core.playerAlias, h, 'emotion')
        .then((ok) => {
          const copy = this.platform.lastShareCopy;
          this.core.trackEvent('share_result', {
            channel: 'home_best_score',
            ok: ok ? 1 : 0,
            copy_id: copy?.id ?? '',
            copy_type: copy?.type ?? '',
          });
          this.core.showToast(ok ? '挑战已发出，等好友应战！' : `挑战码 ${code}，截图发给好友`);
        });
    };

    // 最佳成绩：文字和小分享图标整体居中，不抢主 CTA 的视觉。
    roundRectPath(ctx, cx - 116, 252, 232, 30, 15);
    ctx.fillStyle = 'rgba(36, 14, 5, 0.9)';
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.65)';
    ctx.stroke();
    const bestText = hasBest
      ? bestShare.score > 0
        ? `最高 ${bestShare.score} 分 · ${bestShare.height} 层`
        : `最高 ${bestShare.height} 层`
      : '还没有最佳成绩';
    ctx.font = '800 10.5px system-ui, "PingFang SC", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const bestTextW = ctx.measureText(bestText).width;
    const bestGap = hasBest ? 6 : 0;
    const bestIconW = hasBest ? 16 : 0;
    const bestStartX = cx - (bestTextW + bestGap + bestIconW) / 2;
    ctx.fillStyle = hasBest ? '#FDE68A' : '#A8A29E';
    ctx.fillText(bestText, bestStartX, 267);
    if (hasBest) {
      const iconX = bestStartX + bestTextW + bestGap + 5;
      const iconY = 266;
      ctx.save();
      ctx.strokeStyle = '#C4B5FD';
      ctx.lineWidth = 1.8;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(iconX - 3.5, iconY + 3.5);
      ctx.lineTo(iconX + 3.5, iconY - 3.5);
      ctx.moveTo(iconX - 1.5, iconY - 3.5);
      ctx.lineTo(iconX + 3.5, iconY - 3.5);
      ctx.lineTo(iconX + 3.5, iconY + 1.5);
      ctx.stroke();
      ctx.restore();
      // 整组「成绩 + ↗」都可点，视觉上仍是一行普通文字，不放大按钮。
      this.ui.registerButton({
        id: 'title_share_best',
        rect: { x: bestStartX - 4, y: 254, w: bestTextW + bestGap + bestIconW + 8, h: 26 },
        label: '',
        bgTop: '',
        bgBottom: '',
        lipColor: '',
        onClick: shareBest,
      });
    }

    // 选关卡片：借鉴参考图的“一体化浅色卡片 + 轻箭头”，颜色适配深色酒馆。
    const selX = 64;
    const selY = 486;
    const selW = w - 128;
    const selH = 48;
    roundRectPath(ctx, selX, selY, selW, selH, 17);
    ctx.fillStyle = '#FFF9E8';
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = 'rgba(217, 119, 6, 0.9)';
    ctx.stroke();

    // 中间卡片点击打开关卡地图
    this.ui.registerButton({
      id: 'title_stage_card',
      rect: { x: selX + 42, y: selY, w: selW - 84, h: selH },
      label: '',
      bgTop: '',
      bgBottom: '',
      lipColor: '',
      onClick: () => {
        this.platform.playSound('click');
        this.core.openStageSelect();
      },
    });

    const cardTitle = allCleared
      ? '全部主厨订单已通关'
      : `第 ${stage.id} 关 · ${stage.name}`;
    const cardGoal = allCleared
      ? `★ ${totalStars}/${CAMPAIGN_STAGES.length * 3} · 点击选关`
      : `通关条件：叠满 ${stage.targetHeight} 层`;
    drawFittedText(
      ctx,
      cardTitle,
      cx,
      selY + 18,
      selW - 92,
      '900 13px system-ui, "PingFang SC", sans-serif',
      '#4A2508',
      'center',
    );
    drawFittedText(
      ctx,
      cardGoal,
      cx,
      selY + 37,
      selW - 92,
      '700 9.5px system-ui, "PingFang SC", sans-serif',
      '#B45309',
      'center',
    );

    // 卡片底部小三角，形成指向主 CTA 的连接感
    ctx.beginPath();
    ctx.moveTo(cx - 7, selY + selH);
    ctx.lineTo(cx, selY + selH + 7);
    ctx.lineTo(cx + 7, selY + selH);
    ctx.closePath();
    ctx.fillStyle = '#FFF9E8';
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = 'rgba(217, 119, 6, 0.9)';
    ctx.stroke();

    // 轻箭头：视觉只是符号，点击区独立且足够大
    this.ui.registerButton({
      id: 'title_stage_prev',
      rect: { x: selX, y: selY + 5, w: 42, h: 38 },
      label: '',
      bgTop: '',
      bgBottom: '',
      lipColor: '',
      onClick: () => {
        this.platform.playSound('click');
        if (this.core.moveTitlePreview(-1) === 'map') this.core.openStageSelect();
      },
    });
    this.ui.registerButton({
      id: 'title_stage_next',
      rect: { x: selX + selW - 42, y: selY + 5, w: 42, h: 38 },
      label: '',
      bgTop: '',
      bgBottom: '',
      lipColor: '',
      onClick: () => {
        this.platform.playSound('click');
        if (this.core.moveTitlePreview(1) === 'map') this.core.openStageSelect();
      },
    });
    ctx.font = '900 24px system-ui, "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#92400E';
    ctx.fillText('‹', selX + 21, selY + 24);
    ctx.fillText('›', selX + selW - 21, selY + 24);

    // 主焦点 CTA：开始/继续/再玩当前卡片上的关卡。
    const stageStars = this.core.stageProgress[stage.id]?.stars ?? 0;
    const titleCtaLabel = allCleared
      ? '全部通关 · 选关'
      : clearedStages === 0
        ? `开始第 ${stage.id} 关`
        : stageStars > 0
          ? `再玩第 ${stage.id} 关`
          : `继续第 ${stage.id} 关`;
    this.ui.drawButton(ctx, {
      id: 'title_play',
      rect: { x: 64, y: 544, w: w - 128, h: 52 },
      label: titleCtaLabel,
      prefixIcon: 'play',
      bgTop: '#FB923C',
      bgBottom: '#EA580C',
      lipColor: '#9A3412',
      outlineColor: '#FEF3C7',
      fontSize: 17,
      radius: 26,
      glossy: true,
      onClick: () => {
        this.platform.playSound('click');
        if (allCleared) {
          this.core.openStageSelect();
        } else {
          this.core.startStage(stage);
        }
      },
    });

    // 底部次级功能坞（单排 4 键：无尽冲分、工坊、图鉴、风云榜单）
    const dockW = 78;
    const dockGap = 8;
    const dockStartX = (w - (dockW * 4 + dockGap * 3)) / 2;
    const dockItems = [
      { id: 'dock_endless', label: '无尽冲分', fn: () => this.core.startClassicGame() },
      { id: 'dock_lab', label: '趣味工坊', fn: () => this.core.openLab() },
      { id: 'dock_cat', label: '风味图鉴', fn: () => this.core.openCatalog() },
      { id: 'dock_rank', label: '风云榜单', fn: () => this.core.openLeaderboard() },
    ];
    dockItems.forEach((d, idx) => {
      this.ui.drawButton(ctx, {
        id: d.id,
        rect: { x: dockStartX + idx * (dockW + dockGap), y: 616, w: dockW, h: 44 },
        label: d.label,
        bgTop: 'rgba(69, 26, 3, 0.88)',
        bgBottom: 'rgba(36, 14, 5, 0.92)',
        lipColor: '#1A0A03',
        outlineColor: 'rgba(245, 158, 11, 0.6)',
        textColor: '#FDE68A',
        fontSize: 12,
        radius: 12,
        onClick: () => {
          this.platform.playSound('click');
          d.fn();
        },
      });
    });

    this.ui.registerButton({
      id: 'dock_daily',
      rect: { x: 0, y: 0, w: 0, h: 0 },
      label: '',
      bgTop: '',
      bgBottom: '',
      lipColor: '',
      onClick: () => this.core.openEvents(),
    });
  }

  /**
   * 今日活动中心：把每日订单、今日怪物理、本周主题、签到合并成一页卡列表，
   * 作为回访钩子；卡片采用参考图的奶油底 + 彩色胶囊 + 整宽 CTA。
   */
  /**
   * 今日活动中心：把每日订单、今日怪物理、本周主题、签到合并成一页卡列表。
   * 布局参考卡片式入口，视觉沿用游戏统一的深木/暖金玻璃风：
   * 深色玻璃卡片 + 彩色胶囊 + 金色描边 + 3D 按钮。
   */
  private drawEventsScreen(ctx: CanvasRenderingContext2D): void {
    const w = LOGICAL_WIDTH;
    const cx = w / 2;

    ctx.save();
    this.fillViewport(ctx, '#1B0D05');

    // 顶部暖光晕，延续餐厅烛光氛围
    const glow = ctx.createRadialGradient(cx, 54, 12, cx, 54, 340);
    glow.addColorStop(0, 'rgba(245, 158, 11, 0.18)');
    glow.addColorStop(1, 'rgba(245, 158, 11, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, 300);

    this.ui.drawButton(ctx, {
      id: 'ev_back',
      rect: { x: 14, y: 24, w: 66, h: 44 },
      label: '返回',
      bgTop: '#94A3B8',
      bgBottom: '#475569',
      lipColor: '#1E293B',
      outlineColor: '#E2E8F0',
      textColor: '#FFFFFF',
      fontSize: 14,
      radius: 12,
      onClick: () => {
        this.platform.playSound('click');
        this.core.closeEvents();
      },
    });

    drawOutlinedText(
      ctx,
      '今日活动',
      cx,
      44,
      '900 21px system-ui, "PingFang SC", sans-serif',
      '#FDE047',
      '#3B1A08',
      4,
    );
    drawFittedText(
      ctx,
      '每天 0 点刷新 · 签到/订单/怪物理/周赛',
      cx,
      63,
      w - 80,
      '700 9.5px system-ui, "PingFang SC", sans-serif',
      '#FDBA74',
      'center',
    );

    ctx.strokeStyle = 'rgba(253, 224, 71, 0.24)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(20, 72);
    ctx.lineTo(w - 20, 72);
    ctx.stroke();

    const cardW = w - 32;
    const cardH = 136;
    const cardX = 16;
    const startY = 80;
    const gap = 10;

    const drawCardBase = (
      y: number,
      pill: string,
      pillColor: string,
      title: string,
      desc: string,
      meta: string,
      metaColor: string,
    ) => {
      roundRectPath(ctx, cardX, y + 3, cardW, cardH, 16);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
      ctx.fill();

      roundRectPath(ctx, cardX, y, cardW, cardH, 16);
      const cardGrad = ctx.createLinearGradient(cardX, y, cardX, y + cardH);
      cardGrad.addColorStop(0, '#3B1A08');
      cardGrad.addColorStop(1, '#241006');
      ctx.fillStyle = cardGrad;
      ctx.fill();
      ctx.save();
      ctx.globalAlpha = 0.78;
      ctx.lineWidth = 2;
      ctx.strokeStyle = pillColor;
      ctx.stroke();
      ctx.restore();

      // 顶部内高光，和主标题牌/工坊卡片保持同一质感
      roundRectPath(ctx, cardX + 4, y + 4, cardW - 8, cardH - 8, 13);
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(255, 251, 235, 0.07)';
      ctx.stroke();

      ctx.font = '900 10px system-ui, "PingFang SC", sans-serif';
      const pillW = Math.min(96, 18 + pill.length * 10);
      roundRectPath(ctx, cardX + 10, y + 9, pillW, 18, 9);
      ctx.fillStyle = pillColor;
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(pill, cardX + 10 + pillW / 2, y + 18);

      drawFittedText(
        ctx,
        title,
        cardX + 10,
        y + 43,
        cardW - 20,
        '900 15px system-ui, "PingFang SC", sans-serif',
        '#FFFBEB',
        'left',
      );
      drawFittedText(
        ctx,
        desc,
        cardX + 10,
        y + 64,
        cardW - 20,
        '600 10.5px system-ui, "PingFang SC", sans-serif',
        '#FDBA74',
        'left',
      );
      drawFittedText(
        ctx,
        meta,
        cardX + 10,
        y + 82,
        cardW - 20,
        '700 9.5px system-ui, "PingFang SC", sans-serif',
        metaColor,
        'left',
      );
    };

    const drawCardCta = (
      id: string,
      y: number,
      label: string,
      colorTop: string,
      colorBottom: string,
      lipColor: string,
      onClick: () => void,
      disabled = false,
    ) => {
      this.ui.drawButton(ctx, {
        id,
        rect: { x: cardX + 10, y: y + 96, w: cardW - 20, h: 34 },
        label,
        bgTop: disabled ? '#64748B' : colorTop,
        bgBottom: disabled ? '#334155' : colorBottom,
        lipColor: disabled ? '#1E293B' : lipColor,
        outlineColor: disabled ? 'rgba(203, 213, 225, 0.5)' : '#FFFBEB',
        textColor: disabled ? '#CBD5E1' : '#FFFFFF',
        fontSize: 12.5,
        radius: 16,
        glossy: !disabled,
        disabled,
        onClick,
      });
    };

    // 1) 每日签到（打开 7 天签到面板）
    const signinClaimed = this.core.signinState.claimedToday;
    const signinStreak = this.core.signinState.streakDays;
    const signinTitle = this.core.getActiveTitle();
    const signinMakeupDay = this.core.getSigninMakeupDay();
    drawCardBase(
      startY,
      '每日签到',
      '#34D399',
      signinClaimed ? '今日已签到' : '每日披萨签到',
      `当前称号：${signinTitle.name} · 连续签到 ${signinStreak} 天`,
      signinMakeupDay !== null
        ? `第 ${signinMakeupDay} 天漏签可补签 · 签到解锁外观/称号`
        : signinClaimed
          ? '明天继续 · 签到解锁外观/称号'
          : '今日奖励待领取 · 签到解锁外观/称号',
      '#6EE7B7',
    );
    drawCardCta(
      'ev_signin',
      startY,
      signinClaimed ? '查看签到奖励' : '立即签到',
      '#34D399',
      '#059669',
      '#064E3B',
      () => {
        this.platform.playSound('click');
        this.core.trackEvent('events_card_click', { card: 'signin' });
        this.core.openSigninModal();
      },
    );

    // 2) 每日订单：小任务 + 道具奖励，不进榜
    const orderInfo = this.core.getTodayChallengeInfo();
    const orderClaimed = this.core.dailyState.claimed;
    drawCardBase(
      startY + (cardH + gap),
      '每日订单',
      '#8B5CF6',
      orderInfo.title,
      orderInfo.tag,
      orderClaimed
        ? `连续完成 ${this.core.dailyState.streakDays} 天 · 今日已领`
        : this.core.isFirstOrderPending()
          ? `目标 ${orderInfo.targetHeight} 层 · 首单送护盾 ×2`
          : `目标 ${orderInfo.targetHeight} 层 · 首通随机道具 ×1`,
      '#C4B5FD',
    );
    drawCardCta(
      'ev_daily_order',
      startY + (cardH + gap),
      orderClaimed ? '今日已完成' : '查看今日订单',
      '#A78BFA',
      '#7C3AED',
      '#4C1D95',
      () => {
        this.platform.playSound('click');
        this.core.trackEvent('events_card_click', { card: 'order' });
        this.core.openDailyChallenge();
      },
    );

    // 3) 今日怪物理：全服同参数 + 今日榜
    const todayLab = this.core.getTodayLabRecipe();
    const labPlays = this.core.labDaily.plays;
    const labRank = this.core.dailyLabRank;
    drawCardBase(
      startY + 2 * (cardH + gap),
      '今日怪物理',
      '#F59E0B',
      todayLab.recipe.name,
      todayLab.recipe.desc,
      labRank !== null
        ? `今日名次 #${labRank} · 已玩 ${labPlays} 次 · 计入今日榜`
        : '每日同参数 · 全服今日榜',
      '#FDE68A',
    );
    drawCardCta(
      'ev_today_lab',
      startY + 2 * (cardH + gap),
      '开始今日怪物理',
      '#FB923C',
      '#EA580C',
      '#9A3412',
      () => {
        this.platform.playSound('click');
        this.core.trackEvent('events_card_click', { card: 'lab' });
        this.core.startTodayLabRecipe();
      },
    );

    // 4) 本周主题挑战
    const weekly = this.core.getWeeklyChallengeInfo();
    const weeklyPlays = this.core.weeklyState.plays;
    const weeklyBest = this.core.weeklyState.bestScore;
    drawCardBase(
      startY + 3 * (cardH + gap),
      '本周主题',
      '#38BDF8',
      weekly.themeName,
      weekly.tag,
      `${weekly.weekKey} · 已玩 ${weeklyPlays} 次 · 最佳 ${weeklyBest} 分`,
      '#7DD3FC',
    );
    drawCardCta(
      'ev_week',
      startY + 3 * (cardH + gap),
      '开始本周挑战',
      '#38BDF8',
      '#0284C7',
      '#075985',
      () => {
        this.platform.playSound('click');
        this.core.trackEvent('events_card_click', { card: 'week' });
        this.core.startWeeklyChallenge();
      },
    );

    ctx.restore();
  }

  private drawStageSelectScreen(ctx: CanvasRenderingContext2D): void {
    const w = LOGICAL_WIDTH;
    const h = LOGICAL_HEIGHT;
    const cx = w / 2;

    const totalPages = Math.ceil(CAMPAIGN_STAGES.length / 4);
    this.core.stageSelectPage = Math.max(0, Math.min(totalPages - 1, this.core.stageSelectPage));

    ctx.save();
    this.fillViewport(ctx, 'rgba(18, 9, 4, 0.92)');

    this.ui.drawButton(ctx, {
      id: 'stage_back',
      rect: { x: 14, y: 20, w: 64, h: 40 },
      label: '返回',
      bgTop: '#94A3B8',
      bgBottom: '#475569',
      lipColor: '#1E293B',
      fontSize: 13,
      radius: 11,
      onClick: () => {
        this.platform.playSound('click');
        this.core.returnToTitle();
      },
    });

    drawOutlinedText(
      ctx,
      '主厨闯关 (60关)',
      166,
      40,
      '900 17px system-ui, "PingFang SC", sans-serif',
      '#FDE047',
      '#3B1A08',
      4,
    );

    drawOutlinedText(
      ctx,
      `★ ${this.core.getTotalStars()}/${CAMPAIGN_STAGES.length * 3}`,
      w - 66,
      40,
      '900 12px system-ui, sans-serif',
      '#FEF08A',
      '#3B1A08',
      3,
      'right',
    );

    this.ui.drawButton(ctx, {
      id: 'stage_story_list',
      rect: { x: w - 58, y: 24, w: 44, h: 32 },
      label: '手记',
      bgTop: '#F59E0B',
      bgBottom: '#B45309',
      lipColor: '#78350F',
      outlineColor: '#FEF3C7',
      fontSize: 12,
      radius: 10,
      onClick: () => {
        this.platform.playSound('click');
        this.core.openStoryList();
      },
    });

    // 6 大篇章快速跳转胶囊
    const firstStageOnPage = this.core.stageSelectPage * 4 + 1;
    const activeChapterIdx = Math.min(STAGE_CHAPTERS.length - 1, Math.floor((firstStageOnPage - 1) / 10));
    const chBtnW = 54;
    const chGap = 4;
    const chStartX = (w - (chBtnW * 6 + chGap * 5)) / 2;
    STAGE_CHAPTERS.forEach((ch, idx) => {
      const active = idx === activeChapterIdx;
      this.ui.drawButton(ctx, {
        id: `stage_ch_${idx}`,
        rect: { x: chStartX + idx * (chBtnW + chGap), y: 70, w: chBtnW, h: 30 },
        label: ch.rangeLabel,
        bgTop: active ? '#FB923C' : '#451A03',
        bgBottom: active ? '#EA580C' : '#261308',
        lipColor: '#1A0A03',
        textColor: active ? '#FFFFFF' : '#FDBA74',
        fontSize: 11,
        radius: 9,
        onClick: () => {
          this.platform.playSound('click');
          this.core.stageSelectPage = Math.floor((ch.startStageId - 1) / 4);
        },
      });
    });

    const activeCh = STAGE_CHAPTERS[activeChapterIdx];
    drawFittedText(
      ctx,
      `第 ${activeChapterIdx + 1} 篇章 · ${activeCh.title}`,
      cx,
      114,
      w - 36,
      '800 12px system-ui, "PingFang SC", sans-serif',
      '#FDE68A',
      'center',
    );

    const startIdx = this.core.stageSelectPage * 4;
    const pageStages = CAMPAIGN_STAGES.slice(startIdx, startIdx + 4);

    pageStages.forEach((stage, i) => {
      const cardX = 18;
      const cardY = 128 + i * 108;
      const cardW = w - 36;
      const cardH = 98;
      const prog = this.core.stageProgress[stage.id];
      const unlocked = prog?.unlocked ?? false;
      const stars = prog?.stars ?? 0;

      this.ui.registerButton({
        id: `stage_card_${stage.id}`,
        rect: { x: cardX, y: cardY, w: cardW, h: cardH },
        label: '',
        bgTop: '',
        bgBottom: '',
        lipColor: '',
        disabled: !unlocked,
        onClick: () => {
          this.platform.playSound('click');
          this.core.startStage(stage);
        },
      });

      const pressed = unlocked && this.ui.isPressed(`stage_card_${stage.id}`);
      const py = cardY + (pressed ? 3 : 0);

      ctx.save();
      if (!unlocked) ctx.globalAlpha = 0.62;

      if (!pressed) {
        roundRectPath(ctx, cardX, cardY + 4, cardW, cardH, 16);
        ctx.fillStyle = '#1E0B03';
        ctx.fill();
      }

      roundRectPath(ctx, cardX, py, cardW, cardH, 16);
      ctx.fillStyle = unlocked ? '#3B1A08' : '#261812';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = stars > 0 ? '#34D399' : unlocked ? '#F59E0B' : '#57534E';
      ctx.stroke();

      roundRectPath(ctx, cardX + 12, py + 14, 52, 52, 12);
      ctx.fillStyle = unlocked ? '#EA580C' : '#44403C';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#1C0B03';
      ctx.stroke();

      drawOutlinedText(
        ctx,
        unlocked ? String(stage.id).padStart(2, '0') : '锁',
        cardX + 38,
        py + 40,
        '900 20px system-ui, sans-serif',
        '#FFFFFF',
        '#1C0B03',
        3,
      );

      const maxStageTextW = cardW - 88;
      drawFittedText(
        ctx,
        stage.name,
        cardX + 76,
        py + 23,
        cardW - 148,
        '900 15px system-ui, "PingFang SC", sans-serif',
        '#FFFBEB',
        'left',
      );

      drawFittedText(
        ctx,
        stage.subtitle,
        cardX + 76,
        py + 44,
        maxStageTextW,
        '600 11px system-ui, "PingFang SC", sans-serif',
        '#FDBA74',
        'left',
      );

      const mods: string[] = [`目标 ${stage.targetHeight}层`];
      if (stage.windMax > 0) mods.push(`阵风 ${stage.windMax}`);
      if (stage.platterMoveAmp > 0) mods.push('移动餐盘');
      if (stage.config.friction < 0.8) mods.push('低摩擦');

      drawFittedText(
        ctx,
        mods.join(' · '),
        cardX + 76,
        py + 65,
        maxStageTextW,
        '700 11px system-ui, "PingFang SC", sans-serif',
        '#6EE7B7',
        'left',
      );

      if (prog && prog.bestScore > 0) {
        drawFittedText(
          ctx,
          `最佳 ${prog.bestScore} 分`,
          cardX + 76,
          py + 84,
          maxStageTextW,
          '700 11px system-ui, sans-serif',
          '#CBD5E1',
          'left',
        );
      }

      for (let sIdx = 0; sIdx < 3; sIdx++) {
        drawStarIcon(ctx, cardX + cardW - 56 + sIdx * 18, py + 23, 7.2, sIdx < stars);
      }

      ctx.restore();
    });

    this.ui.drawButton(ctx, {
      id: 'stage_prev_page',
      rect: { x: 18, y: 572, w: 104, h: 46 },
      label: '上一页',
      bgTop: '#FB923C',
      bgBottom: '#EA580C',
      lipColor: '#9A3412',
      fontSize: 14,
      radius: 13,
      disabled: this.core.stageSelectPage === 0,
      onClick: () => {
        this.platform.playSound('click');
        this.core.stageSelectPage = Math.max(0, this.core.stageSelectPage - 1);
      },
    });

    drawOutlinedText(
      ctx,
      `第 ${this.core.stageSelectPage + 1} / ${totalPages} 页`,
      cx,
      595,
      '900 14px system-ui, "PingFang SC", sans-serif',
      '#FDE047',
      '#3B1A08',
      3,
    );

    this.ui.drawButton(ctx, {
      id: 'stage_next_page',
      rect: { x: w - 122, y: 572, w: 104, h: 46 },
      label: '下一页',
      bgTop: '#FB923C',
      bgBottom: '#EA580C',
      lipColor: '#9A3412',
      fontSize: 14,
      radius: 13,
      disabled: this.core.stageSelectPage >= totalPages - 1,
      onClick: () => {
        this.platform.playSound('click');
        this.core.stageSelectPage = Math.min(totalPages - 1, this.core.stageSelectPage + 1);
      },
    });

    ctx.restore();
  }

  private drawCatalogScreen(ctx: CanvasRenderingContext2D): void {
    const w = LOGICAL_WIDTH;
    const h = LOGICAL_HEIGHT;
    const cx = w / 2;
    const isSkins = this.core.catalogTab === 'SKINS';

    ctx.save();
    this.fillViewport(ctx, 'rgba(18, 9, 4, 0.92)');

    this.ui.drawButton(ctx, {
      id: 'cat_back',
      rect: { x: 14, y: 24, w: 66, h: 44 },
      label: '返回',
      bgTop: '#94A3B8',
      bgBottom: '#475569',
      lipColor: '#1E293B',
      fontSize: 14,
      radius: 12,
      onClick: () => {
        this.platform.playSound('click');
        this.core.returnToTitle();
      },
    });

    drawOutlinedText(
      ctx,
      isSkins ? '披萨外观' : '披萨风味图鉴',
      cx + 8,
      46,
      '900 19px system-ui, "PingFang SC", sans-serif',
      '#FDE047',
      '#3B1A08',
      4,
    );

    const unlockedCount = this.core.unlockedFlavors.filter(Boolean).length;
    const unlockedSkinCount = PIZZA_SKINS.filter((s) => this.core.unlockedPizzaSkins[s.id]).length;
    drawOutlinedText(
      ctx,
      isSkins ? `${unlockedSkinCount}/${PIZZA_SKINS.length}` : `${unlockedCount}/${PIZZA_FLAVORS.length}`,
      w - 16,
      46,
      '900 14px system-ui, sans-serif',
      '#6EE7B7',
      '#3B1A08',
      3,
      'right',
    );

    // 风味 / 外观切换
    const tabW = 88;
    const tabH = 30;
    const tabY = 66;
    this.ui.drawButton(ctx, {
      id: 'cat_tab_flavors',
      rect: { x: cx - tabW - 4, y: tabY, w: tabW, h: tabH },
      label: '风味',
      bgTop: isSkins ? '#451A03' : '#FB923C',
      bgBottom: isSkins ? '#2A1409' : '#EA580C',
      lipColor: '#1A0A03',
      textColor: isSkins ? '#FDE68A' : '#FFFFFF',
      fontSize: 13,
      radius: 10,
      onClick: () => {
        this.platform.playSound('click');
        this.core.setCatalogTab('FLAVORS');
      },
    });
    this.ui.drawButton(ctx, {
      id: 'cat_tab_skins',
      rect: { x: cx + 4, y: tabY, w: tabW, h: tabH },
      label: '外观',
      bgTop: isSkins ? '#FB923C' : '#451A03',
      bgBottom: isSkins ? '#EA580C' : '#2A1409',
      lipColor: '#1A0A03',
      textColor: isSkins ? '#FFFFFF' : '#FDE68A',
      fontSize: 13,
      radius: 10,
      onClick: () => {
        this.platform.playSound('click');
        this.core.setCatalogTab('SKINS');
      },
    });

    if (isSkins) {
      this.drawCatalogSkins(ctx, w, cx);
      ctx.restore();
      return;
    }

    const orderedFlavors = PIZZA_FLAVORS.map((flavor, idx) => ({ flavor, idx })).sort(
      (a, b) => a.flavor.unlockStage - b.flavor.unlockStage || a.idx - b.idx,
    );
    const startIdx = this.core.catalogPage * 3;
    const pageFlavors = orderedFlavors.slice(startIdx, startIdx + 3);

    pageFlavors.forEach(({ flavor, idx: globalIdx }, i) => {
      const unlocked = this.core.unlockedFlavors[globalIdx];
      const cardX = 18;
      const cardY = 108 + i * 144;
      const cardW = w - 36;
      const cardH = 132;

      roundRectPath(ctx, cardX, cardY, cardW, cardH, 16);
      ctx.fillStyle = unlocked ? '#2A1409' : '#1B110C';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = flavor.specialEffect !== 'none' ? '#F59E0B' : '#78350F';
      ctx.stroke();

      const sprite = this.resources.getPizzaSprite(globalIdx);
      ctx.save();
      if (!unlocked) ctx.globalAlpha = 0.25;
      ctx.drawImage(sprite.canvas, cardX + 10, cardY + 42, 110, 48);
      ctx.restore();

      const maxTextW = cardW - 144;
      drawFittedText(
        ctx,
        flavor.name,
        cardX + 130,
        cardY + 26,
        maxTextW,
        '900 15.5px system-ui, "PingFang SC", sans-serif',
        unlocked ? '#FFFBEB' : '#9CA3AF',
        'left',
      );

      drawFittedText(
        ctx,
        flavor.badgeLabel ? `特性 · ${flavor.badgeLabel}` : '经典常规款',
        cardX + 130,
        cardY + 49,
        maxTextW,
        flavor.badgeLabel
          ? '800 11px system-ui, "PingFang SC", sans-serif'
          : '700 11px system-ui, "PingFang SC", sans-serif',
        flavor.badgeLabel ? '#FDE047' : '#FDBA74',
        'left',
      );

      drawWrappedText(
        ctx,
        flavor.tagline,
        cardX + 130,
        cardY + 74,
        maxTextW,
        16,
        '600 11.5px system-ui, "PingFang SC", sans-serif',
        '#E7E5E4',
        'left',
        2,
      );

      drawFittedText(
        ctx,
        `重量 ${flavor.mass.toFixed(2)} · 倍率 ${flavor.scoreMult.toFixed(1)}倍`,
        cardX + 130,
        cardY + 118,
        maxTextW,
        '700 11px system-ui, "PingFang SC", sans-serif',
        '#93C5FD',
        'left',
      );
    });

    const totalPages = Math.ceil(PIZZA_FLAVORS.length / 3);
    this.ui.drawButton(ctx, {
      id: 'cat_prev',
      rect: { x: 18, y: 568, w: 108, h: 48 },
      label: '上一页',
      bgTop: '#FB923C',
      bgBottom: '#EA580C',
      lipColor: '#9A3412',
      fontSize: 14,
      disabled: this.core.catalogPage === 0,
      onClick: () => {
        this.platform.playSound('click');
        this.core.catalogPage = Math.max(0, this.core.catalogPage - 1);
      },
    });

    drawOutlinedText(
      ctx,
      `${this.core.catalogPage + 1} / ${totalPages}`,
      cx,
      592,
      '900 15px system-ui, sans-serif',
      '#FDE047',
      '#3B1A08',
      3,
    );

    this.ui.drawButton(ctx, {
      id: 'cat_next',
      rect: { x: w - 126, y: 568, w: 108, h: 48 },
      label: '下一页',
      bgTop: '#FB923C',
      bgBottom: '#EA580C',
      lipColor: '#9A3412',
      fontSize: 14,
      disabled: this.core.catalogPage >= totalPages - 1,
      onClick: () => {
        this.platform.playSound('click');
        this.core.catalogPage = Math.min(totalPages - 1, this.core.catalogPage + 1);
      },
    });

    ctx.restore();
  }

  /** 图鉴的「外观」分页：累计签到解锁 + 装备披萨外观。 */
  private drawCatalogSkins(ctx: CanvasRenderingContext2D, w: number, cx: number): void {
    const totalSignins = this.core.signinState.totalSignins;
    const rowH = 94;
    const rowX = 18;
    const rowW = w - 36;

    PIZZA_SKINS.forEach((skin, idx) => {
      const rowY = 108 + idx * 102;
      const unlocked = Boolean(this.core.unlockedPizzaSkins[skin.id]);
      const selected = this.core.selectedPizzaSkin === skin.id;
      const eligible = totalSignins >= skin.priceDays;
      const remaining = Math.max(0, skin.priceDays - totalSignins);

      roundRectPath(ctx, rowX, rowY, rowW, rowH, 14);
      ctx.fillStyle = selected ? 'rgba(6, 78, 59, 0.55)' : unlocked ? '#2A1409' : '#1B110C';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = selected ? '#34D399' : unlocked ? '#F59E0B' : '#57534E';
      ctx.stroke();

      // 披萨预览（锁定时降低透明度，但仍可看到外观配色）
      const sprite = this.resources.getPizzaSprite(0, skin);
      ctx.save();
      if (!unlocked) ctx.globalAlpha = 0.35;
      ctx.drawImage(sprite.canvas, rowX + 10, rowY + 21, 104, 50);
      ctx.restore();
      if (!unlocked) {
        drawOutlinedText(
          ctx,
          eligible ? '可解锁' : '待解锁',
          rowX + 62,
          rowY + 47,
          '800 10px system-ui, "PingFang SC", sans-serif',
          eligible ? '#6EE7B7' : '#E5E7EB',
          '#1A0A03',
          2,
        );
      }

      const infoX = rowX + 126;
      const infoW = rowW - 126 - 94;
      drawFittedText(
        ctx,
        skin.name,
        infoX,
        rowY + 25,
        infoW,
        '900 14px system-ui, "PingFang SC", sans-serif',
        unlocked ? '#FFFBEB' : '#9CA3AF',
        'left',
      );
      drawFittedText(
        ctx,
        skin.tagline,
        infoX,
        rowY + 46,
        infoW,
        '600 10px system-ui, "PingFang SC", sans-serif',
        unlocked ? '#FDBA74' : '#78716C',
        'left',
      );

      let statusText: string;
      let statusColor: string;
      if (selected) {
        statusText = '已解锁';
        statusColor = '#6EE7B7';
      } else if (unlocked) {
        statusText = '已解锁';
        statusColor = '#FDE68A';
      } else if (eligible) {
        statusText = `签到 ${skin.priceDays} 天解锁`;
        statusColor = '#6EE7B7';
      } else {
        statusText = `累计签到 ${skin.priceDays} 天`;
        statusColor = '#94A3B8';
      }
      drawFittedText(
        ctx,
        statusText,
        infoX,
        rowY + 70,
        infoW,
        '700 9.5px system-ui, "PingFang SC", sans-serif',
        statusColor,
        'left',
      );

      let label = '';
      let bgTop = '#78350F';
      let bgBottom = '#451A03';
      let disabled = false;
      let onClick = () => {};
      if (selected) {
        label = '使用中';
        bgTop = '#059669';
        bgBottom = '#047857';
        disabled = true;
      } else if (unlocked) {
        label = '装备';
        bgTop = '#FB923C';
        bgBottom = '#EA580C';
        onClick = () => {
          this.platform.playSound('click');
          this.core.selectPizzaSkin(skin.id);
        };
      } else if (eligible) {
        label = '解锁';
        bgTop = '#34D399';
        bgBottom = '#059669';
        onClick = () => {
          this.platform.playSound('click');
          this.core.unlockPizzaSkin(skin.id);
        };
      } else {
        label = `还差${remaining}天`;
        disabled = true;
      }

      this.ui.drawButton(ctx, {
        id: `cat_skin_${skin.id}`,
        rect: { x: rowX + rowW - 94, y: rowY + 26, w: 80, h: 40 },
        label,
        bgTop,
        bgBottom,
        lipColor: '#1A0A03',
        outlineColor: selected ? '#A7F3D0' : 'rgba(253, 224, 71, 0.5)',
        textColor: disabled && !selected ? '#CBD5E1' : '#FFFFFF',
        fontSize: 12,
        radius: 11,
        disabled,
        onClick,
      });
    });

    const unlockedSkinCount = PIZZA_SKINS.filter((s) => this.core.unlockedPizzaSkins[s.id]).length;
    const anyLocked = unlockedSkinCount < PIZZA_SKINS.length;
    drawFittedText(
      ctx,
      `累计签到 ${totalSignins} 天 · 已解锁 ${unlockedSkinCount}/${PIZZA_SKINS.length} 款外观`,
      cx,
      546,
      w - 40,
      '700 10.5px system-ui, "PingFang SC", sans-serif',
      '#FDE68A',
      'center',
    );

    this.ui.drawButton(ctx, {
      id: 'cat_skin_signin',
      rect: { x: cx - 86, y: 568, w: 172, h: 48 },
      label: anyLocked ? '去签到解锁外观' : '全部外观已解锁',
      bgTop: anyLocked ? '#F59E0B' : '#64748B',
      bgBottom: anyLocked ? '#D97706' : '#334155',
      lipColor: anyLocked ? '#78350F' : '#1E293B',
      outlineColor: '#FEF3C7',
      textColor: '#FFFFFF',
      fontSize: 14,
      radius: 14,
      disabled: !anyLocked,
      onClick: () => {
        this.platform.playSound('click');
        this.core.openSigninModal();
      },
    });
  }

  private drawPlayingHUD(ctx: CanvasRenderingContext2D): void {
    const w = LOGICAL_WIDTH;
    const h = LOGICAL_HEIGHT;
    const cx = w / 2;

    if (this.core.wobbleDanger > 0.72 && !this.core.isCollapsing) {
      const pulse = 0.16 + 0.14 * Math.sin(this.core.elapsedTime * 12);
      ctx.save();
      ctx.strokeStyle = `rgba(239, 68, 68, ${pulse * 2.2})`;
      ctx.lineWidth = 10;
      ctx.strokeRect(0, 0, w, h);
      ctx.restore();
    } else if (this.core.combo >= 3) {
      ctx.save();
      ctx.strokeStyle = 'rgba(253, 224, 71, 0.28)';
      ctx.lineWidth = 6;
      ctx.strokeRect(0, 0, w, h);
      ctx.restore();
    }

    // 左上角暂停键
    this.ui.drawButton(ctx, {
      id: 'hud_pause',
      rect: { x: 14, y: 40, w: 44, h: 44 },
      label: 'II',
      icon: 'pause',
      bgTop: '#FBBF24',
      bgBottom: '#D97706',
      lipColor: '#78350F',
      outlineColor: '#FFFBEB',
      radius: 12,
      onClick: () => this.core.togglePause(),
    });

    // 右上角静音按钮
    this.drawMuteButton(ctx, w - 58, 40);

    // 顶部中央主计分牌（暖白质感圆角牌 + 右缘圆形层数牌，还原视频 00:01）
    const boardW = 136;
    const boardH = 66;
    const boardX = cx - boardW / 2;
    const boardY = 30;

    ctx.save();
    roundRectPath(ctx, boardX, boardY + 4, boardW, boardH, 16);
    ctx.fillStyle = 'rgba(24, 10, 4, 0.45)';
    ctx.fill();

    roundRectPath(ctx, boardX, boardY, boardW, boardH, 16);
    const sbGrad = ctx.createLinearGradient(boardX, boardY, boardX, boardY + boardH);
    sbGrad.addColorStop(0, '#FFFFFF');
    sbGrad.addColorStop(1, '#FDE68A');
    ctx.fillStyle = sbGrad;
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = '#D97706';
    ctx.stroke();

    ctx.font = '800 10px system-ui, "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#92400E';
    ctx.fillText('得分', cx, boardY + 13);

    ctx.font = '900 28px system-ui, sans-serif';
    ctx.fillStyle = '#3B1A08';
    ctx.fillText(String(this.core.score), cx, boardY + 36);

    ctx.font = '700 9.5px system-ui, "PingFang SC", sans-serif';
    ctx.fillStyle = '#78350F';
    ctx.fillText(
      this.core.activeStage
        ? `目标 ${this.core.stack.length}/${this.core.activeStage.targetHeight} 层`
        : `最高 ${this.core.bestScore}`,
      cx,
      boardY + 56,
    );

    // 右下角层数圆形徽章
    const badgeX = boardX + boardW + 6;
    const badgeY = boardY + boardH - 14;
    ctx.beginPath();
    ctx.arc(badgeX, badgeY, 20, 0, Math.PI * 2);
    ctx.fillStyle = '#EA580C';
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = '#FFFBEB';
    ctx.stroke();

    ctx.font = '900 13px system-ui, sans-serif';
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(`${this.core.stack.length}`, badgeX, badgeY - 4);
    ctx.font = '700 9px system-ui, "PingFang SC", sans-serif';
    ctx.fillStyle = '#FEF3C7';
    ctx.fillText('层', badgeX, badgeY + 8);
    ctx.restore();

    // 顶部左侧：第5块锚定自然稳固 / 道具护盾倒计时（下移留出与暂停键间距，分开独立显示）
    let leftPillY = 114;
    if (this.core.stabilizeTimer > 0 && !this.core.isCollapsing) {
      const pillW = 104;
      const ratio = Math.min(1, this.core.stabilizeTimer / this.core.stabilizeDuration);
      roundRectPath(ctx, 12, leftPillY, pillW, 24, 12);
      ctx.fillStyle = 'rgba(8, 51, 68, 0.86)';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#67E8F9';
      ctx.stroke();

      roundRectPath(ctx, 16, leftPillY + 18, (pillW - 8) * ratio, 3, 1.5);
      ctx.fillStyle = '#22D3EE';
      ctx.fill();

      drawIconLabel(ctx, {
        icon: 'anchor',
        text: `塔身稳固 ${this.core.stabilizeTimer.toFixed(1)}秒`,
        x: 12 + pillW / 2,
        y: leftPillY + 10,
        font: '800 10px system-ui, "PingFang SC", sans-serif',
        textColor: '#ECFEFF',
        iconColor: '#67E8F9',
        iconSize: 10,
        gap: 4,
        align: 'center',
      });
      leftPillY += 28;
    }

    if (this.core.shieldBoostTimer > 0 && !this.core.isCollapsing) {
      const pillW = 104;
      const ratio = Math.min(1, this.core.shieldBoostTimer / this.core.shieldBoostDuration);
      roundRectPath(ctx, 12, leftPillY, pillW, 24, 12);
      ctx.fillStyle = 'rgba(14, 116, 144, 0.9)';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#A5F3FC';
      ctx.stroke();

      roundRectPath(ctx, 16, leftPillY + 18, (pillW - 8) * ratio, 3, 1.5);
      ctx.fillStyle = '#67E8F9';
      ctx.fill();

      drawIconLabel(ctx, {
        icon: 'shield',
        text: `道具护盾 ${this.core.shieldBoostTimer.toFixed(1)}秒`,
        x: 12 + pillW / 2,
        y: leftPillY + 10,
        font: '800 10px system-ui, "PingFang SC", sans-serif',
        textColor: '#ECFEFF',
        iconColor: '#A5F3FC',
        iconSize: 10,
        gap: 4,
        align: 'center',
      });
      leftPillY += 28;
    }

    let nextCenterPillY = 104;

    if (this.core.honeyRushActive) {
      roundRectPath(ctx, cx - 64, nextCenterPillY, 128, 22, 11);
      ctx.fillStyle = '#D97706';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#FEF08A';
      ctx.stroke();

      drawIconLabel(ctx, {
        icon: 'honey',
        text: '双倍蜂蜜冲刺中!',
        x: cx,
        y: nextCenterPillY + 11,
        font: '900 10px system-ui, "PingFang SC", sans-serif',
        textColor: '#FFFBEB',
        iconColor: '#FDE047',
        iconSize: 10.5,
        gap: 4,
        align: 'center',
      });
      nextCenterPillY += 26;
    }

    if (this.core.honeyBoostDrops > 0 && !this.core.isCollapsing) {
      roundRectPath(ctx, cx - 62, nextCenterPillY, 124, 20, 10);
      ctx.fillStyle = 'rgba(180, 83, 9, 0.92)';
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = '#FDE047';
      ctx.stroke();
      drawIconLabel(ctx, {
        icon: 'honey',
        text: `道具双倍 ×${this.core.honeyBoostDrops}`,
        x: cx,
        y: nextCenterPillY + 10,
        font: '800 10px system-ui, "PingFang SC", sans-serif',
        textColor: '#FEF08A',
        iconColor: '#FDE047',
        iconSize: 10,
        gap: 4,
        align: 'center',
      });
      nextCenterPillY += 24;
    }

    if (this.core.magnetDropsRemaining > 0 && !this.core.isCollapsing) {
      const magY = nextCenterPillY;
      roundRectPath(ctx, cx - 56, magY, 112, 20, 10);
      ctx.fillStyle = 'rgba(107, 33, 168, 0.9)';
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = '#E9D5FF';
      ctx.stroke();
      drawIconLabel(ctx, {
        icon: 'magnet',
        text: `磁吸剩余 ${this.core.magnetDropsRemaining} 次`,
        x: cx,
        y: magY + 10,
        font: '800 10px system-ui, "PingFang SC", sans-serif',
        textColor: '#FAF5FF',
        iconColor: '#F472B6',
        iconSize: 10,
        gap: 4,
        align: 'center',
      });
      nextCenterPillY += 24;
    }

    if (this.core.glazeBoostRemaining > 0 && !this.core.isCollapsing) {
      const glazeY = nextCenterPillY;
      roundRectPath(ctx, cx - 58, glazeY, 116, 20, 10);
      ctx.fillStyle = 'rgba(154, 52, 18, 0.9)';
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = '#FDBA74';
      ctx.stroke();
      drawIconLabel(ctx, {
        icon: 'ring',
        text: `糖霜连出 ×${this.core.glazeBoostRemaining}`,
        x: cx,
        y: glazeY + 10,
        font: '800 10px system-ui, "PingFang SC", sans-serif',
        textColor: '#FFFBEB',
        iconColor: '#FDBA74',
        iconSize: 10,
        gap: 4,
        align: 'center',
      });
    }

    // 闯关进度条 / 模式文字 + 无尽模式动态机制阶段条
    if (this.core.activeStage) {
      const progRatio = Math.min(1, this.core.stack.length / this.core.activeStage.targetHeight);
      const barW = 128;
      const barX = cx - barW / 2;
      const barY = this.core.honeyRushActive ? 128 : 104;
      roundRectPath(ctx, barX, barY, barW, 6, 3);
      ctx.fillStyle = 'rgba(20, 10, 5, 0.72)';
      ctx.fill();
      if (progRatio > 0) {
        roundRectPath(ctx, barX, barY, Math.max(6, barW * progRatio), 6, 3);
        ctx.fillStyle = '#34D399';
        ctx.fill();
      }
      drawOutlinedText(
        ctx,
        this.core.activeModeName,
        cx,
        barY + 17,
        '800 11px system-ui, "PingFang SC", sans-serif',
        '#FDE68A',
        '#3B1A08',
        3,
      );
    } else {
      const endlessPhase = this.core.getEndlessPhase();
      if (endlessPhase && !this.core.isCollapsing) {
        const hasHazard =
          endlessPhase.windMax > 0 ||
          endlessPhase.platterMoveAmp > 0 ||
          endlessPhase.frictionOverride !== undefined ||
          endlessPhase.gravityMult > 1;
        const pillY = nextCenterPillY;
        const pillW = 152;
        roundRectPath(ctx, cx - pillW / 2, pillY, pillW, 20, 10);
        ctx.fillStyle = hasHazard ? 'rgba(30, 41, 59, 0.88)' : 'rgba(69, 26, 3, 0.84)';
        ctx.fill();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = endlessPhase.windMax > 0
          ? '#38BDF8'
          : endlessPhase.platterMoveAmp > 0
            ? '#FBBF24'
            : 'rgba(253, 224, 71, 0.45)';
        ctx.stroke();

        const phaseLabel =
          endlessPhase.phaseIndex === 0
            ? `${endlessPhase.title} · 5层开机制`
            : `${endlessPhase.title} · ${endlessPhase.badgeText}`;
        drawIconLabel(ctx, {
          icon: endlessPhase.phaseIndex === 0 ? 'pan' : 'bolt',
          text: phaseLabel,
          x: cx,
          y: pillY + 10,
          font: '800 9.5px system-ui, "PingFang SC", sans-serif',
          textColor: hasHazard ? '#E0F2FE' : '#FDE68A',
          iconColor: endlessPhase.phaseIndex === 0 ? '#FDE68A' : '#38BDF8',
          iconSize: 10,
          gap: 4,
          align: 'center',
          maxWidth: pillW - 12,
        });
      }
    }

    // 好友挑战/订单目标横幅：开局就能看到要追的纪录
    const challengeBanner = this.core.challengeTarget;
    if (challengeBanner && !this.core.isCollapsing) {
      const isDailyBanner = this.core.activeModeName.startsWith('今日订单');
      const opponent = this.core.challengeOpponentAlias || '好友';
      const scorePart = challengeBanner.score > 0 ? ` / ${challengeBanner.score} 分` : '';
      const bannerLabel = isDailyBanner
        ? `订单目标 ${challengeBanner.height} 层 · 达成领${this.core.isFirstOrderPending() ? '护盾 ×2' : '随机道具'}`
        : `${opponent} 的纪录 ${challengeBanner.height} 层${scorePart} · 超过它`;
      const bannerW = 224;
      const bannerY = 198;
      roundRectPath(ctx, cx - bannerW / 2, bannerY, bannerW, 22, 11);
      ctx.fillStyle = isDailyBanner ? 'rgba(69, 26, 3, 0.9)' : 'rgba(49, 46, 129, 0.9)';
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = isDailyBanner ? '#F59E0B' : '#A78BFA';
      ctx.stroke();
      drawFittedText(
        ctx,
        bannerLabel,
        cx,
        bannerY + 11,
        bannerW - 16,
        '800 10px system-ui, "PingFang SC", sans-serif',
        isDailyBanner ? '#FDE68A' : '#EDE9FE',
        'center',
      );
    }

    // 左侧重心平衡仪（保持原来的固定位置不变：紧随左侧顶层胶囊之后）
    const balanceY = leftPillY > 114 ? leftPillY + 4 : 114;
    if (this.core.stack.length >= 2) {
      this.drawBalanceIndicator(ctx, 12, balanceY);
    }

    // 动态连击徽章放在平衡仪提示的下方，并预留舒适间距（即使缩放峰值也不会遮挡平衡仪）
    const balanceCardH = 44;
    const comboSpacing = 18;
    const comboCenterX = 58;
    const comboCenterY = balanceY + balanceCardH + comboSpacing + 28;

    if (this.core.combo >= 2 && this.core.comboDisplayTimer > 0) {
      this.drawDynamicComboDisplay(ctx, comboCenterX, comboCenterY);
    } else if (this.core.combo >= 1 && this.core.streakNoticeTimer > 0) {
      this.drawStreakStarburst(ctx, comboCenterX, comboCenterY + 6);
    }
    if (this.core.perfectWindowNoticeTimer > 0) {
      drawFittedText(
        ctx,
        '判定收紧中',
        comboCenterX,
        comboCenterY + 42,
        120,
        '800 10px system-ui, "PingFang SC", sans-serif',
        '#FDE047',
        'center',
      );
    }

    // 右侧风力风向标（下移拉开与静音键间距并放大卡片尺寸，兼容闯关/无尽/工坊风力）
    if (this.core.getActiveWindMax() > 0) {
      this.drawWindIndicator(ctx, w - 12, 114);
    }

    // 底部区域（已移除多余的"点击投放"按钮，点击画面任意空白处即可投放）
    if (this.core.state === 'PLAYING' && !this.core.isCollapsing) {
      if (!this.core.activeStage && this.core.stack.length === 0) {
        drawOutlinedText(
          ctx,
          '轻触上方画面任意处即可投放披萨',
          cx,
          574,
          '700 11px system-ui, "PingFang SC", sans-serif',
          '#FDE68A',
          '#2B1005',
          3,
        );
      }

      const dockY = 592;
      const boosterDefs: Array<{
          type: BoosterType;
          title: string;
          active: boolean;
          color: string;
        }> = [
          { type: 'shield', title: '护盾', active: this.core.shieldBoostTimer > 0, color: '#22D3EE' },
          { type: 'honey', title: '双倍', active: this.core.honeyBoostDrops > 0, color: '#FDE047' },
          {
            type: 'glaze',
            title: '糖霜环',
            active: Boolean(this.core.boosterGlazeRing?.active) || this.core.glazeBoostRemaining > 0,
            color: '#FB923C',
          },
          { type: 'magnet', title: '磁吸', active: this.core.magnetDropsRemaining > 0, color: '#C084FC' },
        ];
        const slotW = 80;
        const slotGap = 7;
        const slotStartX = (w - (slotW * 4 + slotGap * 3)) / 2;

        boosterDefs.forEach((b, idx) => {
          const runCount = this.core.runBoosters[b.type];
          const hasRunStock = runCount > 0;
          const hadSupply = this.core.boosters[b.type] > 0;
          const canAd = runCount < 2 && !this.core.runBoosterBundleClaim;
          const bx = slotStartX + idx * (slotW + slotGap);
          this.ui.drawButton(ctx, {
            id: `hud_boost_${b.type}`,
            rect: { x: bx, y: dockY, w: slotW, h: 48 },
            label: b.title,
            subLabel: hasRunStock ? `可用 ×${runCount}` : canAd ? '看广告+1' : hadSupply ? '已用完' : '无库存',
            bgTop: b.active ? '#0E7490' : hasRunStock ? '#78350F' : '#2D1408',
            bgBottom: b.active ? '#164E63' : hasRunStock ? '#451A03' : '#1A0B04',
            lipColor: '#160903',
            outlineColor: b.active ? b.color : hasRunStock ? '#FBBF24' : 'rgba(253, 224, 71, 0.28)',
            textColor: hasRunStock || b.active ? '#FFFBEB' : '#9CA3AF',
            fontSize: 12,
            radius: 11,
            onClick: () => {
              this.core.useRunBooster(b.type);
            },
        });
      });

      // 新机制提示：改为底部单行提示条，不再使用大卡片遮挡托盘
      if (this.core.activeStage && this.core.stageGuideBanner) {
        const banner = this.core.stageGuideBanner;
        const fade = banner.timer < 0.4 ? Math.max(0, banner.timer / 0.4) : 1;
        ctx.save();
        ctx.globalAlpha = fade;
        roundRectPath(ctx, 16, 644, w - 32, 20, 10);
        ctx.fillStyle = 'rgba(34, 14, 6, 0.94)';
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(253, 224, 71, 0.55)';
        ctx.stroke();
        drawFittedText(
          ctx,
          banner.title,
          cx,
          654,
          w - 48,
          '800 10px system-ui, "PingFang SC", sans-serif',
          banner.accent,
          'center',
        );
        ctx.restore();
      }

      // 第一关 3 秒无操作时在桌面下方显示轻触提示
      if (
        this.core.activeStage?.id === 1 &&
        this.core.stage1IdleTimer >= 3.0 &&
        !this.core.fallingPizza.active &&
        !this.core.stageGuideBanner
      ) {
        const bob = Math.sin(this.core.elapsedTime * 7) * 3;
        drawIconLabel(ctx, {
          icon: 'tap',
          text: '轻触屏幕任意位置即可投放披萨',
          x: cx,
          y: 654 + bob,
          font: '800 11.5px system-ui, "PingFang SC", sans-serif',
          textColor: '#FEF08A',
          iconColor: '#FEF08A',
          iconSize: 11,
          gap: 5,
          align: 'center',
          strokeColor: '#3B1A08',
          strokeWidth: 3,
        });
      }
    }
  }

  private drawDynamicComboDisplay(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
    const combo = this.core.combo;
    if (combo < 2 || this.core.comboDisplayTimer <= 0) return;

    // 缩放打击感动画计算
    let scale = 1.0;
    let flashAlpha = 0;
    let tilt = 0;
    const isReduced = this.core.reducedMotion;

    if (this.core.comboScaleTimer > 0 && !isReduced) {
      const dur = this.core.comboScaleDuration;
      const t = 1 - Math.max(0, this.core.comboScaleTimer) / dur; // 0 -> 1
      const peakScale = Math.min(1.72, 1.40 + (combo - 2) * 0.04);

      if (t < 0.22) {
        // 第一阶段：命中瞬间极速膨胀爆发 (Punch-in)
        scale = 1.0 + (peakScale - 1.0) * (t / 0.22);
        flashAlpha = (1 - t / 0.22) * 0.9;
      } else {
        // 第二阶段：弹性回弹超调与阻尼振荡 (Spring Recoil)
        const decay = (t - 0.22) / 0.78;
        const spring = Math.exp(-decay * 6.2) * Math.cos(decay * Math.PI * 4.2);
        scale = 1.0 + (peakScale - 1.0) * spring;
      }

      // 击打交替微倾角
      const dir = combo % 2 === 0 ? 1 : -1;
      tilt = dir * 0.075 * Math.exp(-t * 4.5);
    } else if (!isReduced) {
      // 待机轻微呼吸浮动
      scale = 1.0 + 0.035 * Math.sin(this.core.elapsedTime * 6.8);
    }

    // 渐隐淡出（最后 0.35s 平滑透明过渡）
    let alpha = 1.0;
    if (this.core.comboDisplayTimer < 0.35) {
      alpha = Math.max(0, this.core.comboDisplayTimer / 0.35);
    }

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(cx, cy);
    ctx.rotate(tilt);
    ctx.scale(scale, scale);

    // 阶梯配色配置
    let bgTop = '#065F46';
    let bgBottom = '#047857';
    let borderColor = '#34D399';
    let glowColor = 'rgba(52, 211, 153, 0.55)';
    let numberColor = '#A7F3D0';
    let titleText = '渐入佳境';
    let iconKind: VectorIconKind = 'sprout';
    let iconColor = '#6EE7B7';

    if (combo >= 8) {
      bgTop = '#581C87';
      bgBottom = '#3B0764';
      borderColor = '#C084FC';
      glowColor = 'rgba(192, 132, 252, 0.75)';
      numberColor = '#FDE047';
      titleText = '超神披萨师';
      iconKind = 'crown';
      iconColor = '#FDE047';
    } else if (combo >= 5) {
      bgTop = '#991B1B';
      bgBottom = '#7F1D1D';
      borderColor = '#F87171';
      glowColor = 'rgba(239, 68, 68, 0.7)';
      numberColor = '#FEF08A';
      titleText = '势不可挡';
      iconKind = 'burst';
      iconColor = '#FCA5A5';
    } else if (combo >= 3) {
      bgTop = '#92400E';
      bgBottom = '#78350F';
      borderColor = '#FBBF24';
      glowColor = 'rgba(251, 191, 36, 0.65)';
      numberColor = '#FEF08A';
      titleText = this.core.honeyRushActive ? '双倍冲刺' : '手感火热';
      iconKind = this.core.honeyRushActive ? 'honey' : 'flame';
      iconColor = this.core.honeyRushActive ? '#FDE047' : '#FB923C';
    }

    if (this.core.comboHitRating === 'perfect') {
      borderColor = '#FDE047';
      glowColor = 'rgba(253, 224, 71, 0.85)';
    }

    // 1. 背后放射状光晕底晕
    const glowGrad = ctx.createRadialGradient(0, 0, 8, 0, 0, 58);
    glowGrad.addColorStop(0, glowColor);
    glowGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glowGrad;
    ctx.beginPath();
    ctx.arc(0, 0, 58, 0, Math.PI * 2);
    ctx.fill();

    // 2. 动感圆角徽章卡片
    const cardW = 98;
    const cardH = 52;
    const cardX = -cardW / 2;
    const cardY = -cardH / 2;

    // 投影底色
    roundRectPath(ctx, cardX, cardY + 3, cardW, cardH, 12);
    ctx.fillStyle = 'rgba(18, 8, 4, 0.55)';
    ctx.fill();

    // 卡片背景渐变
    roundRectPath(ctx, cardX, cardY, cardW, cardH, 12);
    const grad = ctx.createLinearGradient(0, cardY, 0, cardY + cardH);
    grad.addColorStop(0, bgTop);
    grad.addColorStop(1, bgBottom);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = borderColor;
    ctx.stroke();

    // 3. 连击数字与 COMBO 标签
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // 顶部小副标题（矢量图标 + 阶梯称号）
    drawIconLabel(ctx, {
      icon: iconKind,
      text: titleText,
      x: 0,
      y: cardY + 12,
      font: '800 9px system-ui, "PingFang SC", sans-serif',
      textColor: '#FEF3C7',
      iconColor,
      iconSize: 9.5,
      gap: 3.5,
      align: 'center',
    });

    // 主连击数字排版（大字号数字 + COMBO 字母）
    const numStr = String(combo);
    ctx.font = '900 23px system-ui, sans-serif';
    ctx.fillStyle = numberColor;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 1.5;
    ctx.fillText(numStr, -15, cardY + 29);
    ctx.shadowColor = 'transparent';

    ctx.font = '900 12.5px system-ui, sans-serif';
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText('COMBO', 16, cardY + 29);

    // 4. 底部倒计时能量条
    const barW = cardW - 16;
    const barH = 3;
    const barX = cardX + 8;
    const barY = cardY + cardH - 7;
    const ratio = Math.max(0, Math.min(1, this.core.comboDisplayTimer / this.core.comboDisplayDuration));

    roundRectPath(ctx, barX, barY, barW, barH, 1.5);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
    ctx.fill();

    if (ratio > 0) {
      roundRectPath(ctx, barX, barY, barW * ratio, barH, 1.5);
      ctx.fillStyle = borderColor;
      ctx.fill();
    }

    // 5. 命中瞬间闪白打击高光
    if (flashAlpha > 0) {
      roundRectPath(ctx, cardX, cardY, cardW, cardH, 12);
      ctx.fillStyle = `rgba(255, 255, 255, ${flashAlpha})`;
      ctx.fill();
    }

    // 6. 爆发时的额外微型飞星特效（围绕徽章）
    if (this.core.comboScaleTimer > 0 && !isReduced) {
      const t = 1 - this.core.comboScaleTimer / this.core.comboScaleDuration;
      if (t < 0.65) {
        const pCount = Math.min(8, 4 + combo);
        for (let i = 0; i < pCount; i++) {
          const a = (i * Math.PI * 2) / pCount + this.core.elapsedTime * 4;
          const dist = 32 + t * 32;
          const px = Math.cos(a) * dist;
          const py = Math.sin(a) * (dist * 0.7);
          const pAlpha = (1 - t / 0.65) * 0.9;
          ctx.beginPath();
          ctx.arc(px, py, 2.2, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(254, 240, 138, ${pAlpha})`;
          ctx.fill();
        }
      }
    }

    ctx.restore();
  }

  private drawStreakStarburst(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
    const streak = this.core.perfectStreak;
    const hasPerfect = streak >= 1;
    const mod = hasPerfect ? (streak % 3 === 0 ? 3 : streak % 3) : 0;
    const remain = 3 - mod;

    ctx.save();
    ctx.translate(cx, cy);

    // 12 齿金色星爆底徽
    ctx.beginPath();
    const spikes = 12;
    for (let i = 0; i < spikes * 2; i++) {
      const a = (i * Math.PI) / spikes;
      const r = i % 2 === 0 ? 34 : 26;
      if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fillStyle = hasPerfect ? (streak >= 3 ? '#F59E0B' : '#FEF3C7') : '#D1FAE5';
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = hasPerfect ? '#D97706' : '#10B981';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 9px system-ui, "PingFang SC", sans-serif';
    ctx.fillStyle = hasPerfect ? '#92400E' : '#065F46';
    ctx.fillText(hasPerfect ? '完美' : '精准', 0, -10);

    ctx.font = '900 15px system-ui, sans-serif';
    ctx.fillStyle = '#3B1A08';
    ctx.fillText(hasPerfect ? (streak >= 3 ? `${streak}连` : `${mod}/3`) : `${this.core.combo}次`, 0, 6);

    // 下方提示小条
    roundRectPath(ctx, -44, 28, 88, 18, 9);
    ctx.fillStyle = '#3B1A08';
    ctx.fill();
    ctx.font = '800 9px system-ui, "PingFang SC", sans-serif';
    ctx.fillStyle = hasPerfect ? '#FDE047' : '#6EE7B7';
    ctx.fillText(
      hasPerfect ? (streak >= 3 ? '双倍得分中!' : `差 ${remain} 次双倍`) : '再稳一次连击',
      0,
      37,
    );

    ctx.restore();
  }

  private drawWindIndicator(ctx: CanvasRenderingContext2D, rightX: number, y: number): void {
    const wind = this.core.currentWind;
    const absW = Math.round(Math.abs(wind));
    const dirArrow = wind > 10 ? '→→' : wind < -10 ? '←←' : '·';
    const cardW = 96;
    const cardH = 44;
    const cardX = rightX - cardW;
    const strongGust = absW >= 55;
    const pulseAlpha = strongGust ? 0.65 + 0.35 * Math.sin(this.core.elapsedTime * 7) : 0.85;

    ctx.save();
    roundRectPath(ctx, cardX, y, cardW, cardH, 10);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
    ctx.fill();
    ctx.lineWidth = strongGust ? 2.2 : 1.6;
    ctx.strokeStyle = strongGust
      ? `rgba(125, 211, 252, ${pulseAlpha})`
      : 'rgba(56, 189, 248, 0.85)';
    ctx.stroke();

    drawFittedText(
      ctx,
      `风力 ${dirArrow} ${absW}`,
      cardX + cardW / 2,
      y + 13,
      cardW - 10,
      '900 11.5px system-ui, "PingFang SC", sans-serif',
      strongGust ? '#7DD3FC' : '#E0F2FE',
      'center',
    );

    const barW = cardW - 14;
    const barH = 12;
    const barX = cardX + 7;
    const barY = y + 24;
    roundRectPath(ctx, barX, barY, barW, barH, 6);
    ctx.fillStyle = 'rgba(2, 6, 23, 0.85)';
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.6)';
    ctx.stroke();

    // 中线零点刻度
    ctx.fillStyle = 'rgba(224, 242, 254, 0.55)';
    ctx.fillRect(barX + barW / 2 - 1, barY + 1, 2, barH - 2);

    const maxW = this.core.getActiveWindMax() || 100;
    const norm = Math.max(-1, Math.min(1, wind / maxW));
    const fillW = Math.abs(norm) * (barW / 2 - 3);
    ctx.fillStyle = strongGust ? '#60A5FA' : '#38BDF8';
    if (norm >= 0) {
      ctx.fillRect(barX + barW / 2 + 1, barY + 2.5, fillW, barH - 5);
    } else {
      ctx.fillRect(barX + barW / 2 - 1 - fillW, barY + 2.5, fillW, barH - 5);
    }
    ctx.restore();
  }

  private drawBalanceIndicator(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    const danger = this.core.wobbleDanger;
    const cardW = 92;
    const cardH = 44;
    const normTilt = Math.max(-1, Math.min(1, this.core.towerAngle / CRITICAL_TILT_RAD));
    const dangerPulse = danger > 0.65 ? 0.65 + 0.35 * Math.sin(this.core.elapsedTime * 10) : 1;

    ctx.save();
    roundRectPath(ctx, x, y, cardW, cardH, 10);
    ctx.fillStyle = danger > 0.65 ? 'rgba(69, 10, 10, 0.88)' : 'rgba(28, 13, 5, 0.86)';
    ctx.fill();
    ctx.lineWidth = danger > 0.65 ? 2.2 : 1.6;
    ctx.strokeStyle = danger > 0.65 ? `rgba(248, 113, 113, ${dangerPulse})` : '#D97706';
    ctx.stroke();

    drawIconLabel(ctx, {
      icon: danger > 0.65 ? 'warn' : 'scale',
      text: danger > 0.65 ? '重心危险' : '平衡仪',
      x: x + cardW / 2,
      y: y + 13,
      font: '900 11.5px system-ui, "PingFang SC", sans-serif',
      textColor: danger > 0.65 ? '#FCA5A5' : '#FEF3C7',
      iconColor: danger > 0.65 ? '#F87171' : '#FDE68A',
      iconSize: 11.5,
      gap: 4,
      align: 'center',
      maxWidth: cardW - 10,
    });

    const barW = cardW - 14;
    const barH = 12;
    const barX = x + 7;
    const barY = y + 24;
    roundRectPath(ctx, barX, barY, barW, barH, 6);
    ctx.fillStyle = 'rgba(12, 6, 3, 0.9)';
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = danger > 0.65 ? '#EF4444' : '#92400E';
    ctx.stroke();

    // 绿区中心安全带
    ctx.fillStyle = 'rgba(52, 211, 153, 0.45)';
    ctx.fillRect(barX + barW / 2 - 10, barY + 2, 20, barH - 4);

    const pointerX = barX + barW / 2 + normTilt * (barW / 2 - 5);
    ctx.beginPath();
    ctx.arc(pointerX, barY + barH / 2, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = danger > 0.65 ? '#EF4444' : '#FDE047';
    ctx.fill();
    ctx.strokeStyle = '#3B1A08';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.restore();
  }

  private drawRoundSummaryModal(ctx: CanvasRenderingContext2D): void {
    const w = LOGICAL_WIDTH;
    const h = LOGICAL_HEIGHT;
    const cx = w / 2;
    const stage = this.core.activeStage;
    const stars = this.core.lastClearedStars;

    this.ui.registerButton({
      id: 'rs_blocker',
      rect: { x: 0, y: 0, w, h },
      label: '',
      bgTop: '',
      bgBottom: '',
      lipColor: '',
      onClick: () => {},
    });

    ctx.save();
    this.fillViewport(ctx, 'rgba(15, 8, 4, 0.72)');

    const mw = 318;
    const mh = 438;
    const mx = cx - mw / 2;
    const my = Math.max(66, Math.round((h - mh) / 2));

    roundRectPath(ctx, mx, my, mw, mh, 24);
    ctx.fillStyle = 'rgba(34, 14, 6, 0.9)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.8)';
    ctx.stroke();

    roundRectPath(ctx, cx - 96, my - 15, 192, 30, 15);
    ctx.fillStyle = '#059669';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#A7F3D0';
    ctx.stroke();

    ctx.font = '900 12px system-ui, "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText('订单完美出餐！', cx, my);

    for (let i = 0; i < 3; i++) {
      drawStarIcon(ctx, cx - 44 + i * 44, my + 48, 17, i < stars);
    }

    drawOutlinedText(
      ctx,
      String(this.core.score),
      cx,
      my + 96,
      '900 38px system-ui, sans-serif',
      '#FFFFFF',
      '#1A0A03',
      4.5,
    );

    drawFittedText(
      ctx,
      stage ? `第 ${stage.id} 关 · ${stage.name} (3星线 ${stage.threeStarScore})` : '',
      cx,
      my + 128,
      mw - 28,
      '700 12px system-ui, "PingFang SC", sans-serif',
      '#FDE68A',
      'center',
    );

    const stats = [
      { label: '完成层数', val: `${this.core.stack.length}` },
      { label: '最高连击', val: `${this.core.maxCombo}连` },
      { label: '精准率', val: `${this.core.getAccuracyPct()}%` },
    ];
    const statW = 86;
    const statGap = 9;
    const statStartX = cx - (statW * 3 + statGap * 2) / 2;
    stats.forEach((st, idx) => {
      const sx = statStartX + idx * (statW + statGap);
      const sy = my + 148;
      roundRectPath(ctx, sx, sy, statW, 56, 12);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = 'rgba(253, 224, 71, 0.25)';
      ctx.stroke();

      ctx.font = '700 9.5px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = '#FDBA74';
      ctx.fillText(st.label, sx + statW / 2, sy + 16);

      ctx.font = '900 18px system-ui, sans-serif';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(st.val, sx + statW / 2, sy + 38);
    });

    const nextStage = stage ? CAMPAIGN_STAGES.find((s) => s.id === stage.id + 1) : undefined;
    let btnY = my + 218;

    this.ui.drawButton(ctx, {
      id: 'rs_next',
      rect: { x: mx + 22, y: btnY, w: mw - 44, h: 48 },
      label: nextStage ? `下一关 · ${nextStage.name}` : '已全部通关 · 返回选关',
      bgTop: '#34D399',
      bgBottom: '#059669',
      lipColor: '#064E3B',
      outlineColor: '#D1FAE5',
      fontSize: 15,
      radius: 24,
      onClick: () => {
        this.platform.playSound('click');
        void this.core.advanceAfterStageClear();
      },
    });
    btnY += 56;

    const halfBtnW = (mw - 54) / 2;
    this.ui.drawButton(ctx, {
      id: 'rs_retry',
      rect: { x: mx + 22, y: btnY, w: halfBtnW, h: 42 },
      label: '重玩刷星',
      bgTop: '#FB923C',
      bgBottom: '#EA580C',
      lipColor: '#9A3412',
      fontSize: 14,
      radius: 12,
      onClick: () => {
        this.platform.playSound('click');
        void this.core.retryWithTransitionAd();
      },
    });

    this.ui.drawButton(ctx, {
      id: 'rs_stages',
      rect: { x: mx + 32 + halfBtnW, y: btnY, w: halfBtnW, h: 42 },
      label: '关卡列表',
      bgTop: '#38BDF8',
      bgBottom: '#0284C7',
      lipColor: '#075985',
      fontSize: 14,
      radius: 12,
      onClick: () => {
        this.platform.playSound('click');
        this.core.openStageSelect();
      },
    });
    btnY += 50;

    this.ui.drawButton(ctx, {
      id: 'rs_rank',
      rect: { x: mx + 22, y: btnY, w: halfBtnW, h: 42 },
      label: '风云榜单',
      bgTop: '#FBBF24',
      bgBottom: '#D97706',
      lipColor: '#78350F',
      fontSize: 14,
      radius: 12,
      onClick: () => {
        this.platform.playSound('click');
        this.core.openLeaderboard();
      },
    });

    this.ui.drawButton(ctx, {
      id: 'rs_share_card',
      rect: { x: mx + 32 + halfBtnW, y: btnY, w: halfBtnW, h: 42 },
      label: '晒成绩卡',
      bgTop: '#A78BFA',
      bgBottom: '#7C3AED',
      lipColor: '#4C1D95',
      outlineColor: '#EDE9FE',
      fontSize: 14,
      radius: 12,
      onClick: () => {
        this.platform.playSound('click');
        this.core.openScoreCard();
      },
    });
    btnY += 50;

    this.ui.drawButton(ctx, {
      id: 'rs_home',
      rect: { x: mx + 22, y: btnY, w: mw - 44, h: 40 },
      label: '返回主页',
      bgTop: '#94A3B8',
      bgBottom: '#475569',
      lipColor: '#1E293B',
      fontSize: 14,
      radius: 12,
      onClick: () => {
        this.platform.playSound('click');
        this.core.returnToTitle();
      },
    });

    ctx.restore();
  }

  private drawPauseModal(ctx: CanvasRenderingContext2D): void {
    const w = LOGICAL_WIDTH;
    const h = LOGICAL_HEIGHT;
    const cx = w / 2;

    // 拦截下层按钮点击
    this.ui.registerButton({
      id: 'pause_blocker',
      rect: { x: 0, y: 0, w, h },
      label: '',
      bgTop: '',
      bgBottom: '',
      lipColor: '',
      onClick: () => {},
    });

    ctx.save();
    this.fillViewport(ctx, 'rgba(12, 6, 3, 0.76)');

    // 参照图3：暖深棕圆角卡片 + 白色外框 + 顶部悬浮 PAUSED 胶囊
    const mw = 316;
    const mh = 432;
    const mx = cx - mw / 2;
    const my = 122;

    roundRectPath(ctx, mx, my, mw, mh, 24);
    ctx.fillStyle = 'rgba(34, 17, 7, 0.94)';
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.stroke();

    // 顶部 PAUSED 胶囊
    roundRectPath(ctx, cx - 64, my - 18, 128, 36, 18);
    ctx.fillStyle = '#5C3110';
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = '#D97706';
    ctx.stroke();

    ctx.font = '900 15px system-ui, "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#FCD34D';
    ctx.fillText('游戏暂停', cx, my);

    // 亮橙立体继续大按钮
    this.ui.drawButton(ctx, {
      id: 'pause_resume',
      rect: { x: mx + 20, y: my + 34, w: mw - 40, h: 52 },
      label: '继续游戏',
      prefixIcon: 'play',
      bgTop: '#FB923C',
      bgBottom: '#EA580C',
      lipColor: '#9A3412',
      outlineColor: '#FEF3C7',
      fontSize: 17,
      radius: 26,
      onClick: () => this.core.togglePause(),
    });

    // 2x2 开关网格：背景音乐 / 游戏音效 / 高对比度 / 减弱动效
    const musicOn = this.platform.isMusicEnabled();
    const sfxOn = this.platform.isSfxEnabled();
    const hcOn = this.core.highContrast;
    const rmOn = this.core.reducedMotion;

    const gridGap = 10;
    const tileW = (mw - 40 - gridGap) / 2;
    const tileH = 62;
    const toggles: Array<{
      id: string;
      icon: VectorIconKind;
      title: string;
      on: boolean;
      onClick: () => void;
    }> = [
      {
        id: 'pause_music',
        icon: 'music',
        title: '背景音乐',
        on: musicOn,
        onClick: () => {
          this.platform.setMusicEnabled(!musicOn);
          this.platform.playSound('click');
        },
      },
      {
        id: 'pause_sfx',
        icon: 'sfx',
        title: '游戏音效',
        on: sfxOn,
        onClick: () => {
          this.platform.setSfxEnabled(!sfxOn);
          if (!sfxOn) this.platform.playSound('click');
        },
      },
      {
        id: 'pause_hc',
        icon: 'contrast',
        title: '高对比度',
        on: hcOn,
        onClick: () => {
          this.core.toggleHighContrast();
          this.platform.playSound('click');
        },
      },
      {
        id: 'pause_rm',
        icon: 'motion',
        title: '减弱动效',
        on: rmOn,
        onClick: () => {
          this.core.toggleReducedMotion();
          this.platform.playSound('click');
        },
      },
    ];

    toggles.forEach((tg, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const tx = mx + 20 + col * (tileW + gridGap);
      const ty = my + 102 + row * (tileH + gridGap);

      this.ui.registerButton({
        id: tg.id,
        rect: { x: tx, y: ty, w: tileW, h: tileH },
        label: '',
        bgTop: '',
        bgBottom: '',
        lipColor: '',
        onClick: tg.onClick,
      });

      const pressed = this.ui.isPressed(tg.id);
      roundRectPath(ctx, tx, ty + (pressed ? 2 : 0), tileW, tileH, 14);
      ctx.fillStyle = 'rgba(72, 42, 18, 0.85)';
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = tg.on ? 'rgba(245, 158, 11, 0.72)' : 'rgba(148, 163, 184, 0.38)';
      ctx.stroke();

      drawIconLabel(ctx, {
        icon: tg.icon,
        text: tg.title,
        x: tx + tileW / 2,
        y: ty + (pressed ? 2 : 0) + 21,
        font: '800 12px system-ui, "PingFang SC", sans-serif',
        textColor: '#FFFBEB',
        iconColor: tg.on ? '#FCD34D' : '#CBD5E1',
        iconSize: 12,
        gap: 5,
        align: 'center',
      });

      // 开/关 小胶囊
      const pillW = 46;
      const pillH = 18;
      roundRectPath(ctx, tx + tileW / 2 - pillW / 2, ty + (pressed ? 2 : 0) + 36, pillW, pillH, 9);
      ctx.fillStyle = tg.on ? '#EA580C' : '#475569';
      ctx.fill();
      ctx.font = '900 10px system-ui, "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(tg.on ? '开' : '关', tx + tileW / 2, ty + (pressed ? 2 : 0) + 45);
    });

    // 玩法指南按钮
    this.ui.drawButton(ctx, {
      id: 'pause_howto',
      rect: { x: mx + 20, y: my + 244, w: mw - 40, h: 46 },
      label: '玩法指南',
      prefixIcon: 'help',
      prefixIconColor: '#FCD34D',
      bgTop: 'rgba(69, 41, 18, 0.96)',
      bgBottom: 'rgba(48, 27, 11, 0.96)',
      lipColor: '#1E0E05',
      outlineColor: 'rgba(217, 119, 6, 0.75)',
      textColor: '#FFFBEB',
      fontSize: 13,
      radius: 23,
      onClick: () => {
        this.platform.playSound('click');
        this.core.openHowToPlay('PAUSED');
      },
    });

    // 重新开始按钮
    this.ui.drawButton(ctx, {
      id: 'pause_restart',
      rect: { x: mx + 20, y: my + 300, w: mw - 40, h: 46 },
      label: '重新开始',
      prefixIcon: 'retry',
      prefixIconColor: '#FCD34D',
      bgTop: 'rgba(69, 41, 18, 0.96)',
      bgBottom: 'rgba(48, 27, 11, 0.96)',
      lipColor: '#1E0E05',
      outlineColor: 'rgba(217, 119, 6, 0.75)',
      textColor: '#FFFBEB',
      fontSize: 13,
      radius: 23,
      onClick: () => {
        this.platform.playSound('click');
        this.core.restartCurrentGame();
      },
    });

    // 底部得分、层数与返回主页链接
    ctx.font = '800 11px system-ui, "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#D6D3D1';
    ctx.fillText(`得分 ${this.core.score}  ·  ${this.core.stack.length} 层`, cx, my + 368);

    this.ui.drawButton(ctx, {
      id: 'pause_home',
      rect: { x: cx - 72, y: my + 382, w: 144, h: 40 },
      label: '返回主界面',
      bgTop: '#64748B',
      bgBottom: '#334155',
      lipColor: '#1E293B',
      fontSize: 12,
      radius: 12,
      onClick: () => {
        this.platform.playSound('click');
        this.core.returnToTitle();
      },
    });

    ctx.restore();
  }

  private drawHowToPlayModal(ctx: CanvasRenderingContext2D): void {
    const w = LOGICAL_WIDTH;
    const h = LOGICAL_HEIGHT;
    const cx = w / 2;

    this.ui.registerButton({
      id: 'htp_blocker',
      rect: { x: 0, y: 0, w, h },
      label: '',
      bgTop: '',
      bgBottom: '',
      lipColor: '',
      onClick: () => {},
    });

    ctx.save();
    this.fillViewport(ctx, 'rgba(10, 5, 2, 0.84)');

    const mw = 326;
    const mh = 478;
    const mx = cx - mw / 2;
    const my = Math.round((h - mh) / 2);

    roundRectPath(ctx, mx, my, mw, mh, 24);
    ctx.fillStyle = 'rgba(30, 15, 6, 0.96)';
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
    ctx.stroke();

    // 顶部悬浮标题胶囊
    roundRectPath(ctx, cx - 76, my - 18, 152, 36, 18);
    ctx.fillStyle = '#5C3110';
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = '#D97706';
    ctx.stroke();

    ctx.font = '900 15px system-ui, "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#FCD34D';
    ctx.fillText('玩法指南', cx, my);

    const rules: Array<{
      vectorIcon?: VectorIconKind;
      badgeText?: string;
      title: string;
      line1: string;
      line2: string;
    }> = [
      {
        vectorIcon: 'drop',
        title: '点击屏幕 · 精准投放',
        line1: '看准摆动时机点击屏幕或按下空格，',
        line2: '将披萨稳稳叠进下方白色光圈中心。',
      },
      {
        badgeText: '双倍',
        title: '3连完美 · 双倍蜂蜜冲刺',
        line1: '连续 3 次完美居中叠放触发双倍冲刺，',
        line2: '所有落盘与机制奖励得分全部翻倍！',
      },
      {
        vectorIcon: 'anchor',
        title: '每第 5 块 · 锚定披萨稳塔',
        line1: '宽大厚重，瞬间扶正倾斜高塔并亮起护盾，',
        line2: '额外奖励 +50 分（冲刺中 +100 分）。',
      },
      {
        vectorIcon: 'ring',
        title: '穿过空中金色糖霜环',
        line1: '接住空中不断缩小的金色糖霜环加速下坠，',
        line2: '环缩得越小奖励越高（+75 至 +150 分）。',
      },
    ];

    rules.forEach((rule, idx) => {
      const cardX = mx + 18;
      const cardY = my + 32 + idx * 92;
      const cardW = mw - 36;
      const cardH = 82;

      roundRectPath(ctx, cardX, cardY, cardW, cardH, 14);
      ctx.fillStyle = 'rgba(61, 35, 16, 0.78)';
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = 'rgba(217, 119, 6, 0.55)';
      ctx.stroke();

      // 左侧金色圆框图标（全部程序化矢量绘制）
      const icx = cardX + 30;
      const icy = cardY + cardH / 2;
      ctx.beginPath();
      ctx.arc(icx, icy, 19, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(120, 53, 15, 0.5)';
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = '#F59E0B';
      ctx.stroke();

      if (rule.vectorIcon) {
        drawVectorIcon(ctx, rule.vectorIcon, icx, icy, 18, '#FCD34D');
      } else if (rule.badgeText) {
        ctx.font = '900 12px system-ui, "PingFang SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#FCD34D';
        ctx.fillText(rule.badgeText, icx, icy + 1);
      }

      // 右侧标题与两行描述（自动换行防溢出）
      const maxRuleW = cardW - 72;
      drawFittedText(
        ctx,
        rule.title,
        cardX + 60,
        cardY + 21,
        maxRuleW,
        '900 13px system-ui, "PingFang SC", sans-serif',
        '#FFFFFF',
        'left',
      );

      drawWrappedText(
        ctx,
        `${rule.line1}${rule.line2}`,
        cardX + 60,
        cardY + 43,
        maxRuleW,
        16,
        '600 11px system-ui, "PingFang SC", sans-serif',
        '#E7E5E4',
        'left',
        2,
      );
    });

    // 底部亮橙主按钮（单按钮直达，去除了多余的“返回”按钮）
    this.ui.drawButton(ctx, {
      id: 'htp_got_it',
      rect: { x: mx + 20, y: my + 406, w: mw - 40, h: 50 },
      label: '我知道了',
      bgTop: '#FB923C',
      bgBottom: '#EA580C',
      lipColor: '#9A3412',
      outlineColor: '#FEF3C7',
      fontSize: 17,
      radius: 25,
      onClick: () => {
        this.platform.playSound('click');
        this.core.closeHowToPlay();
      },
    });

    ctx.restore();
  }

  private drawLabScreen(ctx: CanvasRenderingContext2D): void {
    if (this.core.labViewMode === 'ADVANCED') {
      this.drawLabAdvancedView(ctx);
      return;
    }
    this.drawLabCasualView(ctx);
  }

  private drawLabCasualView(ctx: CanvasRenderingContext2D): void {
    const w = LOGICAL_WIDTH;
    const cx = w / 2;

    ctx.save();
    this.fillViewport(ctx, 'rgba(20, 10, 5, 0.88)');

    this.ui.drawButton(ctx, {
      id: 'lab_back',
      rect: { x: 14, y: 26, w: 66, h: 44 },
      label: '返回',
      bgTop: '#94A3B8',
      bgBottom: '#475569',
      lipColor: '#1E293B',
      fontSize: 14,
      radius: 12,
      onClick: () => {
        this.platform.playSound('click');
        this.core.returnToTitle();
      },
    });

    drawOutlinedText(
      ctx,
      '趣味工坊',
      cx + 12,
      48,
      '900 20px system-ui, "PingFang SC", sans-serif',
      '#FDE047',
      '#3B1A08',
      4,
    );

    // 顶部双 Tab：配方创作 / 厨艺大赛，避免工坊一次堆太多内容
    const tabY = 76;
    const tabH = 38;
    const tabGap = 8;
    const tabW = (w - 36 - tabGap) / 2;
    const tabX = 18;
    const isRecipesTab = this.core.labTab === 'RECIPES';

    this.ui.drawButton(ctx, {
      id: 'lab_tab_recipes',
      rect: { x: tabX, y: tabY, w: tabW, h: tabH },
      label: '配方创作',
      bgTop: isRecipesTab ? '#FBBF24' : '#2D1408',
      bgBottom: isRecipesTab ? '#D97706' : '#1A0B04',
      lipColor: isRecipesTab ? '#78350F' : '#160903',
      outlineColor: isRecipesTab ? '#FEF3C7' : 'rgba(253, 224, 71, 0.28)',
      textColor: isRecipesTab ? '#3B1A08' : '#D6D3D1',
      fontSize: 13,
      radius: 12,
      onClick: () => {
        this.platform.playSound('click');
        this.core.setLabTab('RECIPES');
      },
    });

    this.ui.drawButton(ctx, {
      id: 'lab_tab_codes',
      rect: { x: tabX + tabW + tabGap, y: tabY, w: tabW, h: tabH },
      label: '厨艺大赛',
      bgTop: !isRecipesTab ? '#8B5CF6' : '#2D1408',
      bgBottom: !isRecipesTab ? '#6D28D9' : '#1A0B04',
      lipColor: !isRecipesTab ? '#4C1D95' : '#160903',
      outlineColor: !isRecipesTab ? '#EDE9FE' : 'rgba(253, 224, 71, 0.28)',
      textColor: !isRecipesTab ? '#FFFFFF' : '#D6D3D1',
      fontSize: 13,
      radius: 12,
      onClick: () => {
        this.platform.playSound('click');
        this.core.setLabTab('CODES');
      },
    });

    if (this.core.labTab === 'RECIPES') {
    // 2) 特色配方 2x2 平铺（下方空间足够，不做横滑/翻页）
    const cards = this.core.recipeCards;
    const gridX = 18;
    const gridGapX = 12;
    const gridGapY = 8;
    const cardW = (w - 36 - gridGapX) / 2;
    const cardH = 160;
    const gridY = 166;

    ctx.font = '900 12.5px system-ui, "PingFang SC", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#FEF3C7';
    ctx.fillText('特色配方 · 四种基础手感', 18, 140);

    cards.forEach((card, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const cxCard = gridX + col * (cardW + gridGapX);
      const cyCard = gridY + row * (cardH + gridGapY);

      this.ui.registerButton({
        id: `lab_recipe_card_${idx}`,
        rect: { x: cxCard, y: cyCard, w: cardW, h: cardH },
        label: '',
        bgTop: '',
        bgBottom: '',
        lipColor: '',
        onClick: () => {
          this.platform.playSound('click');
          this.core.startRecipeCard(card);
        },
      });

      roundRectPath(ctx, cxCard, cyCard, cardW, cardH, 12);
      ctx.fillStyle = '#2A1409';
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = card.accent;
      ctx.stroke();

      roundRectPath(ctx, cxCard + 9, cyCard + 8, 24, 24, 8);
      ctx.fillStyle = card.accent;
      ctx.fill();
      ctx.font = '900 11px system-ui, "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#1E1109';
      ctx.fillText(card.name.slice(0, 1), cxCard + 21, cyCard + 20);

      drawFittedText(
        ctx,
        card.name,
        cxCard + 38,
        cyCard + 20,
        cardW - 46,
        '900 12.5px system-ui, "PingFang SC", sans-serif',
        '#FFFBEB',
        'left',
      );

      drawWrappedText(
        ctx,
        card.desc,
        cxCard + 9,
        cyCard + 42,
        cardW - 18,
        12,
        '600 9.5px system-ui, "PingFang SC", sans-serif',
        '#E7E5E4',
        'left',
        2,
      );

      const playX = cxCard + 9;
      const playY = cyCard + 112;
      const playW = cardW - 18;
      const playH = 34;
      roundRectPath(ctx, playX, playY, playW, playH, 8);
      const pGrad = ctx.createLinearGradient(playX, playY, playX, playY + playH);
      pGrad.addColorStop(0, '#FB923C');
      pGrad.addColorStop(1, '#EA580C');
      ctx.fillStyle = pGrad;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#FEF3C7';
      ctx.stroke();

      ctx.font = '900 11px system-ui, "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText('开玩', playX + playW / 2, playY + playH / 2);
    });

    ctx.font = '700 10.5px system-ui, "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#A8A29E';
    ctx.fillText('四种基础手感 · 想改参数进「独家配方」', w / 2, 530);
    }

    if (this.core.labTab === 'CODES') {    }

    if (this.core.labTab === 'CODES') {
    // 3) 热门配方榜单
    const hotX = 18;
    const hotY = 130;
    const hotW = w - 36;
    const hotH = 460;
    roundRectPath(ctx, hotX, hotY, hotW, hotH, 16);
    ctx.fillStyle = '#2A1409';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#92400E';
    ctx.stroke();

    const hotRes = this.core.hotLabResult;
    const hotStatus = hotRes?.status ?? (this.platform.cloudLeaderboardEnabled() ? 'ok' : 'disabled');
    const hotList = this.core.getHotLabDisplayEntries();
    const pageSize = LAB_HOT_PAGE_SIZE;
    const totalPages = Math.max(1, Math.ceil(hotList.length / pageSize));
    const page = Math.max(0, Math.min(totalPages - 1, this.core.hotLabPage));
    if (this.core.hotLabPage !== page) this.core.hotLabPage = page;

    ctx.font = '900 13px system-ui, "PingFang SC", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#FDE047';
    ctx.fillText('热门配方', hotX + 14, hotY + 19);

    if (totalPages > 1) {
      this.ui.drawButton(ctx, {
        id: 'lab_hot_prev',
        rect: { x: hotX + hotW - 134, y: hotY + 8, w: 24, h: 22 },
        label: '‹',
        bgTop: '#78350F',
        bgBottom: '#451A03',
        lipColor: '#260E02',
        outlineColor: '#F59E0B',
        fontSize: 13,
        radius: 6,
        disabled: page <= 0,
        onClick: () => {
          this.platform.playSound('click');
          this.core.hotLabPage = Math.max(0, page - 1);
        },
      });
      ctx.font = '800 10.5px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#FDE68A';
      ctx.fillText(`${page + 1}/${totalPages}`, hotX + hotW - 96, hotY + 19);
      this.ui.drawButton(ctx, {
        id: 'lab_hot_next',
        rect: { x: hotX + hotW - 82, y: hotY + 8, w: 24, h: 22 },
        label: '›',
        bgTop: '#78350F',
        bgBottom: '#451A03',
        lipColor: '#260E02',
        outlineColor: '#F59E0B',
        fontSize: 13,
        radius: 6,
        disabled: page >= totalPages - 1,
        onClick: () => {
          this.platform.playSound('click');
          this.core.hotLabPage = Math.min(totalPages - 1, page + 1);
        },
      });
    }

    this.ui.drawButton(ctx, {
      id: 'lab_hot_refresh',
      rect: { x: hotX + hotW - 52, y: hotY + 8, w: 42, h: 22 },
      label: '刷新',
      bgTop: '#78350F',
      bgBottom: '#451A03',
      lipColor: '#260E02',
      outlineColor: '#F59E0B',
      fontSize: 10.5,
      radius: 6,
      onClick: () => {
        this.platform.playSound('click');
        void this.core.refreshHotLabCodes();
      },
    });

    const bannerText = this.core.hotLabLoading
      ? '正在加载热门配方…'
      : hotStatus === 'disabled'
        ? '云端未开通，展示本地发布 + 官方精选'
        : hotStatus === 'error'
          ? '热门配方加载失败，当前展示官方精选'
          : '';

    let listTop = hotY + 38;
    if (bannerText) {
      drawFittedText(
        ctx,
        bannerText,
        hotX + 14,
        hotY + 41,
        hotW - 28,
        '700 10.5px system-ui, "PingFang SC", sans-serif',
        hotStatus === 'error' ? '#FCA5A5' : '#FDBA74',
        'left',
      );
      listTop = hotY + 54;
    }

    const pageItems = hotList.slice(page * pageSize, page * pageSize + pageSize);
    if (pageItems.length === 0) {
      drawFittedText(
        ctx,
        '暂无热门配方，去「独家配方」发布第一张配方吧！',
        cx,
        listTop + (hotY + hotH - listTop) / 2 - 4,
        hotW - 36,
        '700 11.5px system-ui, "PingFang SC", sans-serif',
        '#D6D3D1',
        'center',
      );
    } else {
      const rowH = 52;
      const rowGap = 6;
      pageItems.forEach((entry, idx) => {
        const ry = listTop + idx * (rowH + rowGap);
        const rx = hotX + 10;
        const rw = hotW - 20;
        const likeBtnW = 52;
        const remixBtnW = 38;
        // 官方/玩家统一：改编 + 点赞；配方卡与操作按钮之间留呼吸间距。
        const cardActionGap = 14;
        const buttonGap = 6;
        const playAreaW = rw - likeBtnW - remixBtnW - cardActionGap - buttonGap;
        const remixX = rx + playAreaW + cardActionGap;
        const likeX = remixX + remixBtnW + buttonGap;
        const liked = entry.likedByMe || this.core.isLabCodeLiked(entry.code);

        this.ui.registerButton({
          id: `lab_hot_play_${idx}`,
          rect: { x: rx, y: ry, w: playAreaW, h: rowH },
          label: '',
          bgTop: '',
          bgBottom: '',
          lipColor: '',
          onClick: () => {
            this.platform.playSound('click');
            this.core.playHotLabEntry(entry);
          },
        });

        roundRectPath(ctx, rx, ry, playAreaW, rowH, 10);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = 'rgba(253, 224, 71, 0.25)';
        ctx.stroke();

        const authorText = entry.alias;
        const tagText = entry.official ? '官方精选' : entry.remixOf ? '改编' : '';
        ctx.font = '700 10px system-ui, sans-serif';
        const authorW = ctx.measureText(authorText).width;
        const tagW = tagText ? ctx.measureText(tagText).width : 0;
        const nameMax = Math.max(48, playAreaW - 20 - authorW - tagW - 12 * 2 - 8);
        drawFittedText(
          ctx,
          entry.name,
          rx + 10,
          ry + 14,
          nameMax,
          '800 12px system-ui, "PingFang SC", sans-serif',
          '#FFFBEB',
          'left',
        );

        if (tagText) {
          ctx.font = '800 12px system-ui, "PingFang SC", sans-serif';
          const shownNameW = Math.min(ctx.measureText(entry.name).width, nameMax);
          ctx.font = '700 9.5px system-ui, "PingFang SC", sans-serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = entry.official ? '#FDE68A' : '#EDE9FE';
          ctx.fillText(tagText, rx + 10 + shownNameW + 12, ry + 14);
        }

        ctx.font = '700 10px system-ui, sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#FDBA74';
        ctx.fillText(authorText, rx + playAreaW - 8, ry + 14);

        const hasStats = entry.plays > 0 || (entry.bestHeight ?? 0) > 0;
        const bestLabel = (entry.bestHeight ?? 0) > 0 ? `最高${entry.bestHeight}层` : '';
        const metaParts = entry.official
          ? [entry.code, hasStats ? `${entry.plays}次` : '新上架', bestLabel]
          : [entry.code, entry.plays > 0 ? `${entry.plays}次` : '新上架', bestLabel];
        drawFittedText(
          ctx,
          metaParts.filter(Boolean).join(' · '),
          rx + 10,
          ry + 31,
          playAreaW - 20,
          '700 10.5px monospace',
          '#6EE7B7',
          'left',
        );

        this.ui.drawButton(ctx, {
          id: `lab_hot_remix_${idx}`,
          rect: { x: remixX, y: ry + 4, w: remixBtnW, h: rowH - 8 },
          label: '改编',
          bgTop: '#A78BFA',
          bgBottom: '#7C3AED',
          lipColor: '#4C1D95',
          outlineColor: '#EDE9FE',
          textColor: '#FFFFFF',
          fontSize: 10.5,
          radius: 9,
          onClick: () => {
            this.platform.playSound('click');
            this.core.remixHotLabEntry(entry);
          },
        });

        {
          this.ui.drawButton(ctx, {
            id: `lab_hot_like_${idx}`,
            rect: {
              x: likeX,
              y: ry + 4,
              w: likeBtnW,
              h: rowH - 8,
            },
            label: String(entry.likes),
            prefixIcon: 'heart',
            prefixIconColor: liked ? '#FFFFFF' : '#FB7185',
            bgTop: liked ? '#FB7185' : '#78350F',
            bgBottom: liked ? '#E11D48' : '#451A03',
            lipColor: liked ? '#881337' : '#260E02',
            outlineColor: liked ? '#FECDD3' : 'rgba(253, 224, 71, 0.35)',
            textColor: liked ? '#FFFFFF' : '#FDE68A',
            fontSize: 11.5,
            radius: 10,
            onClick: () => {
              this.platform.playSound('click');
              void this.core.likeHotLabCode(entry);
            },
          });
        }
      });

      // 最后一页条目少时只给提示文案，不放假按钮；入口统一放到底部 Dock。
      if (pageItems.length > 0 && pageItems.length < pageSize) {
        const afterRows = listTop + pageItems.length * (rowH + rowGap);
        const remaining = hotY + hotH - afterRows;
        if (remaining >= 34) {
          drawFittedText(
            ctx,
            '没有更多配方了 · 去「独家配方」调一张自己的',
            cx,
            afterRows + Math.max(18, remaining / 2),
            hotW - 36,
            '700 11px system-ui, "PingFang SC", sans-serif',
            '#A8A29E',
            'center',
          );
        }
      }
      }
    }

    // 4) 底部 Dock：创作页只留独家配方，厨艺大赛页只留输入挑战码
    if (this.core.labTab === 'CODES') {
      const dockW = (w - 48) / 2;
      this.ui.drawButton(ctx, {
        id: 'lab_enter_code',
        rect: { x: 18, y: 608, w: dockW, h: 44 },
        label: '输入挑战码',
        subLabel: '挑战好友关卡',
        bgTop: '#60A5FA',
        bgBottom: '#2563EB',
        lipColor: '#1E3A8A',
        fontSize: 13,
        radius: 12,
        onClick: () => {
          this.platform.playSound('click');
          this.core.openCodeInput();
        },
      });
      this.ui.drawButton(ctx, {
        id: 'lab_open_advanced_codes',
        rect: { x: 30 + dockW, y: 608, w: dockW, h: 44 },
        label: '独家配方',
        subLabel: '自己调一张',
        bgTop: '#FBBF24',
        bgBottom: '#D97706',
        lipColor: '#78350F',
        outlineColor: '#FEF3C7',
        fontSize: 13,
        radius: 12,
        onClick: () => {
          this.platform.playSound('click');
          this.core.setLabViewMode('ADVANCED');
        },
      });
    } else {
      this.ui.drawButton(ctx, {
        id: 'lab_open_advanced',
        rect: { x: 18, y: 608, w: w - 36, h: 44 },
        label: '独家配方',
        bgTop: '#FBBF24',
        bgBottom: '#D97706',
        lipColor: '#78350F',
        outlineColor: '#FEF3C7',
        fontSize: 13,
        radius: 12,
        onClick: () => {
          this.platform.playSound('click');
          this.core.setLabViewMode('ADVANCED');
        },
      });
    }

    ctx.restore();
  }

  private drawLabAdvancedView(ctx: CanvasRenderingContext2D): void {
    const w = LOGICAL_WIDTH;
    const cx = w / 2;

    ctx.save();
    this.fillViewport(ctx, 'rgba(20, 10, 5, 0.88)');

    this.ui.drawButton(ctx, {
      id: 'lab_back',
      rect: { x: 14, y: 26, w: 66, h: 44 },
      label: '返回',
      bgTop: '#94A3B8',
      bgBottom: '#475569',
      lipColor: '#1E293B',
      fontSize: 14,
      radius: 12,
      onClick: () => {
        this.platform.playSound('click');
        this.core.setLabViewMode('CASUAL');
      },
    });

    drawOutlinedText(
      ctx,
      '独家配方',
      cx + 12,
      48,
      '900 20px system-ui, "PingFang SC", sans-serif',
      '#FDE047',
      '#3B1A08',
      4,
    );
    if (this.core.remixOfCode) {
      drawFittedText(
        ctx,
        `改编自「${this.core.remixSourceName}」 · 发布后进入热门配方`,
        cx,
        68,
        w - 40,
        '700 9.5px system-ui, "PingFang SC", sans-serif',
        '#C4B5FD',
        'center',
      );
    }

    const cfg = this.core.customConfig;
    const activeMode = Math.max(0, Math.min(this.core.presets.length - 1, cfg.labMode ?? 0));
    const activePreset = this.core.presets[activeMode];

    const panelX = 18;
    const panelY = 82;
    const panelW = w - 36;
    const panelH = 368;

    roundRectPath(ctx, panelX, panelY, panelW, panelH, 18);
    ctx.fillStyle = '#2A1409';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#92400E';
    ctx.stroke();

    // 不再按四种类型限制；四张卡只是灵感起点，这里所有参数都开放。
    roundRectPath(ctx, panelX + 12, panelY + 10, panelW - 24, 26, 8);
    ctx.fillStyle = 'rgba(251, 191, 36, 0.14)';
    ctx.fill();
    drawFittedText(
      ctx,
      this.core.remixOfCode
        ? '参数自由调 · 改编配方'
        : `参数自由调 · 灵感起点「${activePreset.name}」`,
      panelX + panelW / 2,
      panelY + 23,
      panelW - 36,
      '800 11px system-ui, "PingFang SC", sans-serif',
      '#FDE047',
      'center',
    );

    const sliderX = panelX + 18;
    const sliderW = panelW - 36;

    const triggerSliderTick = () => {
      const now = this.platform.now();
      if (now - this.lastSliderSoundTime > 65) {
        this.platform.playSound('slider');
        this.lastSliderSoundTime = now;
      }
    };

    interface LabSliderDef {
      id: string;
      label: string;
      valueText: string;
      min: number;
      max: number;
      value: number;
      accentColor: string;
      onChange: (v: number) => void;
    }

    const sliderGravity = (label = '重力倍率', min = 0.55, max = 2.4): LabSliderDef => ({
      id: `sl_gravity_${activeMode}`,
      label,
      valueText: `${cfg.gravity.toFixed(2)}倍`,
      min,
      max,
      value: cfg.gravity,
      accentColor: '#EF4444',
      onChange: (v) => {
        cfg.gravity = Math.round(v * 20) / 20;
        this.core.saveCustomConfig();
        triggerSliderTick();
      },
    });
    const sliderWobbleSpeed = (label = '钟摆摆速', min = 1.2, max = 3.8): LabSliderDef => ({
      id: `sl_wobble_speed_${activeMode}`,
      label,
      valueText: `${cfg.wobbleSpeed.toFixed(1)} 弧度/秒`,
      min,
      max,
      value: cfg.wobbleSpeed,
      accentColor: '#F59E0B',
      onChange: (v) => {
        cfg.wobbleSpeed = Math.round(v * 10) / 10;
        this.core.saveCustomConfig();
        triggerSliderTick();
      },
    });
    const sliderWobbleRange = (label = '摆动幅度'): LabSliderDef => ({
      id: `sl_wobble_range_${activeMode}`,
      label,
      valueText: `${Math.round(cfg.wobbleRange)} 像素`,
      min: 70,
      max: 130,
      value: cfg.wobbleRange,
      accentColor: '#10B981',
      onChange: (v) => {
        cfg.wobbleRange = Math.round(v);
        this.core.saveCustomConfig();
        triggerSliderTick();
      },
    });
    const sliderFriction = (label = '饼底摩擦力', min = 0.45, max = 1.5): LabSliderDef => ({
      id: `sl_friction_${activeMode}`,
      label,
      valueText: `${cfg.friction.toFixed(2)}`,
      min,
      max,
      value: cfg.friction,
      accentColor: '#3B82F6',
      onChange: (v) => {
        cfg.friction = Math.round(v * 20) / 20;
        this.core.saveCustomConfig();
        triggerSliderTick();
      },
    });
    const sliderBounce = (label = '落盘弹性', min = 0.05, max = 0.55): LabSliderDef => ({
      id: `sl_bounce_${activeMode}`,
      label,
      valueText: `${cfg.bounciness.toFixed(2)}`,
      min,
      max,
      value: cfg.bounciness,
      accentColor: '#EC4899',
      onChange: (v) => {
        cfg.bounciness = Math.round(v * 20) / 20;
        this.core.saveCustomConfig();
        triggerSliderTick();
      },
    });
    const sliderWind = (label = '阵风风力', min = 0, max = 120): LabSliderDef => ({
      id: `sl_wind_${activeMode}`,
      label,
      valueText: `${Math.round(cfg.windMax ?? 0)} 级风`,
      min,
      max,
      value: cfg.windMax ?? 0,
      accentColor: '#38BDF8',
      onChange: (v) => {
        cfg.windMax = Math.round(v / 5) * 5;
        this.core.saveCustomConfig();
        triggerSliderTick();
      },
    });
    const sliderPlatter = (label = '餐盘滑移幅度', min = 6, max = 36): LabSliderDef => ({
      id: `sl_platter_${activeMode}`,
      label,
      valueText: `±${Math.round(cfg.platterMoveAmp ?? 0)} 像素`,
      min,
      max,
      value: cfg.platterMoveAmp ?? 0,
      accentColor: '#FBBF24',
      onChange: (v) => {
        cfg.platterMoveAmp = Math.round(v / 2) * 2;
        this.core.saveCustomConfig();
        triggerSliderTick();
      },
    });

    const allSliders: LabSliderDef[] = [
      sliderGravity('重力倍率', 0.55, 2.4),
      sliderWobbleSpeed('钟摆摆速', 1.2, 3.8),
      sliderWobbleRange('摆动幅度'),
      sliderFriction('饼底摩擦力', 0.45, 1.5),
      sliderBounce('落盘弹性', 0.05, 0.55),
      sliderWind('阵风风力', 0, 120),
      sliderPlatter('餐盘滑移幅度', 0, 36),
    ];

    allSliders.forEach((s, i) => {
      this.ui.drawSlider(ctx, {
        id: s.id,
        x: sliderX,
        y: panelY + 80 + i * 42,
        w: sliderW,
        label: s.label,
        valueText: s.valueText,
        min: s.min,
        max: s.max,
        value: s.value,
        accentColor: s.accentColor,
        onChange: s.onChange,
      });
    });

    const code = this.core.encodeChallengeCode(cfg);
    const isVerified = this.core.labVerifiedCode === code;
    const codeBoxY = 462;

    roundRectPath(ctx, panelX, codeBoxY, panelW, 68, 16);
    ctx.fillStyle = '#3B1A08';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = isVerified ? '#34D399' : '#F59E0B';
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '700 11px system-ui, "PingFang SC", sans-serif';
    ctx.fillStyle = isVerified ? '#6EE7B7' : '#FDE68A';
    ctx.fillText(
      isVerified ? '挑战码 (已试玩验证可通关)' : '专属挑战码 (试玩达5层即可认证)',
      panelX + 14,
      codeBoxY + 20,
    );

    drawFittedText(
      ctx,
      code,
      panelX + 14,
      codeBoxY + 46,
      panelW - 134,
      '900 19px monospace',
      '#FFFFFF',
      'left',
    );

    this.ui.drawButton(ctx, {
      id: 'lab_copy_code',
      rect: { x: panelX + panelW - 114, y: codeBoxY + 12, w: 100, h: 44 },
      label: '分享挑战码',
      bgTop: '#34D399',
      bgBottom: '#059669',
      lipColor: '#064E3B',
      fontSize: 13,
      radius: 12,
      onClick: () => {
        this.platform.playSound('click');
        this.core.trackEvent('share_click', { channel: 'challenge_code', code });
        void this.platform
          .shareChallenge(
            code,
            this.core.stack.length || undefined,
            this.core.score || undefined,
            this.core.playerAlias,
            undefined,
            'recipe',
          )
          .then((ok) => {
            const copy = this.platform.lastShareCopy;
            this.core.trackEvent('share_result', {
              channel: 'challenge_code',
              ok: ok ? 1 : 0,
              copy_id: copy?.id ?? '',
              copy_type: copy?.type ?? '',
            });
            this.core.showToast(ok ? `已发起挑战：${code}` : `挑战码：${code}（截图发给好友）`);
          });
      },
    });

    const btnW = (w - 48) / 2;
    this.ui.drawButton(ctx, {
      id: 'lab_enter_code',
      rect: { x: 18, y: 544, w: btnW, h: 52 },
      label: '输入挑战码',
      subLabel: '挑战好友关卡',
      bgTop: '#60A5FA',
      bgBottom: '#2563EB',
      lipColor: '#1E3A8A',
      fontSize: 14,
      radius: 14,
      onClick: () => {
        this.platform.playSound('click');
        this.core.openCodeInput();
      },
    });

    this.ui.drawButton(ctx, {
      id: 'lab_play',
      rect: { x: 30 + btnW, y: 544, w: btnW, h: 52 },
      label: '开始试玩',
      subLabel: '验证并冲榜',
      bgTop: '#FB923C',
      bgBottom: '#EA580C',
      lipColor: '#9A3412',
      fontSize: 15,
      radius: 14,
      onClick: () => {
        this.platform.playSound('click');
        this.core.startChallengeGame(cfg, `独家配方 @${this.core.playerAlias}`, code, true);
      },
    });

    const bottomBtnW = (w - 48) / 2;
    this.ui.drawButton(ctx, {
      id: 'lab_reset_default',
      rect: { x: 18, y: 608, w: bottomBtnW, h: 44 },
      label: '恢复默认参数',
      bgTop: '#64748B',
      bgBottom: '#334155',
      lipColor: '#0F172A',
      fontSize: 12,
      radius: 12,
      onClick: () => {
        this.platform.playSound('click');
        this.core.resetLabCurrentMode();
        this.core.showToast(`已恢复「${activePreset.name}」默认参数`);
      },
    });

    this.ui.drawButton(ctx, {
      id: 'lab_publish_hot',
      rect: { x: 30 + bottomBtnW, y: 608, w: bottomBtnW, h: 44 },
      label: this.core.remixOfCode ? '发布改编' : '发布到热门配方',
      bgTop: '#34D399',
      bgBottom: '#059669',
      lipColor: '#064E3B',
      outlineColor: '#D1FAE5',
      fontSize: 13,
      radius: 12,
      onClick: () => {
        this.platform.playSound('click');
        void this.core.publishCurrentLabCode();
      },
    });

    ctx.restore();
  }

  private drawCodeInputModal(ctx: CanvasRenderingContext2D): void {
    const w = LOGICAL_WIDTH;
    const h = LOGICAL_HEIGHT;
    const cx = w / 2;

    ctx.save();
    this.fillViewport(ctx, 'rgba(10, 5, 2, 0.84)');

    const mx = 16;
    const my = 56;
    const mw = w - 32;
    const mh = 556;

    roundRectPath(ctx, mx, my, mw, mh, 20);
    ctx.fillStyle = '#2A1409';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#F59E0B';
    ctx.stroke();

    drawOutlinedText(
      ctx,
      '输入好友挑战码',
      cx,
      my + 30,
      '900 18px system-ui, "PingFang SC", sans-serif',
      '#FDE047',
      '#1A0A03',
      3.5,
    );

    roundRectPath(ctx, mx + 24, my + 52, mw - 48, 48, 12);
    ctx.fillStyle = '#120804';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = this.core.codeInputError ? '#EF4444' : '#FBBF24';
    ctx.stroke();

    ctx.font = '900 20px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#FFFFFF';
    const displayLen = this.core.codeInputBuffer.length > 9 ? 12 : 9;
    const padded = this.core.codeInputBuffer.padEnd(displayLen, '_');
    ctx.fillText(padded, cx, my + 76);

    if (this.core.codeInputError) {
      ctx.font = '700 12px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = '#FCA5A5';
      ctx.fillText(this.core.codeInputError, cx, my + 114);
    } else {
      ctx.font = '700 11px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = '#FDE68A';
      ctx.fillText('点击下方字符按键输入 6 位或 9 位挑战码', cx, my + 114);
    }

    const cols = 6;
    const keyW = 48;
    const keyH = 44;
    const gap = 6;
    const gridW = cols * keyW + (cols - 1) * gap;
    const startX = cx - gridW / 2;
    const startY = my + 132;

    KEYPAD_CHARS.forEach((ch, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const kx = startX + col * (keyW + gap);
      const ky = startY + row * (keyH + gap);

      this.ui.drawButton(ctx, {
        id: `kp_${ch}`,
        rect: { x: kx, y: ky, w: keyW, h: keyH },
        label: ch,
        bgTop: idx < 10 ? '#F59E0B' : '#78350F',
        bgBottom: idx < 10 ? '#B45309' : '#451A03',
        lipColor: '#1C0B03',
        fontSize: 15,
        radius: 9,
        onClick: () => {
          this.platform.playSound('click');
          this.core.appendCodeChar(ch);
        },
      });
    });

    const fnY = startY + 6 * (keyH + gap) + 6;
    const halfFnW = (gridW - gap) / 2;

    this.ui.drawButton(ctx, {
      id: 'kp_clear',
      rect: { x: startX, y: fnY, w: halfFnW, h: 44 },
      label: '清空',
      bgTop: '#94A3B8',
      bgBottom: '#475569',
      lipColor: '#1E293B',
      fontSize: 14,
      radius: 10,
      onClick: () => {
        this.platform.playSound('click');
        this.core.clearCodeBuffer();
      },
    });

    this.ui.drawButton(ctx, {
      id: 'kp_del',
      rect: { x: startX + halfFnW + gap, y: fnY, w: halfFnW, h: 44 },
      label: '退格 ←',
      bgTop: '#F87171',
      bgBottom: '#DC2626',
      lipColor: '#7F1D1D',
      fontSize: 14,
      radius: 10,
      onClick: () => {
        this.platform.playSound('click');
        this.core.backspaceCodeChar();
      },
    });

    const bottomY = fnY + 54;
    this.ui.drawButton(ctx, {
      id: 'kp_cancel',
      rect: { x: startX, y: bottomY, w: halfFnW, h: 48 },
      label: '取消',
      bgTop: '#64748B',
      bgBottom: '#334155',
      lipColor: '#0F172A',
      fontSize: 15,
      radius: 12,
      onClick: () => {
        this.platform.playSound('click');
        this.core.state = this.core.previousState === 'LAB' ? 'LAB' : 'TITLE';
      },
    });

    this.ui.drawButton(ctx, {
      id: 'kp_submit',
      rect: { x: startX + halfFnW + gap, y: bottomY, w: halfFnW, h: 48 },
      label: '开始挑战',
      bgTop: '#34D399',
      bgBottom: '#059669',
      lipColor: '#064E3B',
      fontSize: 15,
      radius: 12,
      onClick: () => {
        this.core.submitCodeInput();
      },
    });

    ctx.restore();
  }

  private drawLeaderboardScreen(ctx: CanvasRenderingContext2D): void {
    const w = LOGICAL_WIDTH;
    const h = LOGICAL_HEIGHT;
    const cx = w / 2;

    ctx.save();
    this.fillViewport(ctx, 'rgba(20, 10, 5, 0.9)');

    this.ui.drawButton(ctx, {
      id: 'rank_back',
      rect: { x: 14, y: 26, w: 66, h: 44 },
      label: '返回',
      bgTop: '#94A3B8',
      bgBottom: '#475569',
      lipColor: '#1E293B',
      fontSize: 14,
      radius: 12,
      onClick: () => {
        this.platform.playSound('click');
        this.core.returnToTitle();
      },
    });

    drawOutlinedText(
      ctx,
      '风云榜',
      cx + 16,
      48,
      '900 22px system-ui, "PingFang SC", sans-serif',
      '#FDE047',
      '#3B1A08',
      4,
    );

    const tabs: Array<{ id: LeaderboardTab; label: string }> = [
      { id: 'STAGE', label: '闯关' },
      { id: 'CLASSIC', label: '经典' },
      { id: 'CHALLENGE', label: '趣味' },
      { id: 'DAILY', label: '今日' },
      { id: 'WEEKLY', label: '本周' },
    ];
    const tabGap = 7;
    const tabW = Math.min(80, (w - 32 - tabGap * (tabs.length - 1)) / tabs.length);
    const tabStartX = (w - (tabW * tabs.length + tabGap * (tabs.length - 1))) / 2;

    tabs.forEach((t, idx) => {
      const active = this.core.leaderboardTab === t.id;
      this.ui.drawButton(ctx, {
        id: `rank_tab_${t.id}`,
        rect: { x: tabStartX + idx * (tabW + tabGap), y: 84, w: tabW, h: 44 },
        label: t.label,
        bgTop: active ? '#FB923C' : '#451A03',
        bgBottom: active ? '#EA580C' : '#2A1409',
        lipColor: '#1A0A03',
        textColor: active ? '#FFFFFF' : '#FDE68A',
        fontSize: 13.5,
        radius: 12,
        onClick: () => {
          this.platform.playSound('click');
          this.core.selectLeaderboardTab(t.id);
        },
      });
    });

    const listX = 16;
    const listY = 142;
    const listW = w - 32;
    const listH = 446;

    roundRectPath(ctx, listX, listY, listW, listH, 18);
    ctx.fillStyle = '#2A1409';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#92400E';
    ctx.stroke();

    if (this.core.leaderboardTab === 'WEEKLY') {
      this.drawWeeklyRankSection(ctx, listX, listY, listW, listH, cx);
    } else {
      this.drawCategoryRankRows(ctx, listX, listY, listW, listH, cx);
    }

    const isWeeklyTab = this.core.leaderboardTab === 'WEEKLY';
    const isDailyTab = this.core.leaderboardTab === 'DAILY';
    this.ui.drawButton(ctx, {
      id: 'rank_play_now',
      rect: { x: 46, y: 602, w: w - 92, h: 50 },
      label: isWeeklyTab ? '立即挑战本周主题' : isDailyTab ? '开始今日怪物理' : '立即开局冲击榜首',
      bgTop: '#FB923C',
      bgBottom: '#EA580C',
      lipColor: '#9A3412',
      fontSize: 16,
      radius: 15,
      onClick: () => {
        this.platform.playSound('click');
        if (isWeeklyTab) {
          this.core.startWeeklyChallenge();
        } else if (isDailyTab) {
          this.core.startTodayLabRecipe();
        } else {
          this.core.startClassicGame();
        }
      },
    });

    ctx.restore();
  }

  /** 第 4 个独立榜单页：每周主题横幅 + 全服周榜 / 本地兜底记录。 */
  private drawWeeklyRankSection(
    ctx: CanvasRenderingContext2D,
    listX: number,
    listY: number,
    listW: number,
    listH: number,
    cx: number,
  ): void {
    const weekly = this.core.getWeeklyChallengeInfo();
    const bx = listX + 10;
    const by = listY + 10;
    const bw = listW - 20;
    const bh = 68;

    roundRectPath(ctx, bx, by, bw, bh, 14);
    const bGrad = ctx.createLinearGradient(bx, by, bx + bw, by + bh);
    bGrad.addColorStop(0, '#451A03');
    bGrad.addColorStop(1, '#311406');
    ctx.fillStyle = bGrad;
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = '#F59E0B';
    ctx.stroke();

    roundRectPath(ctx, bx + 10, by + 10, 62, 18, 6);
    ctx.fillStyle = '#F59E0B';
    ctx.fill();
    ctx.font = '900 10px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#1E1109';
    ctx.fillText(weekly.weekKey, bx + 41, by + 19);

    drawFittedText(
      ctx,
      weekly.themeName,
      bx + 78,
      by + 19,
      bw - 88,
      '900 14px system-ui, "PingFang SC", sans-serif',
      '#FFFBEB',
      'left',
    );

    drawFittedText(
      ctx,
      weekly.tag,
      bx + 10,
      by + 46,
      bw - 20,
      '700 10.5px system-ui, "PingFang SC", sans-serif',
      '#FDE68A',
      'left',
    );

    const rank = this.core.cloudRanks.WEEKLY;
    const loading = Boolean(this.core.cloudRankLoading.WEEKLY);

    if (rank?.status === 'ok') {
      ctx.font = '800 11px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = '#F59E0B';
      ctx.textAlign = 'left';
      ctx.fillText('全服周榜 / 玩家代号', listX + 16, listY + 93);
      ctx.textAlign = 'right';
      ctx.fillText('层数 · 分数', listX + listW - 16, listY + 93);

      const entries = rank.entries.slice(0, 6);
      ctx.textBaseline = 'middle';
      if (entries.length === 0) {
        const pSprite = this.resources.getPizzaSprite(2);
        ctx.drawImage(pSprite.canvas, cx - 45, listY + 166, 90, 40);
        ctx.font = '800 14px system-ui, "PingFang SC", sans-serif';
        ctx.fillStyle = '#FDE68A';
        ctx.textAlign = 'center';
        ctx.fillText('本周还没人上榜，做第一个', cx, listY + 234);
      } else {
        entries.forEach((item, idx) => {
          const rowY = listY + 108 + idx * 46;
          roundRectPath(ctx, listX + 10, rowY, listW - 20, 40, 10);
          ctx.fillStyle = item.isMe
            ? 'rgba(52, 211, 153, 0.22)'
            : idx === 0
              ? 'rgba(245, 158, 11, 0.18)'
              : 'rgba(255, 255, 255, 0.04)';
          ctx.fill();

          const rankColors = ['#FDE047', '#E2E8F0', '#FDBA74'];
          ctx.font = '900 14px system-ui, sans-serif';
          ctx.textAlign = 'left';
          ctx.fillStyle = rankColors[idx] ?? '#94A3B8';
          ctx.fillText(`#${item.rank}`, listX + 18, rowY + 20);

          drawFittedText(
            ctx,
            `${item.alias}${item.isMe ? ' (我)' : ''}`,
            listX + 54,
            rowY + 20,
            listW - 196,
            '800 13px system-ui, "PingFang SC", sans-serif',
            item.isMe ? '#6EE7B7' : '#FFFBEB',
            'left',
          );

          ctx.textAlign = 'right';
          ctx.font = '700 11.5px system-ui, sans-serif';
          ctx.fillStyle = '#CBD5E1';
          ctx.fillText(`${item.height}层`, listX + listW - 84, rowY + 20);

          ctx.font = '900 15.5px system-ui, sans-serif';
          ctx.fillStyle = '#FDE047';
          ctx.fillText(String(item.score), listX + listW - 18, rowY + 20);
        });
      }

      ctx.textAlign = 'center';
      ctx.font = '700 11.5px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = '#A7F3D0';
      const mySummary = `我的本周排名 ${rank.myRank ? `#${rank.myRank}` : '未上榜'} · 本周最高 ${rank.myBest} · 共 ${rank.total} 人`;
      ctx.fillText(mySummary, cx, listY + listH - 22);
      return;
    }

    const localEntries = this.core.getWeeklyLocalRecords(weekly.weekKey).slice(0, 6);
    if (localEntries.length === 0) {
      const pSprite = this.resources.getPizzaSprite(2);
      ctx.drawImage(pSprite.canvas, cx - 45, listY + 166, 90, 40);
      ctx.font = '800 14px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = '#FDE68A';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('本周还没人上榜，做第一个', cx, listY + 234);
    } else {
      ctx.font = '800 11px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = '#F59E0B';
      ctx.textAlign = 'left';
      ctx.fillText('本周本地战绩 / 玩家代号', listX + 16, listY + 93);
      ctx.textAlign = 'right';
      ctx.fillText('层数 · 分数', listX + listW - 16, listY + 93);

      localEntries.forEach((item, idx) => {
        const rowY = listY + 108 + idx * 46;
        roundRectPath(ctx, listX + 10, rowY, listW - 20, 40, 10);
        ctx.fillStyle = idx === 0 ? 'rgba(245, 158, 11, 0.18)' : 'rgba(255, 255, 255, 0.04)';
        ctx.fill();

        const rankColors = ['#FDE047', '#E2E8F0', '#FDBA74'];
        ctx.font = '900 14px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = rankColors[idx] ?? '#94A3B8';
        ctx.fillText(`#${idx + 1}`, listX + 18, rowY + 20);

        drawFittedText(
          ctx,
          `${this.core.playerAlias} (我)`,
          listX + 54,
          rowY + 20,
          listW - 196,
          '800 13px system-ui, "PingFang SC", sans-serif',
          '#6EE7B7',
          'left',
        );

        ctx.textAlign = 'right';
        ctx.font = '700 11.5px system-ui, sans-serif';
        ctx.fillStyle = '#CBD5E1';
        ctx.fillText(`${item.height}层`, listX + listW - 84, rowY + 20);

        ctx.font = '900 15.5px system-ui, sans-serif';
        ctx.fillStyle = '#FDE047';
        ctx.fillText(String(item.score), listX + listW - 18, rowY + 20);
      });
    }

    if (rank?.status === 'error') {
      this.ui.drawButton(ctx, {
        id: 'cloud_retry',
        rect: { x: cx - 72, y: listY + listH - 38, w: 144, h: 28 },
        label: loading ? '正在同步…' : '云端同步失败 · 重试',
        bgTop: '#FB923C',
        bgBottom: '#EA580C',
        lipColor: '#9A3412',
        fontSize: 11,
        radius: 10,
        onClick: () => {
          this.platform.playSound('click');
          void this.core.refreshCloudRank('WEEKLY', true);
        },
      });
    } else if (loading) {
      ctx.textAlign = 'center';
      ctx.font = '600 11px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = '#94A3B8';
      ctx.fillText('正在同步全服周榜…', cx, listY + listH - 22);
    } else {
      ctx.textAlign = 'center';
      ctx.font = '700 11px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = '#FDBA74';
      ctx.fillText('云端未开通，当前展示本地记录', cx, listY + listH - 22);
    }
  }

  /** 三大分类（闯关 / 经典 / 趣味）排行榜，接入云端时直接展示全服排名。 */
  private drawCategoryRankRows(
    ctx: CanvasRenderingContext2D,
    listX: number,
    listY: number,
    listW: number,
    listH: number,
    cx: number,
  ): void {
    const tab = this.core.leaderboardTab;
    const rank = this.core.cloudRanks[tab];
    const loading = Boolean(this.core.cloudRankLoading[tab]);

    if (rank?.status === 'ok') {
      ctx.font = '800 11px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = '#F59E0B';
      ctx.textAlign = 'left';
      ctx.fillText(
        tab === 'DAILY' ? '今日怪物理 / 玩家代号' : '全服排名 / 玩家代号',
        listX + 16,
        listY + 22,
      );
      ctx.textAlign = 'right';
      ctx.fillText(
        tab === 'STAGE'
          ? '关卡 · 星数 · 总分'
          : tab === 'DAILY'
            ? '今日高度 · 总分'
            : '高度 · 精准 · 总分',
        listX + listW - 16,
        listY + 22,
      );

      const entries = rank.entries.slice(0, 7);
      ctx.textBaseline = 'middle';
      if (entries.length === 0) {
        const pSprite = this.resources.getPizzaSprite(2);
        ctx.drawImage(pSprite.canvas, cx - 50, listY + 120, 100, 44);
        ctx.font = '800 15px system-ui, "PingFang SC", sans-serif';
        ctx.fillStyle = '#FDE68A';
        ctx.textAlign = 'center';
        ctx.fillText('暂无上榜成绩', cx, listY + 194);
        ctx.font = '600 12px system-ui, "PingFang SC", sans-serif';
        ctx.fillStyle = '#CBD5E1';
        ctx.fillText('完成一局对应模式即可上榜！', cx, listY + 222);
      } else {
        entries.forEach((item, idx) => {
          const rowY = listY + 38 + idx * 50;
          roundRectPath(ctx, listX + 10, rowY, listW - 20, 43, 10);
          ctx.fillStyle = item.isMe
            ? 'rgba(52, 211, 153, 0.22)'
            : idx === 0
              ? 'rgba(245, 158, 11, 0.18)'
              : 'rgba(255, 255, 255, 0.04)';
          ctx.fill();

          const rankColors = ['#FDE047', '#E2E8F0', '#FDBA74'];
          ctx.font = '900 15px system-ui, sans-serif';
          ctx.textAlign = 'left';
          ctx.fillStyle = rankColors[idx] ?? '#94A3B8';
          ctx.fillText(`#${item.rank}`, listX + 18, rowY + 21);

          const maxNameW = listW - 196;
          drawFittedText(
            ctx,
            `${item.alias}${item.isMe ? ' (我)' : ''}`,
            listX + 56,
            rowY + 14,
            maxNameW,
            '800 13px system-ui, "PingFang SC", sans-serif',
            item.isMe ? '#6EE7B7' : '#FFFBEB',
            'left',
          );
          const fallbackMode = tab === 'STAGE' ? '主厨闯关' : tab === 'CHALLENGE' ? '趣味挑战' : tab === 'DAILY' ? '今日怪物理' : '无尽冲分';
          drawFittedText(
            ctx,
            this.core.normalizeModeName(item.modeName || fallbackMode),
            listX + 56,
            rowY + 30,
            maxNameW,
            '700 9.5px system-ui, "PingFang SC", sans-serif',
            '#FBBF24',
            'left',
          );

          ctx.textAlign = 'right';
          ctx.font = '700 11px system-ui, sans-serif';
          ctx.fillStyle = '#CBD5E1';
          ctx.fillText(
            tab === 'STAGE'
              ? `${item.maxStage ?? 0}关 · ★${item.totalStars ?? 0}`
              : `${item.height}层 · ${item.accuracyPct}%`,
            listX + listW - 92,
            rowY + 21,
          );

          ctx.font = '900 16px system-ui, sans-serif';
          ctx.fillStyle = '#FDE047';
          ctx.fillText(String(item.score), listX + listW - 18, rowY + 21);
        });
      }

      ctx.textAlign = 'center';
      ctx.font = '700 12px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = '#A7F3D0';
      const mySummary =
        tab === 'STAGE'
          ? `我的全服排名 ${rank.myRank ? `#${rank.myRank}` : '未上榜'} · 最高第 ${rank.myBestStage ?? 0} 关 / ★${rank.myBestStars ?? 0} · 共 ${rank.total} 人`
          : tab === 'DAILY'
            ? `今日名次 ${rank.myRank ? `#${rank.myRank}` : '未上榜'} · 共 ${rank.total} 人`
            : `我的全服排名 ${rank.myRank ? `#${rank.myRank}` : '未上榜'} · 个人最高 ${rank.myBest} · 共 ${rank.total} 人`;
      ctx.fillText(mySummary, cx, listY + listH - 28);
      return;
    }

    if (tab === 'DAILY') {
      ctx.textAlign = 'center';
      ctx.font = '800 14px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = '#FDE68A';
      ctx.fillText('今日榜需要联网', cx, listY + 190);
      ctx.font = '600 11px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = '#CBD5E1';
      ctx.fillText('拉取今日怪物理成绩后即可查看全服今日名次', cx, listY + 216);
      return;
    }

    const entries = this.core.getFilteredLeaderboard().slice(0, 7);
    if (entries.length === 0) {
      const pSprite = this.resources.getPizzaSprite(2);
      ctx.drawImage(pSprite.canvas, cx - 50, listY + 116, 100, 44);
      drawOutlinedText(
        ctx,
        '暂无成绩记录',
        cx,
        listY + 190,
        '800 16px system-ui, "PingFang SC", sans-serif',
        '#FDE68A',
        '#1A0A03',
        3,
      );
      ctx.font = '600 12px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = '#D6D3D1';
      ctx.textAlign = 'center';
      ctx.fillText('完成一局对应模式后成绩将自动上榜！', cx, listY + 220);
    } else {
      ctx.font = '800 11px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = '#F59E0B';
      ctx.textAlign = 'left';
      ctx.fillText('排名 / 模式', listX + 16, listY + 22);
      ctx.textAlign = 'right';
      ctx.fillText('高度 · 精准 · 总分', listX + listW - 16, listY + 22);

      entries.forEach((item, idx) => {
        const rowY = listY + 38 + idx * 51;
        roundRectPath(ctx, listX + 10, rowY, listW - 20, 44, 10);
        ctx.fillStyle = idx === 0 ? 'rgba(245, 158, 11, 0.18)' : 'rgba(255, 255, 255, 0.04)';
        ctx.fill();

        const rankColors = ['#FDE047', '#E2E8F0', '#FDBA74'];
        ctx.font = '900 15px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = rankColors[idx] ?? '#94A3B8';
        ctx.fillText(`#${idx + 1}`, listX + 20, rowY + 22);

        const maxModeW = listW - 196;
        drawFittedText(
          ctx,
          this.core.normalizeModeName(item.modeName, item.challengeCode),
          listX + 52,
          rowY + 15,
          maxModeW,
          '800 13px system-ui, "PingFang SC", sans-serif',
          '#FFFBEB',
          'left',
        );

        const codeLabel =
          item.challengeCode === 'CLASSIC'
            ? '经典模式'
            : item.challengeCode.startsWith('STAGE-')
              ? `第 ${item.challengeCode.slice(6)} 关`
              : item.challengeCode;
        drawFittedText(
          ctx,
          codeLabel,
          listX + 52,
          rowY + 31,
          maxModeW,
          '700 9.5px system-ui, "PingFang SC", sans-serif',
          '#FBBF24',
          'left',
        );

        ctx.textAlign = 'right';
        ctx.font = '700 11px system-ui, sans-serif';
        ctx.fillStyle = '#CBD5E1';
        ctx.fillText(`${item.height}层 · ${item.accuracyPct}%`, listX + listW - 86, rowY + 22);

        ctx.font = '900 16px system-ui, sans-serif';
        ctx.fillStyle = '#FDE047';
        ctx.fillText(String(item.score), listX + listW - 20, rowY + 22);
      });
    }

    if (!this.platform.cloudLeaderboardEnabled()) {
      ctx.textAlign = 'center';
      ctx.font = '700 11px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = '#94A3B8';
      const localNote =
        tab === 'STAGE'
          ? `本地战绩 · 我的进度 第 ${this.core.getStageProgressSummary().maxStage} 关 / ★${this.core.getStageProgressSummary().totalStars}`
          : '本地战绩 · 云端榜未开通';
      ctx.fillText(localNote, cx, listY + listH - 26);
    }

    if (rank?.status === 'error') {
      this.ui.drawButton(ctx, {
        id: 'cloud_retry',
        rect: { x: cx - 72, y: listY + listH - 40, w: 144, h: 30 },
        label: loading ? '正在同步…' : '云端同步失败 · 重试',
        bgTop: '#FB923C',
        bgBottom: '#EA580C',
        lipColor: '#9A3412',
        fontSize: 11,
        radius: 10,
        onClick: () => {
          this.platform.playSound('click');
          void this.core.refreshCloudRank(tab);
        },
      });
    } else if (loading) {
      ctx.textAlign = 'center';
      ctx.font = '600 11px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = '#94A3B8';
      ctx.fillText('正在同步全服榜…', cx, listY + listH - 20);
    }
  }

  /** 主线折叠道具抽屉：单个「道具」按钮打开，避免横跨托盘。 */
  private drawStageBoosterDrawer(ctx: CanvasRenderingContext2D): void {
    const w = LOGICAL_WIDTH;
    const h = LOGICAL_HEIGHT;
    const cx = w / 2;
    this.ui.registerButton({
      id: 'stage_bag_blocker',
      rect: { x: 0, y: 0, w, h },
      label: '',
      bgTop: '',
      bgBottom: '',
      lipColor: '',
      onClick: () => {},
    });
    ctx.save();
    this.fillViewport(ctx, 'rgba(10, 5, 2, 0.78)');
    const mw = Math.min(330, w - 24);
    const mh = 392;
    const mx = cx - mw / 2;
    const my = Math.round((h - mh) / 2);
    roundRectPath(ctx, mx, my, mw, mh, 20);
    ctx.fillStyle = 'rgba(34, 14, 6, 0.97)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.72)';
    ctx.stroke();

    drawOutlinedText(ctx, '本局道具', cx, my + 32, '900 19px system-ui, "PingFang SC", sans-serif', '#FDE047', '#3B1A08', 4);
    drawFittedText(ctx, '每种最多 2 个 · 使用后本局不计排行榜分数', cx, my + 54, mw - 36, '700 9.5px system-ui, "PingFang SC", sans-serif', '#FDBA74', 'center');

    const defs: Array<{ type: BoosterType; title: string; color: string }> = [
      { type: 'shield', title: '稳塔护盾', color: '#22D3EE' },
      { type: 'honey', title: '双倍蜂蜜', color: '#FDE047' },
      { type: 'glaze', title: '糖霜环', color: '#FB923C' },
      { type: 'magnet', title: '精准磁吸', color: '#C084FC' },
    ];
    defs.forEach((item, idx) => {
      const ry = my + 70 + idx * 58;
      const rowX = mx + 14;
      const rowW = mw - 28;
      roundRectPath(ctx, rowX, ry, rowW, 48, 11);
      ctx.fillStyle = 'rgba(69, 26, 3, 0.92)';
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = item.color;
      ctx.stroke();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = '900 12px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = '#FFFBEB';
      ctx.fillText(item.title, rowX + 12, ry + 18);
      ctx.font = '800 10px system-ui, sans-serif';
      ctx.fillStyle = '#FDE047';
      ctx.fillText(`可用 ×${this.core.runBoosters[item.type]}`, rowX + 12, ry + 34);
      this.ui.drawButton(ctx, {
        id: `stage_bag_use_${item.type}`,
        rect: { x: rowX + rowW - 76, y: ry + 8, w: 66, h: 32 },
        label: '使用',
        bgTop: '#FB923C',
        bgBottom: '#EA580C',
        lipColor: '#9A3412',
        outlineColor: '#FEF3C7',
        textColor: '#FFFFFF',
        fontSize: 11,
        radius: 9,
        disabled: this.core.runBoosters[item.type] <= 0,
        onClick: () => {
          this.core.useRunBooster(item.type);
          this.core.closeStageBoosterDrawer();
        },
      });
    });

    const allFull =
      this.core.runBoosters.shield >= 2 &&
      this.core.runBoosters.honey >= 2 &&
      this.core.runBoosters.glaze >= 2 &&
      this.core.runBoosters.magnet >= 2;
    const bundleDisabled = this.core.runBoosterBundleClaim || allFull || this.core.isAdBusy;
    this.ui.drawButton(ctx, {
      id: 'stage_bag_bundle',
      rect: { x: mx + 18, y: my + 310, w: mw - 36, h: 36 },
      label: this.core.runBoosterBundleClaim
        ? '本局补给已用'
        : allFull
          ? '四种道具已带满'
          : '看广告补齐四种 +1',
      bgTop: bundleDisabled ? '#4B5563' : '#A78BFA',
      bgBottom: bundleDisabled ? '#374151' : '#7C3AED',
      lipColor: bundleDisabled ? '#1F2937' : '#4C1D95',
      outlineColor: bundleDisabled ? 'rgba(209, 213, 219, 0.35)' : '#EDE9FE',
      textColor: bundleDisabled ? '#D1D5DB' : '#FFFFFF',
      fontSize: 11.5,
      radius: 10,
      disabled: bundleDisabled,
      onClick: () => {
        void this.core.watchAdForBoosterBundle();
      },
    });
    this.ui.drawButton(ctx, {
      id: 'stage_bag_close',
      rect: { x: mx + 18, y: my + 352, w: mw - 36, h: 28 },
      label: '收起',
      bgTop: '#94A3B8',
      bgBottom: '#475569',
      lipColor: '#1E293B',
      fontSize: 11,
      radius: 9,
      onClick: () => {
        this.core.closeStageBoosterDrawer();
      },
    });
    ctx.restore();
  }

  /** 非闯关开局前的轻量补给面板：展示本局数量，一次广告补齐四种。 */
  private drawPreRunLoadout(ctx: CanvasRenderingContext2D): void {
    const w = LOGICAL_WIDTH;
    const h = LOGICAL_HEIGHT;
    const cx = w / 2;
    this.ui.registerButton({
      id: 'loadout_blocker',
      rect: { x: 0, y: 0, w, h },
      label: '',
      bgTop: '',
      bgBottom: '',
      lipColor: '',
      onClick: () => {},
    });

    ctx.save();
    this.fillViewport(ctx, 'rgba(10, 5, 2, 0.86)');
    const mx = 18;
    const my = 104;
    const mw = w - 36;
    const mh = 478;
    roundRectPath(ctx, mx, my, mw, mh, 20);
    ctx.fillStyle = '#2A1409';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.7)';
    ctx.stroke();

    drawOutlinedText(
      ctx,
      '本局补给',
      cx,
      my + 35,
      '900 21px system-ui, "PingFang SC", sans-serif',
      '#FDE047',
      '#3B1A08',
      4,
    );
    drawFittedText(
      ctx,
      '每日免费 1 个 · 每局每种最多带 2 个',
      cx,
      my + 58,
      mw - 36,
      '700 10.5px system-ui, "PingFang SC", sans-serif',
      '#FDE68A',
      'center',
    );

    const defs: Array<{ type: BoosterType; title: string; desc: string; color: string }> = [
      { type: 'shield', title: '稳塔护盾', desc: '8 秒防倾倒', color: '#22D3EE' },
      { type: 'honey', title: '双倍蜂蜜', desc: '5 次得分 ×2', color: '#FDE047' },
      { type: 'glaze', title: '糖霜环', desc: '连续 3 次高分', color: '#FB923C' },
      { type: 'magnet', title: '精准磁吸', desc: '3 次吸附 · 首投 Perfect', color: '#C084FC' },
    ];
    const rowX = mx + 14;
    const rowW = mw - 28;
    defs.forEach((item, idx) => {
      const ry = my + 78 + idx * 72;
      roundRectPath(ctx, rowX, ry, rowW, 62, 12);
      ctx.fillStyle = 'rgba(69, 26, 3, 0.9)';
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = item.color;
      ctx.stroke();
      ctx.font = '900 13px system-ui, "PingFang SC", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#FFFBEB';
      ctx.fillText(item.title, rowX + 14, ry + 21);
      ctx.font = '700 9.5px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = '#D6D3D1';
      ctx.fillText(item.desc, rowX + 14, ry + 42);
      const count = this.core.runBoosters[item.type];
      ctx.font = '900 12px system-ui, sans-serif';
      ctx.fillStyle = '#FDE047';
      ctx.textAlign = 'right';
      ctx.fillText(`${count}/2`, rowX + rowW - 104, ry + 31);

      ctx.textAlign = 'right';
      ctx.font = '900 12px system-ui, sans-serif';
      ctx.fillStyle = count >= 2 ? '#6EE7B7' : '#FDE047';
      ctx.fillText(`${count}/2`, rowX + rowW - 14, ry + 31);
    });

    const allFull =
      this.core.runBoosters.shield >= 2 &&
      this.core.runBoosters.honey >= 2 &&
      this.core.runBoosters.glaze >= 2 &&
      this.core.runBoosters.magnet >= 2;
    const bundleDisabled = this.core.runBoosterBundleClaim || allFull || this.core.isAdBusy;
    const actionX = mx + 20;
    const actionY = my + mh - 60;
    const actionW = mw - 40;
    const adW = 110;
    const gapW = 10;
    this.ui.drawButton(ctx, {
      id: 'loadout_bundle_ad',
      rect: { x: actionX, y: actionY, w: adW, h: 44 },
      label: this.core.runBoosterBundleClaim ? '已补' : allFull ? '已满' : '补道具',
      bgTop: bundleDisabled ? '#4B5563' : '#A78BFA',
      bgBottom: bundleDisabled ? '#374151' : '#7C3AED',
      lipColor: bundleDisabled ? '#1F2937' : '#4C1D95',
      outlineColor: bundleDisabled ? 'rgba(209, 213, 219, 0.35)' : '#EDE9FE',
      textColor: bundleDisabled ? '#D1D5DB' : '#FFFFFF',
      fontSize: 12,
      radius: 12,
      disabled: bundleDisabled,
      onClick: () => {
        void this.core.watchAdForBoosterBundle();
      },
    });
    this.ui.drawButton(ctx, {
      id: 'loadout_start',
      rect: { x: actionX + adW + gapW, y: actionY, w: actionW - adW - gapW, h: 44 },
      label: '开始本局挑战',
      bgTop: '#FB923C',
      bgBottom: '#EA580C',
      lipColor: '#9A3412',
      outlineColor: '#FEF3C7',
      textColor: '#FFFFFF',
      fontSize: 14,
      radius: 14,
      onClick: () => {
        this.core.confirmPreRunLoadout();
      },
    });
    ctx.restore();
  }

  private drawGameOverModal(ctx: CanvasRenderingContext2D): void {
    const w = LOGICAL_WIDTH;
    const h = LOGICAL_HEIGHT;
    const cx = w / 2;

    this.ui.registerButton({
      id: 'go_blocker',
      rect: { x: 0, y: 0, w, h },
      label: '',
      bgTop: '',
      bgBottom: '',
      lipColor: '',
      onClick: () => {},
    });

    const canRevive = !this.core.revivedThisRun && this.core.stack.length >= 1;
    const verdict = this.core.getChallengeVerdict();
    // W1 留存改造：结算卡底部提示条（首日预告 / 今日怪物理工坊引导），共用同一位置、互斥显示，仅占 16px 额外高度。
    const bottomTip = this.core.getResultBottomTip();
    const extraHeight = (canRevive ? 52 : 0) + (verdict ? 44 : 0) + (bottomTip ? 16 : 0);

    ctx.save();
    this.fillViewport(ctx, 'rgba(15, 8, 4, 0.74)');

    const mw = 318;
    const mh = 340 + extraHeight;
    const mx = cx - mw / 2;
    const my = Math.max(66, Math.round((h - mh) / 2));

    roundRectPath(ctx, mx, my, mw, mh, 24);
    ctx.fillStyle = 'rgba(34, 14, 6, 0.9)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.78)';
    ctx.stroke();

    roundRectPath(ctx, cx - 92, my - 15, 184, 30, 15);
    ctx.fillStyle = '#D97706';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#FEF3C7';
    ctx.stroke();

    ctx.font = '900 12px system-ui, "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#FFFBEB';
    ctx.fillText(this.core.activeStage ? `第 ${this.core.activeStage.id} 关 · 披萨塔倒塌` : '本局结算', cx, my);

    ctx.font = '800 11px system-ui, "PingFang SC", sans-serif';
    ctx.fillStyle = '#FDE68A';
    ctx.fillText('最终得分', cx, my + 34);

    drawOutlinedText(
      ctx,
      String(this.core.score),
      cx,
      my + 70,
      '900 44px system-ui, sans-serif',
      '#FFFFFF',
      '#1A0A03',
      5,
    );

    if (this.core.runScoreTainted) {
      roundRectPath(ctx, cx - 31, my + 90, 62, 16, 8);
      ctx.fillStyle = 'rgba(251, 191, 36, 0.18)';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(253, 224, 71, 0.7)';
      ctx.stroke();
      ctx.font = '800 9px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = '#FDE047';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('已用道具', cx, my + 98);
    }

    const isNewBest = this.core.score > 0 && this.core.score >= this.core.bestScore;
    let summaryText = isNewBest ? '★ 刷新个人最高分! ★' : `${this.core.activeModeName}`;
    let summaryColor = isNewBest ? '#FDE047' : '#FDBA74';
    if (this.core.dailyLabRun) {
      const rank = this.core.dailyLabRank;
      const total = this.core.dailyLabTotal;
      if (rank !== null && rank > 0 && total > 0) {
        // 百分位：排除自己，第一名恒为 100%，末名 0%
        const exceed =
          total <= 1
            ? 100
            : Math.max(0, Math.min(100, Math.round(((total - rank) / (total - 1)) * 100)));
        summaryText = `当前名次 #${rank} 已超过${exceed}%玩家`;
      } else if (rank !== null && rank > 0) {
        // 提交接口先返回名次，总人数随后到达；不要卡在“结算中”。
        summaryText = `当前名次 #${rank} · 正在统计今日人数`;
      } else {
        summaryText = '当前名次 · 结算中';
      }
      summaryColor = '#FDE047';
    }
    // 首局 near-miss 优先级最高：新用户第一眼要看到「差一点就成了」。
    if (this.core.isFirstRun && this.core.firstRunNearMissText) {
      summaryText = this.core.firstRunNearMissText;
      summaryColor = '#FDE047';
    }
    drawFittedText(
      ctx,
      summaryText,
      cx,
      this.core.runScoreTainted ? my + 114 : my + 106,
      mw - 28,
      '800 12px system-ui, "PingFang SC", sans-serif',
      summaryColor,
      'center',
    );

    const stats = [
      { label: '堆叠层数', val: `${this.core.stack.length}` },
      { label: '完美次数', val: `${this.core.perfectCount}` },
      { label: '最高连击', val: `${this.core.maxCombo}` },
    ];
    const statW = 86;
    const statGap = 9;
    const statStartX = cx - (statW * 3 + statGap * 2) / 2;
    stats.forEach((st, idx) => {
      const sx = statStartX + idx * (statW + statGap);
      const sy = my + 126;
      roundRectPath(ctx, sx, sy, statW, 60, 12);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = 'rgba(253, 224, 71, 0.25)';
      ctx.stroke();

      ctx.font = '800 10px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = '#FDBA74';
      ctx.fillText(st.label, sx + statW / 2, sy + 17);

      ctx.font = '900 20px system-ui, sans-serif';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(st.val, sx + statW / 2, sy + 41);
    });

    const target = this.core.challengeTarget;
    if (target && !verdict) {
      const isDailyTarget = this.core.activeModeName.startsWith('今日订单');
      ctx.font = '700 9.5px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = this.core.stack.length >= target.height ? '#6EE7B7' : '#FCA5A5';
      const recordLabel = isDailyTarget
        ? `订单目标 ${target.height} 层`
        : `${this.core.challengeOpponentAlias || '好友'} 的纪录 ${target.height} 层 / ${target.score} 分`;
      ctx.fillText(
        `${recordLabel} · 我 ${this.core.stack.length} 层 / ${this.core.score} 分`,
        cx,
        my + 198,
      );
    }
    if (verdict) {
      const bannerY = my + 186;
      const bannerH = 44;
      roundRectPath(ctx, mx + 14, bannerY, mw - 28, bannerH, 10);
      ctx.fillStyle =
        verdict.kind === 'win'
          ? 'rgba(16, 185, 129, 0.18)'
          : verdict.kind === 'lose'
            ? 'rgba(239, 68, 68, 0.16)'
            : 'rgba(253, 224, 71, 0.16)';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle =
        verdict.kind === 'win'
          ? '#6EE7B7'
          : verdict.kind === 'lose'
            ? '#FCA5A5'
            : '#FDE68A';
      ctx.stroke();
      const mainColor =
        verdict.kind === 'win' ? '#6EE7B7' : verdict.kind === 'lose' ? '#FCA5A5' : '#FDE68A';
      drawFittedText(
        ctx,
        verdict.headline,
        cx,
        bannerY + 17,
        mw - 48,
        '800 13px system-ui, "PingFang SC", sans-serif',
        mainColor,
        'center',
      );
      drawFittedText(
        ctx,
        verdict.detail,
        cx,
        bannerY + 33,
        mw - 48,
        '400 10px system-ui, "PingFang SC", sans-serif',
        '#FDE68A',
        'center',
      );
    }

    let btnY = my + 206 + (verdict ? 44 : 0);
    const halfBtnW = (mw - 58) / 2;
    const isLabTrial = this.core.isTestingLabChallenge;
    const isHotRun = this.core.isHotLabChallenge && !isLabTrial;
    // 分享复活入口已移除；复活只保留看广告，分享统一走成绩卡/回敬好友。
    if (canRevive) {
      this.ui.drawButton(ctx, {
        id: 'go_revive_ad',
        rect: { x: mx + 24, y: btnY, w: mw - 48, h: 46 },
        label: '看广告复活',
        prefixIcon: 'video',
        bgTop: '#22D3EE',
        bgBottom: '#0891B2',
        lipColor: '#164E63',
        outlineColor: '#CFFAFE',
        fontSize: 15,
        radius: 23,
        onClick: () => {
          this.platform.playSound('click');
          void this.core.reviveWithAd();
        },
      });
      btnY += 52;
    }

    this.ui.drawButton(ctx, {
      id: 'go_retry',
      rect: { x: mx + 24, y: btnY, w: mw - 48, h: 46 },
      label: '再来一局',
      bgTop: '#FB923C',
      bgBottom: '#EA580C',
      lipColor: '#9A3412',
      outlineColor: '#FEF3C7',
      fontSize: 16,
      radius: 23,
      onClick: () => {
        this.platform.playSound('click');
        void this.core.retryWithTransitionAd();
      },
    });
    btnY += 52;

    // 功能行左键：三条结算分支各不相同，严格分别绘制，不共用/不同步。
    // 独家配方 →「回独家配方」；厨艺大赛 →「回厨艺大赛」；普通结算 →「返回主页」。
    const leftBtn = isLabTrial
      ? { id: 'go_lab_editor', label: '回独家配方', top: '#34D399', bottom: '#059669', lip: '#064E3B', outline: '#D1FAE5', fn: () => this.core.returnToLabEditor() }
      : isHotRun
        ? { id: 'go_lab_codes', label: '回厨艺大赛', top: '#A78BFA', bottom: '#7C3AED', lip: '#4C1D95', outline: '#EDE9FE', fn: () => this.core.returnToLabCodes() }
        : { id: 'go_home', label: '返回主页', top: '#94A3B8', bottom: '#475569', lip: '#1E293B', outline: '', fn: () => this.core.returnToTitle() };
    this.ui.drawButton(ctx, {
      id: leftBtn.id,
      rect: { x: mx + 24, y: btnY, w: halfBtnW, h: 44 },
      label: leftBtn.label,
      bgTop: leftBtn.top,
      bgBottom: leftBtn.bottom,
      lipColor: leftBtn.lip,
      outlineColor: leftBtn.outline,
      fontSize: 13,
      radius: 12,
      onClick: () => {
        this.platform.playSound('click');
        leftBtn.fn();
      },
    });

    const isChallengeResult =
      Boolean(this.core.challengeTarget) && !this.core.activeModeName.startsWith('今日订单');
    this.ui.drawButton(ctx, {
      id: 'go_share_card',
      rect: { x: mx + 34 + halfBtnW, y: btnY, w: halfBtnW, h: 44 },
      label: isChallengeResult ? '回敬好友' : '晒成绩卡',
      bgTop: '#A78BFA',
      bgBottom: '#7C3AED',
      lipColor: '#4C1D95',
      outlineColor: '#EDE9FE',
      fontSize: 14,
      radius: 12,
      onClick: () => {
        this.platform.playSound('click');
        if (isChallengeResult) {
          const code = this.core.getShareCardCode();
          const myHeight = this.core.stack.length || undefined;
          const myScore = this.core.score || undefined;
          this.core.trackEvent('share_click', { channel: 'rematch' });
          void this.platform
            .shareChallenge(
              code,
              myHeight,
              myScore,
              this.core.playerAlias,
              this.core.challengeTarget?.height || undefined,
              'emotion',
            )
            .then((ok) => {
              const copy = this.platform.lastShareCopy;
              this.core.trackEvent('share_result', {
                channel: 'rematch',
                ok: ok ? 1 : 0,
                copy_id: copy?.id ?? '',
                copy_type: copy?.type ?? '',
              });
              this.core.showToast(
                ok ? '已回敬好友，等 TA 来应战！' : `挑战码 ${code}，截图发给好友`,
              );
            });
        } else {
          this.core.openScoreCard();
        }
      },
    });
    btnY += 52;

    if (bottomTip) {
      const tipH = 40;
      const tipY = my + mh - tipH - 8;
      roundRectPath(ctx, mx + 24, tipY, mw - 48, tipH, 10);
      ctx.fillStyle = 'rgba(253, 224, 71, 0.09)';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(253, 224, 71, 0.4)';
      ctx.stroke();
      const tipLines = this.core.getResultBottomTipLines();
      drawFittedText(
        ctx,
        tipLines[0],
        cx,
        tipY + 15,
        mw - 64,
        '800 12px system-ui, "PingFang SC", sans-serif',
        '#FDE047',
        'center',
      );
      drawFittedText(
        ctx,
        tipLines[1],
        cx,
        tipY + 30,
        mw - 64,
        '600 10px system-ui, "PingFang SC", sans-serif',
        '#FCD34D',
        'center',
      );
      // 作者引导条可点：进工坊 → 挑战码广场，看这位主厨的其他作品。
      if (bottomTip === 'lab_author') {
        this.ui.registerButton({
          id: 'go_lab_author',
          rect: { x: mx + 24, y: tipY, w: mw - 48, h: tipH },
          label: '',
          bgTop: '',
          bgBottom: '',
          lipColor: '',
          onClick: () => {
            this.platform.playSound('click');
            this.core.trackEvent('lab_author_tip_click', {
              code: this.core.activeLabEntry?.code ?? '',
              alias: this.core.activeLabEntry?.alias ?? '',
            });
            this.core.returnToLabCodes();
          },
        });
      }
    }

    ctx.restore();
  }

  private buildScoreCardData(): ScoreCardData {
    const activeTitle = this.core.getActiveTitle();
    return {
      score: this.core.score,
      height: this.core.stack.length,
      maxCombo: this.core.maxCombo,
      accuracyPct: this.core.getAccuracyPct(),
      modeName: this.core.normalizeModeName(this.core.activeModeName, this.core.activeChallengeCode),
      isNewBest: this.core.score > 0 && this.core.score >= this.core.bestScore,
      bestScore: this.core.bestScore,
      alias: this.core.playerAlias,
      title: activeTitle.rewardDay > 0 ? activeTitle.name : undefined,
      titleColor: activeTitle.rewardDay > 0 ? activeTitle.color : undefined,
      challengeOutcome:
        this.core.challengeTarget && !this.core.activeModeName.startsWith('今日订单')
          ? this.core.getChallengeOutcome() ?? undefined
          : undefined,
      challengeTargetHeight: this.core.challengeTarget?.height,
      challengeOpponent:
        !this.core.activeModeName.startsWith('今日订单') && this.core.challengeOpponentAlias
          ? this.core.challengeOpponentAlias
          : undefined,
      stars: this.core.scoreCardReturnState === 'ROUND_SUMMARY' ? this.core.lastClearedStars : undefined,
      chefNumber: this.core.chefNumber,
      chefDays: this.core.getChefDays(),
      clearedStages: this.core.getClearedStageCount(),
      totalStages: CAMPAIGN_STAGES.length,
      unlockedFlavors: this.core.getUnlockedFlavorCount(),
      totalFlavors: PIZZA_FLAVORS.length,
      // 按对局来源携带模式码：无尽/闯关的好友进入无尽，趣味进入同参数挑战
      challengeCode: this.core.getShareCardCode(),
      // 主线闯关达到层数即通关，分享标题须用原始文案，不套情绪话术。
      isStageRun: this.core.activeStage !== null,
    };
  }

  private drawDailyChallengeModal(ctx: CanvasRenderingContext2D): void {
    const w = LOGICAL_WIDTH;
    const h = LOGICAL_HEIGHT;
    const cx = w / 2;

    this.ui.registerButton({
      id: 'dc_blocker',
      rect: { x: 0, y: 0, w, h },
      label: '',
      bgTop: '',
      bgBottom: '',
      lipColor: '',
      onClick: () => {},
    });

    ctx.save();
    this.fillViewport(ctx, 'rgba(12, 6, 3, 0.84)');

    const info = this.core.getTodayChallengeInfo();
    const claimed = this.core.dailyState.claimed;
    const mw = 342;
    const mh = claimed ? 246 : 306;
    const mx = cx - mw / 2;
    const my = Math.round((h - mh) / 2);

    roundRectPath(ctx, mx, my, mw, mh, 24);
    ctx.fillStyle = 'rgba(34, 14, 6, 0.94)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = claimed ? 'rgba(52, 211, 153, 0.72)' : 'rgba(216, 180, 254, 0.72)';
    ctx.stroke();

    roundRectPath(ctx, cx - 56, my - 15, 112, 30, 15);
    ctx.fillStyle = claimed ? '#059669' : '#7C3AED';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = claimed ? '#D1FAE5' : '#EDE9FE';
    ctx.stroke();

    ctx.font = '900 14px system-ui, "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText('今日订单', cx, my);

    const d = new Date();
    const dateStr = `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;

    const boxX = mx + 20;
    const boxY = my + 26;
    const boxW = mw - 40;
    const boxH = claimed ? 134 : 144;

    roundRectPath(ctx, boxX, boxY, boxW, boxH, 16);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = claimed ? '#34D399' : 'rgba(253, 224, 71, 0.35)';
    ctx.stroke();

    if (claimed) {
      drawIconLabel(ctx, {
        icon: 'check',
        text: `【${info.title}】 已完成`,
        x: boxX + 16,
        y: boxY + 26,
        font: '900 16px system-ui, "PingFang SC", sans-serif',
        textColor: '#34D399',
        iconColor: '#34D399',
        iconSize: 13,
        gap: 6,
        align: 'left',
        maxWidth: boxW - 32,
      });

      ctx.textAlign = 'left';
      ctx.font = '700 12px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = '#E2E8F0';
      ctx.fillText(`特色规则：${info.tag}`, boxX + 16, boxY + 52);
      ctx.fillText(`目标高度：达成 ${info.targetHeight} 层 (${dateStr})`, boxX + 16, boxY + 74);

      drawIconLabel(ctx, {
        icon: 'flame',
        text: `连续完成 ${this.core.dailyState.streakDays} 天 · ${this.core.lastOrderClaimWasFirst ? '首单护盾 ×2' : '随机道具'}已发往补给站`,
        x: boxX + boxW / 2,
        y: boxY + 108,
        font: '800 12px system-ui, "PingFang SC", sans-serif',
        textColor: '#FBBF24',
        iconColor: '#FB923C',
        iconSize: 12,
        gap: 5,
        align: 'center',
        maxWidth: boxW - 20,
      });

      const btnY = boxY + boxH + 16;
      this.ui.drawButton(ctx, {
        id: 'dc_back',
        rect: { x: mx + 20, y: btnY, w: mw - 40, h: 44 },
        label: '返回主页',
        bgTop: '#94A3B8',
        bgBottom: '#475569',
        lipColor: '#1E293B',
        fontSize: 14,
        radius: 16,
        onClick: () => {
          this.platform.playSound('click');
          this.core.closeDailyChallenge();
        },
      });
    } else {
      ctx.textAlign = 'left';
      ctx.font = '900 16px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = '#FDE047';
      ctx.fillText(`【${info.title}】`, boxX + 16, boxY + 26);

      ctx.font = '700 12px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = '#E2E8F0';
      ctx.fillText(`特色规则：${info.tag}`, boxX + 16, boxY + 52);
      ctx.fillText(`目标高度：达成 ${info.targetHeight} 层`, boxX + 16, boxY + 74);
      ctx.fillText(
        this.core.isFirstOrderPending()
          ? `每日奖励：首单通关获赠 2 个安全护盾`
          : `每日奖励：首通随机获赠 1 件道具`,
        boxX + 16,
        boxY + 96,
      );

      drawIconLabel(ctx, {
        icon: 'gift',
        text: this.core.isFirstOrderPending()
          ? '首单通关送 2 个安全护盾，之后每天随机送道具'
          : '今日首通可随机获得一个免费补给道具',
        x: boxX + boxW / 2,
        y: boxY + 124,
        font: '800 12px system-ui, "PingFang SC", sans-serif',
        textColor: '#FBBF24',
        iconColor: '#FDE047',
        iconSize: 12,
        gap: 5,
        align: 'center',
        maxWidth: boxW - 20,
      });

      const btnY = boxY + boxH + 16;
      this.ui.drawButton(ctx, {
        id: 'dc_start',
        rect: { x: mx + 20, y: btnY, w: mw - 40, h: 44 },
        label: '开始今日挑战订单',
        prefixIcon: 'play',
        bgTop: '#8B5CF6',
        bgBottom: '#6D28D9',
        lipColor: '#4C1D95',
        outlineColor: '#EDE9FE',
        fontSize: 15,
        radius: 20,
        onClick: () => {
          this.platform.playSound('click');
          this.core.startDailyChallenge();
        },
      });

      this.ui.drawButton(ctx, {
        id: 'dc_back',
        rect: { x: mx + 20, y: btnY + 52, w: mw - 40, h: 40 },
        label: '返回主页',
        bgTop: '#94A3B8',
        bgBottom: '#475569',
        lipColor: '#1E293B',
        fontSize: 14,
        radius: 12,
        onClick: () => {
          this.platform.playSound('click');
          this.core.closeDailyChallenge();
        },
      });
    }

    ctx.restore();
  }

  /** 每日披萨签到弹窗：展示 7 天签到进度、卡片内补签与奖励领取。 */
  private drawSigninModal(ctx: CanvasRenderingContext2D): void {
    const w = LOGICAL_WIDTH;
    const h = LOGICAL_HEIGHT;
    const cx = w / 2;
    this.ui.registerButton({
      id: 'signin_blocker',
      rect: { x: 0, y: 0, w, h },
      label: '',
      bgTop: '',
      bgBottom: '',
      lipColor: '',
      onClick: () => {},
    });
    ctx.save();
    this.fillViewport(ctx, 'rgba(12, 6, 3, 0.75)');

    const cal = this.core.getSigninCalendarView();
    const claimed = !cal.canClaimToday;

    const cardW = 324;
    const cardH = 448;
    const cardX = Math.round(cx - cardW / 2);
    const cardY = Math.round((h - cardH) / 2);

    ctx.fillStyle = '#FFFDF5';
    ctx.strokeStyle = '#D97706';
    ctx.lineWidth = 3;
    roundRectPath(ctx, cardX, cardY, cardW, cardH, 20);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#78350F';
    ctx.font = '900 18px system-ui, "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('每日披萨签到', cx, cardY + 30);

    const subText =
      cal.makeupDay !== null && cal.brokenStreak > 0 && !claimed
        ? `连续签到：${cal.brokenStreak} 天（昨日漏签可补）· 累计：${this.core.signinState.totalSignins} 天`
        : `连续签到：${this.core.signinState.streakDays} 天 · 累计：${this.core.signinState.totalSignins} 天`;
    drawFittedText(
      ctx,
      subText,
      cx,
      cardY + 56,
      cardW - 32,
      '700 12px system-ui, "PingFang SC", sans-serif',
      '#92400E',
      'center',
    );

    const startX = cardX + 16;
    const startY = cardY + 76;
    const colW = 92;
    const colGap = 8;
    const rowH = 82;
    const rowGap = 8;
    const gridW = colW * 3 + colGap * 2; // 292

    cal.days.forEach((d, idx) => {
      const isDay7 = d.day === 7;
      const x = isDay7 ? startX : startX + (idx % 3) * (colW + colGap);
      const y = isDay7 ? startY + 2 * (rowH + rowGap) : startY + Math.floor(idx / 3) * (rowH + rowGap);
      const cellW = isDay7 ? gridW : colW;
      const cellH = isDay7 ? 66 : rowH;

      const isChecked = d.status === 'checked';
      const isMakeup = d.status === 'makeup';
      const isToday = d.status === 'today';
      const isMissed = d.status === 'missed';

      ctx.fillStyle = isChecked
        ? '#FEF3C7'
        : isMakeup
          ? '#F5F3FF'
          : isToday
            ? '#FFFBEB'
            : '#F3F4F6';
      ctx.strokeStyle = isMakeup
        ? '#7C3AED'
        : isToday
          ? '#D97706'
          : isChecked
            ? '#F59E0B'
            : '#E5E7EB';
      ctx.lineWidth = isMakeup || isToday ? 2 : isChecked ? 1.5 : 1;
      roundRectPath(ctx, x, y, cellW, cellH, 12);
      ctx.fill();
      ctx.stroke();

      if (isToday) {
        this.ui.registerButton({
          id: 'signin_today_card',
          rect: { x, y, w: cellW, h: cellH },
          label: '',
          bgTop: '',
          bgBottom: '',
          lipColor: '',
          onClick: () => {
            this.platform.playSound('click');
            this.core.claimSigninReward();
          },
        });
      } else if (isMakeup) {
        this.ui.registerButton({
          id: 'signin_makeup_card',
          rect: { x, y, w: cellW, h: cellH },
          label: '',
          bgTop: '',
          bgBottom: '',
          lipColor: '',
          disabled: this.core.isAdBusy,
          onClick: () => {
            this.platform.playSound('click');
            void this.core.makeupSigninWithAd();
          },
        });
      }

      if (isDay7) {
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = isMakeup ? '#5B21B6' : isChecked || isToday ? '#78350F' : '#4B5563';
        ctx.font = '900 13px system-ui, "PingFang SC", sans-serif';
        ctx.fillText('第 7 天 · 满签大奖', x + 14, y + 22);

        ctx.fillStyle = isMakeup ? '#7C3AED' : '#92400E';
        ctx.font = '700 11.5px system-ui, "PingFang SC", sans-serif';
        ctx.fillText(`${d.label}（专属高光头衔）`, x + 14, y + 45);

        if (isChecked) {
          roundRectPath(ctx, x + cellW - 76, y + 20, 62, 26, 13);
          ctx.fillStyle = '#D1FAE5';
          ctx.fill();
          drawIconLabel(ctx, {
            icon: 'check',
            text: '已领',
            x: x + cellW - 45,
            y: y + 33,
            font: '900 11.5px system-ui, "PingFang SC", sans-serif',
            textColor: '#059669',
            iconColor: '#059669',
            iconSize: 10.5,
            gap: 3.5,
            align: 'center',
          });
        } else if (isMakeup) {
          this.ui.drawButton(ctx, {
            id: 'signin_makeup',
            rect: { x: x + cellW - 92, y: y + 17, w: 78, h: 32 },
            label: '补签',
            prefixIcon: 'video',
            bgTop: '#8B5CF6',
            bgBottom: '#6D28D9',
            lipColor: '#4C1D95',
            outlineColor: '#EDE9FE',
            textColor: '#FFFFFF',
            fontSize: 12,
            radius: 10,
            disabled: this.core.isAdBusy,
            onClick: () => {
              this.platform.playSound('click');
              void this.core.makeupSigninWithAd();
            },
          });
        } else if (isToday) {
          roundRectPath(ctx, x + cellW - 84, y + 20, 70, 26, 13);
          ctx.fillStyle = '#FDE68A';
          ctx.fill();
          ctx.fillStyle = '#92400E';
          ctx.font = '900 11.5px system-ui, "PingFang SC", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('今日可签', x + cellW - 49, y + 33);
        } else {
          ctx.fillStyle = '#9CA3AF';
          ctx.font = '700 11px system-ui, "PingFang SC", sans-serif';
          ctx.textAlign = 'right';
          ctx.fillText(isMissed ? '已漏签' : '连签解锁', x + cellW - 14, y + 33);
        }
        return;
      }

      // 第 1 ~ 6 天卡片
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = isMakeup
        ? '#5B21B6'
        : isChecked || isToday
          ? '#78350F'
          : isMissed
            ? '#6B7280'
            : '#4B5563';
      ctx.font = '900 12px system-ui, "PingFang SC", sans-serif';
      ctx.fillText(`第 ${d.day} 天`, x + cellW / 2, isMakeup || isToday ? y + 16 : y + 19);

      ctx.fillStyle = isMakeup ? '#7C3AED' : isMissed ? '#9CA3AF' : '#92400E';
      ctx.font = '700 11px system-ui, "PingFang SC", sans-serif';
      ctx.fillText(d.label, x + cellW / 2, isMakeup || isToday ? y + 36 : y + 41);

      if (isChecked) {
        drawIconLabel(ctx, {
          icon: 'check',
          text: '已领',
          x: x + cellW / 2,
          y: y + 63,
          font: '900 11.5px system-ui, "PingFang SC", sans-serif',
          textColor: '#059669',
          iconColor: '#059669',
          iconSize: 10.5,
          gap: 3.5,
          align: 'center',
        });
      } else if (isMakeup) {
        this.ui.drawButton(ctx, {
          id: 'signin_makeup',
          rect: { x: x + 7, y: y + 50, w: cellW - 14, h: 25 },
          label: '补签',
          prefixIcon: 'video',
          bgTop: '#8B5CF6',
          bgBottom: '#6D28D9',
          lipColor: '#4C1D95',
          outlineColor: '#EDE9FE',
          textColor: '#FFFFFF',
          fontSize: 11,
          radius: 8,
          disabled: this.core.isAdBusy,
          onClick: () => {
            this.platform.playSound('click');
            void this.core.makeupSigninWithAd();
          },
        });
      } else if (isToday) {
        roundRectPath(ctx, x + 12, y + 53, cellW - 24, 20, 10);
        ctx.fillStyle = '#FDE68A';
        ctx.fill();
        ctx.fillStyle = '#92400E';
        ctx.font = '900 10.5px system-ui, "PingFang SC", sans-serif';
        ctx.fillText('今日可签', x + cellW / 2, y + 63);
      } else if (isMissed) {
        ctx.fillStyle = '#9CA3AF';
        ctx.font = '700 10.5px system-ui, "PingFang SC", sans-serif';
        ctx.fillText('已漏签', x + cellW / 2, y + 63);
      }
    });

    // 当前称号说明栏：位于第 7 天卡片正下方 14px，彻底杜绝重叠
    const infoY = cardY + 336;
    roundRectPath(ctx, startX, infoY, gridW, 28, 14);
    ctx.fillStyle = '#FEF3C7';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(217, 119, 6, 0.35)';
    ctx.stroke();

    drawFittedText(
      ctx,
      `当前称号：${this.core.getActiveTitle().name} · 签到解锁外观/称号`,
      cx,
      infoY + 14,
      gridW - 20,
      '700 11px system-ui, "PingFang SC", sans-serif',
      '#92400E',
      'center',
    );

    const btnW = 138;
    const btnH = 44;
    const btnY = cardY + 382;

    this.ui.drawButton(ctx, {
      id: 'signin_close',
      rect: { x: startX, y: btnY, w: btnW, h: btnH },
      label: '关闭',
      bgTop: '#94A3B8',
      bgBottom: '#475569',
      lipColor: '#1E293B',
      textColor: '#FFFFFF',
      fontSize: 14,
      radius: 12,
      onClick: () => {
        this.platform.playSound('click');
        this.core.closeSigninModal();
      },
    });

    this.ui.drawButton(ctx, {
      id: 'signin_claim',
      rect: { x: startX + gridW - btnW, y: btnY, w: btnW, h: btnH },
      label: claimed ? '今日已签' : '立即签到',
      bgTop: claimed ? '#9CA3AF' : '#F59E0B',
      bgBottom: claimed ? '#6B7280' : '#D97706',
      lipColor: claimed ? '#4B5563' : '#78350F',
      textColor: '#FFFFFF',
      fontSize: 14,
      radius: 12,
      onClick: () => {
        this.platform.playSound('click');
        if (!claimed) {
          this.core.claimSigninReward();
        }
      },
    });

    ctx.restore();
  }

  /** 我的战绩预览界面：实时渲染 5:4 主厨战绩卡，支持晒成绩卡或返回结算。 */
  private drawScoreCardModal(ctx: CanvasRenderingContext2D): void {
    const w = LOGICAL_WIDTH;
    const h = LOGICAL_HEIGHT;
    const cx = w / 2;

    this.ui.registerButton({
      id: 'sc_blocker',
      rect: { x: 0, y: 0, w, h },
      label: '',
      bgTop: '',
      bgBottom: '',
      lipColor: '',
      onClick: () => {},
    });

    ctx.save();
    this.fillViewport(ctx, 'rgba(12, 6, 3, 0.84)');

    const mw = 342;
    const mh = 414;
    const mx = cx - mw / 2;
    const my = Math.max(72, Math.round((h - mh) / 2));

    roundRectPath(ctx, mx, my, mw, mh, 24);
    ctx.fillStyle = 'rgba(34, 14, 6, 0.94)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(196, 181, 253, 0.72)';
    ctx.stroke();

    roundRectPath(ctx, cx - 76, my - 15, 152, 30, 15);
    ctx.fillStyle = '#7C3AED';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#EDE9FE';
    ctx.stroke();

    ctx.font = '900 13px system-ui, "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText('我的战绩', cx, my);

    const cardData = this.buildScoreCardData();
    const previewW = 314;
    const previewH = Math.round((previewW * 4) / 5); // 251px (严格 5:4)
    const previewX = cx - previewW / 2;
    const previewY = my + 26;

    ctx.save();
    roundRectPath(ctx, previewX, previewY, previewW, previewH, 16);
    ctx.clip();
    ctx.translate(previewX, previewY);
    ctx.scale(previewW / 500, previewH / 400);
    drawScoreCardGraphic(ctx, 500, 400, cardData);
    ctx.restore();

    roundRectPath(ctx, previewX, previewY, previewW, previewH, 16);
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.72)';
    ctx.stroke();

    const btnY = previewY + previewH + 18;
    this.ui.drawButton(ctx, {
      id: 'sc_share_now',
      rect: { x: mx + 20, y: btnY, w: mw - 40, h: 48 },
      label: '晒成绩卡',
      bgTop: '#A78BFA',
      bgBottom: '#7C3AED',
      lipColor: '#4C1D95',
      outlineColor: '#EDE9FE',
      fontSize: 15,
      radius: 24,
      onClick: () => {
        this.platform.playSound('click');
        this.shareScoreCard(cardData);
      },
    });

    this.ui.drawButton(ctx, {
      id: 'sc_back',
      rect: { x: mx + 20, y: btnY + 58, w: mw - 40, h: 42 },
      label: '返回结算',
      bgTop: '#94A3B8',
      bgBottom: '#475569',
      lipColor: '#1E293B',
      fontSize: 14,
      radius: 12,
      onClick: () => {
        this.platform.playSound('click');
        this.core.closeScoreCard();
      },
    });

    ctx.restore();
  }

  /** 成长手记与章节纪念卡：支持详情卡片与手记列表两种视图（全部字体 >= 12px）。 */
  private drawChapterStoryScreen(ctx: CanvasRenderingContext2D): void {
    const w = LOGICAL_WIDTH;
    const h = LOGICAL_HEIGHT;
    const cx = w / 2;

    const entrance =
      this.core.chapterStoryView.mode === 'detail'
        ? this.core.getChapterStoryEntrance()
        : {
            source: 'list' as const,
            progress: 1,
            scale: 1,
            offsetY: 0,
            alpha: 1,
            glowAlpha: 0,
            curtainAlpha: 0.86,
            preludeAlpha: 0,
            preludeScale: 1,
            ringProgress: 1,
          };

    this.ui.registerButton({
      id: 'story_blocker',
      rect: { x: 0, y: 0, w, h },
      label: '',
      bgTop: '',
      bgBottom: '',
      lipColor: '',
      onClick: () => {
        if (
          this.core.chapterStoryView.mode === 'detail' &&
          entrance.source === 'list' &&
          entrance.progress < 0.35
        ) {
          this.core.storyCardAnimTimer = this.core.storyListOpeningDuration * 0.36;
        }
      },
    });

    ctx.save();
    this.fillViewport(ctx, `rgba(10, 5, 2, ${entrance.curtainAlpha.toFixed(3)})`);

    if (this.core.chapterStoryView.mode === 'detail') {
      const story = this.core.getChapterStory(this.core.chapterStoryView.index);
      const mw = 320;
      const bodyFont = '600 13px system-ui, "PingFang SC", sans-serif';
      const bodyMaxW = mw - 64;
      const lineHeight = 22;

      ctx.save();
      ctx.font = bodyFont;
      const paraLines = story.body.map((p) => wrapTextLines(ctx, p, bodyMaxW, 8));
      ctx.restore();

      const totalLines = paraLines.reduce((acc, lines) => acc + lines.length, 0);
      const paraGap = paraLines.length > 1 ? 10 : 0;
      const boxH = Math.max(96, 18 + totalLines * lineHeight + paraGap + 14);
      const mh = Math.min(520, 140 + boxH + 18 + 46 + 38);
      const mx = cx - mw / 2;
      const my = Math.max(70, Math.round((h - mh) / 2));
      const cardCenterY = my + mh / 2;

      // 从“手记”列表打开时绘制全屏沉浸式开场光影与章节序幕
      if (entrance.source === 'list') {
        const veilR = 90 + entrance.ringProgress * 320;
        const veilGrad = ctx.createRadialGradient(cx, h * 0.48, 12, cx, h * 0.48, veilR);
        const veilAlpha = (1 - entrance.progress * 0.65) * 0.24;
        veilGrad.addColorStop(0, `rgba(253, 224, 71, ${veilAlpha.toFixed(3)})`);
        veilGrad.addColorStop(0.5, `rgba(234, 88, 12, ${(veilAlpha * 0.45).toFixed(3)})`);
        veilGrad.addColorStop(1, 'rgba(10, 5, 2, 0)');
        ctx.fillStyle = veilGrad;
        ctx.beginPath();
        ctx.arc(cx, h * 0.48, veilR, 0, Math.PI * 2);
        ctx.fill();

        if (entrance.ringProgress < 0.98) {
          const ringR = 24 + Math.pow(entrance.ringProgress, 0.72) * 280;
          const ringAlpha = (1 - entrance.ringProgress) * 0.48;
          ctx.save();
          ctx.beginPath();
          ctx.arc(cx, h * 0.48, ringR, 0, Math.PI * 2);
          ctx.lineWidth = 2.4 * (1 - entrance.ringProgress * 0.6);
          ctx.strokeStyle = `rgba(253, 224, 71, ${ringAlpha.toFixed(3)})`;
          ctx.stroke();
          ctx.restore();
        }

        // 柔和星尘微粒：确定性位置随开场缓缓飘升并淡出
        const moteOpacity = entrance.progress < 0.96 ? (1 - entrance.progress * 0.75) * 0.55 : 0;
        if (moteOpacity > 0.02) {
          ctx.save();
          for (let i = 0; i < 10; i++) {
            const seed = (story.index + 1) * 37 + i * 73;
            const px = 32 + ((seed * 53) % (w - 64));
            const basePy = 90 + ((seed * 89) % (h - 180));
            const py = basePy - entrance.progress * (22 + (i % 3) * 10);
            const r = 1.6 + (i % 3) * 0.8;
            const twinkle = 0.55 + 0.45 * Math.sin(entrance.progress * Math.PI * 3 + i);
            ctx.fillStyle = `rgba(254, 240, 138, ${(moteOpacity * twinkle).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(px, py, r, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }

        if (entrance.preludeAlpha > 0.01) {
          ctx.save();
          ctx.globalAlpha = entrance.preludeAlpha;
          ctx.translate(cx, h * 0.47);
          ctx.scale(entrance.preludeScale, entrance.preludeScale);

          const lineHalf = 36 + entrance.ringProgress * 84;
          ctx.strokeStyle = 'rgba(253, 224, 71, 0.55)';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(-lineHalf, -28);
          ctx.lineTo(lineHalf, -28);
          ctx.moveTo(-lineHalf, 32);
          ctx.lineTo(lineHalf, 32);
          ctx.stroke();

          ctx.font = '800 12px system-ui, "PingFang SC", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#FDBA74';
          ctx.fillText('主厨成长手记 · 记忆启封', 0, -44);

          drawOutlinedText(
            ctx,
            story.title,
            0,
            0,
            '900 20px system-ui, "PingFang SC", sans-serif',
            '#FDE047',
            '#3B1A08',
            4,
          );

          ctx.font = '700 13px system-ui, "PingFang SC", sans-serif';
          ctx.fillStyle = '#FEF3C7';
          ctx.fillText(`称号 · ${story.stageTitle}`, 0, 50);
          ctx.restore();
        }
      }

      if (entrance.alpha > 0.01) {
        // 焦点光晕：随卡片入场柔和点亮，形成视觉焦点
        if (entrance.glowAlpha > 0.01) {
          const glowR = 230 * (0.9 + 0.1 * entrance.scale);
          const glowGrad = ctx.createRadialGradient(
            cx,
            cardCenterY + entrance.offsetY,
            24,
            cx,
            cardCenterY + entrance.offsetY,
            glowR,
          );
          glowGrad.addColorStop(0, `rgba(253, 224, 71, ${entrance.glowAlpha.toFixed(3)})`);
          glowGrad.addColorStop(0.55, `rgba(251, 146, 60, ${(entrance.glowAlpha * 0.45).toFixed(3)})`);
          glowGrad.addColorStop(1, 'rgba(251, 146, 60, 0)');
          ctx.fillStyle = glowGrad;
          ctx.beginPath();
          ctx.arc(cx, cardCenterY + entrance.offsetY, glowR, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.save();
        ctx.globalAlpha = entrance.alpha;
        ctx.translate(cx, cardCenterY + entrance.offsetY);
        ctx.scale(entrance.scale, entrance.scale);
        ctx.translate(-cx, -cardCenterY);

        roundRectPath(ctx, mx, my, mw, mh, 24);
        ctx.fillStyle = 'rgba(34, 14, 6, 0.96)';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = 'rgba(253, 224, 71, 0.72)';
        ctx.stroke();

        // 顶部装饰丝带标签
        roundRectPath(ctx, cx - 64, my - 15, 128, 30, 15);
        ctx.fillStyle = '#D97706';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#FEF3C7';
        ctx.stroke();

        ctx.font = '900 13px system-ui, "PingFang SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText('章节纪念卡', cx, my);

        // 章节标题
        drawOutlinedText(
          ctx,
          story.title,
          cx,
          my + 44,
          '900 18px system-ui, "PingFang SC", sans-serif',
          '#FDE047',
          '#3B1A08',
          4,
        );

        // 称号徽章
        const badgeW = 166;
        const badgeH = 28;
        const badgeX = cx - badgeW / 2;
        const badgeY = my + 68;
        roundRectPath(ctx, badgeX, badgeY, badgeW, badgeH, 14);
        ctx.fillStyle = 'rgba(251, 146, 60, 0.22)';
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = 'rgba(253, 186, 116, 0.78)';
        ctx.stroke();

        drawFittedText(
          ctx,
          `称号 · ${story.stageTitle}`,
          cx,
          badgeY + badgeH / 2,
          badgeW - 18,
          '800 13px system-ui, "PingFang SC", sans-serif',
          '#FEF08A',
          'center',
        );

        // 分隔细线
        ctx.beginPath();
        ctx.moveTo(mx + 28, my + 114);
        ctx.lineTo(mx + mw - 28, my + 114);
        ctx.strokeStyle = 'rgba(253, 224, 71, 0.22)';
        ctx.lineWidth = 1;
        ctx.stroke();

        // 正文卡片区域
        const boxX = mx + 20;
        const boxY = my + 128;
        const boxW = mw - 40;
        roundRectPath(ctx, boxX, boxY, boxW, boxH, 16);
        ctx.fillStyle = 'rgba(255, 251, 235, 0.06)';
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = 'rgba(253, 224, 71, 0.28)';
        ctx.stroke();

        let textY = boxY + 22;
        ctx.font = bodyFont;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#FEF3C7';
        paraLines.forEach((lines, pIdx) => {
          lines.forEach((line) => {
            ctx.fillText(line, boxX + 12, textY);
            textY += lineHeight;
          });
          if (pIdx < paraLines.length - 1) textY += paraGap;
        });

        const btnY = boxY + boxH + 18;
        this.ui.drawButton(ctx, {
          id: 'story_continue',
          rect: { x: mx + 24, y: btnY, w: mw - 48, h: 46 },
          label: '继续',
          bgTop: '#FB923C',
          bgBottom: '#EA580C',
          lipColor: '#9A3412',
          outlineColor: '#FEF3C7',
          fontSize: 15,
          radius: 22,
          onClick: () => {
            this.platform.playSound('click');
            this.core.closeChapterStory();
          },
        });

        // 右下角进度 1/6（>= 12px）
        ctx.font = '800 12px system-ui, "PingFang SC", sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#FDBA74';
        ctx.fillText(`${story.index + 1}/6`, mx + mw - 20, my + mh - 16);
        ctx.restore();
      }
    } else {
      const mw = 338;
      const mh = 512;
      const mx = cx - mw / 2;
      const my = Math.max(60, Math.round((h - mh) / 2));

      roundRectPath(ctx, mx, my, mw, mh, 24);
      ctx.fillStyle = 'rgba(34, 14, 6, 0.96)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(253, 224, 71, 0.72)';
      ctx.stroke();

      roundRectPath(ctx, cx - 64, my - 15, 128, 30, 15);
      ctx.fillStyle = '#D97706';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#FEF3C7';
      ctx.stroke();

      ctx.font = '900 13px system-ui, "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText('成长手记', cx, my);

      ctx.font = '700 12px system-ui, "PingFang SC", sans-serif';
      ctx.fillStyle = '#FDBA74';
      ctx.fillText(`已收录 ${this.core.seenChapterStories.length} / 6 篇主厨记忆`, cx, my + 38);

      const rowX = mx + 18;
      const rowW = mw - 36;
      const rowH = 54;
      const rowGap = 8;
      const startY = my + 60;

      for (let idx = 0; idx < 6; idx++) {
        const ry = startY + idx * (rowH + rowGap);
        const unlocked = this.core.seenChapterStories.includes(idx);
        const story = this.core.getChapterStory(idx);
        const btnId = `story_list_row_${idx}`;

        this.ui.registerButton({
          id: btnId,
          rect: { x: rowX, y: ry, w: rowW, h: rowH },
          label: '',
          bgTop: '',
          bgBottom: '',
          lipColor: '',
          disabled: !unlocked,
          onClick: () => {
            this.platform.playSound('click');
            this.core.openChapterStory(idx);
          },
        });

        const pressed = unlocked && this.ui.isPressed(btnId);
        const py = ry + (pressed ? 2 : 0);

        ctx.save();
        if (!unlocked) ctx.globalAlpha = 0.65;

        roundRectPath(ctx, rowX, py, rowW, rowH, 12);
        ctx.fillStyle = unlocked ? '#3B1A08' : '#261812';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = unlocked ? 'rgba(253, 224, 71, 0.56)' : '#57534E';
        ctx.stroke();

        if (unlocked) {
          drawFittedText(
            ctx,
            story.title,
            rowX + 14,
            py + 19,
            rowW - 86,
            '800 13px system-ui, "PingFang SC", sans-serif',
            '#FFFBEB',
            'left',
          );
          drawFittedText(
            ctx,
            `称号 · ${story.stageTitle}`,
            rowX + 14,
            py + 39,
            rowW - 86,
            '700 12px system-ui, "PingFang SC", sans-serif',
            '#FDE047',
            'left',
          );
          ctx.font = '800 12px system-ui, "PingFang SC", sans-serif';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#FDBA74';
          ctx.fillText('查看 ›', rowX + rowW - 14, py + rowH / 2);
        } else {
          drawFittedText(
            ctx,
            `第 ${idx + 1} 章`,
            rowX + 14,
            py + 19,
            110,
            '800 13px system-ui, "PingFang SC", sans-serif',
            '#94A3B8',
            'left',
          );
          drawFittedText(
            ctx,
            `通关第 ${idx + 1} 章解锁`,
            rowX + 14,
            py + 39,
            rowW - 28,
            '700 12px system-ui, "PingFang SC", sans-serif',
            '#94A3B8',
            'left',
          );
        }
        ctx.restore();
      }

      this.ui.drawButton(ctx, {
        id: 'story_list_back',
        rect: { x: mx + 24, y: my + mh - 62, w: mw - 48, h: 44 },
        label: '返回选关',
        bgTop: '#94A3B8',
        bgBottom: '#475569',
        lipColor: '#1E293B',
        fontSize: 15,
        radius: 16,
        onClick: () => {
          this.platform.playSound('click');
          this.core.closeStoryList();
        },
      });
    }

    ctx.restore();
  }

  /** 成绩卡分享：只带成绩，不带道具/复活/翻倍等任何奖励。 */
  private shareScoreCard(
    cardData: ScoreCardData = this.buildScoreCardData(),
    channel = 'score_card',
  ): void {
    // 玩他人的独家配方 → 作者轨（带作者代号）；自己的成绩 → 情绪轨。
    const labEntry = this.core.isHotLabChallenge ? this.core.activeLabEntry : null;
    const copyKind = labEntry ? 'lab_author' : 'emotion';
    this.core.trackEvent('share_click', { channel, mode: cardData.modeName, copy_kind: copyKind });
    void this.platform
      .shareScoreCard(cardData, copyKind, labEntry ?? undefined)
      .then((ok) => {
        const copy = this.platform.lastShareCopy;
        this.core.trackEvent('share_result', {
          channel,
          ok: ok ? 1 : 0,
          copy_id: copy?.id ?? '',
          copy_type: copy?.type ?? '',
        });
        this.core.showToast(ok ? '已拉起分享，选择好友或群聊' : '分享失败，请稍后重试');
      });
  }

  private drawSupplyModal(ctx: CanvasRenderingContext2D): void {
    const w = LOGICAL_WIDTH;
    const h = LOGICAL_HEIGHT;
    const cx = w / 2;

    this.ui.registerButton({
      id: 'supply_blocker',
      rect: { x: 0, y: 0, w, h },
      label: '',
      bgTop: '',
      bgBottom: '',
      lipColor: '',
      onClick: () => {},
    });

    ctx.save();
    this.fillViewport(ctx, 'rgba(10, 5, 2, 0.85)');

    const mw = 330;
    const mh = 516;
    const mx = cx - mw / 2;
    const my = 76;

    roundRectPath(ctx, mx, my, mw, mh, 24);
    ctx.fillStyle = 'rgba(30, 15, 6, 0.96)';
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = '#34D399';
    ctx.stroke();

    roundRectPath(ctx, cx - 84, my - 18, 168, 36, 18);
    ctx.fillStyle = '#059669';
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = '#A7F3D0';
    ctx.stroke();

    ctx.font = '900 15px system-ui, "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText('主厨道具补给站', cx, my);

    drawFittedText(
      ctx,
      `每日赠 ${FREE_DAILY_BOOSTERS} 个 · 每样上限 ${MAX_BOOSTER_STOCK} · 广告每日每样 ${BOOSTER_AD_DAILY_CAP} 次`,
      cx,
      my + 32,
      mw - 24,
      '700 10.5px system-ui, "PingFang SC", sans-serif',
      '#FDE68A',
      'center',
    );

    const items: Array<{
      type: BoosterType;
      icon: string;
      name: string;
      desc: string;
      color: string;
    }> = [
      { type: 'shield', icon: '护盾', name: '稳塔护盾', desc: '扶正倾斜高塔并开启 8 秒防倒护盾', color: '#22D3EE' },
      { type: 'honey', icon: '双倍', name: '双倍蜂蜜', desc: '接下来 5 次落盘得分直接翻倍 ×2', color: '#FDE047' },
      { type: 'glaze', icon: '糖霜', name: '金色糖霜环', desc: '接下来连续 3 块出现金色糖霜奖励环', color: '#FB923C' },
      { type: 'magnet', icon: '磁吸', name: '精准磁吸', desc: '下 3 次落盘居中吸附，首投必 Perfect', color: '#C084FC' },
    ];

    items.forEach((item, idx) => {
      const cardX = mx + 14;
      const cardY = my + 52 + idx * 92;
      const cardW = mw - 28;
      const cardH = 84;
      const count = this.core.boosters[item.type];
      const used = this.core.boosterDaily.adCounts[item.type];
      const remaining = this.core.getBoosterAdRemaining(item.type);
      const isFull = count >= MAX_BOOSTER_STOCK;
      const adCapped = remaining <= 0;
      const maxDescW = cardW - 66 - 92;

      roundRectPath(ctx, cardX, cardY, cardW, cardH, 14);
      ctx.fillStyle = 'rgba(61, 35, 16, 0.8)';
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
      ctx.stroke();

      roundRectPath(ctx, cardX + 10, cardY + 19, 46, 46, 12);
      ctx.fillStyle = 'rgba(24, 12, 4, 0.85)';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = item.color;
      ctx.stroke();

      ctx.font = '900 12px system-ui, "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = item.color;
      ctx.fillText(item.icon, cardX + 33, cardY + 42);

      drawFittedText(
        ctx,
        `${item.name} (${count}/${MAX_BOOSTER_STOCK})`,
        cardX + 66,
        cardY + 23,
        maxDescW + 4,
        '900 13px system-ui, "PingFang SC", sans-serif',
        '#FFFFFF',
        'left',
      );

      drawWrappedText(
        ctx,
        item.desc,
        cardX + 66,
        cardY + 48,
        maxDescW,
        15,
        '600 10.5px system-ui, "PingFang SC", sans-serif',
        '#E7E5E4',
        'left',
        2,
      );

      this.ui.drawButton(ctx, {
        id: `supply_get_${item.type}`,
        rect: { x: cardX + cardW - 84, y: cardY + 21, w: 74, h: 42 },
        label: isFull ? '已满' : adCapped ? '今日上限' : '看广告+1',
        subLabel: isFull
          ? `${count}/${MAX_BOOSTER_STOCK}`
          : `今日 ${used}/${BOOSTER_AD_DAILY_CAP}`,
        bgTop: isFull ? '#64748B' : adCapped ? '#B45309' : '#34D399',
        bgBottom: isFull ? '#334155' : adCapped ? '#78350F' : '#059669',
        lipColor: isFull ? '#1E293B' : adCapped ? '#451A03' : '#064E3B',
        fontSize: 11,
        radius: 10,
        disabled: isFull || adCapped,
        onClick: () => {
          this.platform.playSound('click');
          void this.core.watchAdForBooster(item.type);
        },
      });
    });

    this.ui.drawButton(ctx, {
      id: 'supply_close',
      rect: { x: mx + 24, y: my + 436, w: mw - 48, h: 50 },
      label: '返回主界面',
      bgTop: '#FB923C',
      bgBottom: '#EA580C',
      lipColor: '#9A3412',
      outlineColor: '#FEF3C7',
      fontSize: 16,
      radius: 25,
      onClick: () => {
        this.platform.playSound('click');
        this.core.closeSupply();
      },
    });

    ctx.restore();
  }

  private drawAdOverlay(ctx: CanvasRenderingContext2D): void {
    const ad = this.core.adModal;
    if (!ad || !ad.active) return;

    const w = LOGICAL_WIDTH;
    const h = LOGICAL_HEIGHT;
    const cx = w / 2;

    this.ui.registerButton({
      id: 'ad_blocker',
      rect: { x: 0, y: 0, w, h },
      label: '',
      bgTop: '',
      bgBottom: '',
      lipColor: '',
      onClick: () => {},
    });

    ctx.save();
    this.fillViewport(ctx, 'rgba(8, 4, 2, 0.92)');

    const mw = 308;
    const mh = 266;
    const mx = cx - mw / 2;
    const my = Math.round((h - mh) / 2);

    roundRectPath(ctx, mx, my, mw, mh, 22);
    ctx.fillStyle = '#1E1109';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#FBBF24';
    ctx.stroke();

    roundRectPath(ctx, cx - 76, my - 14, 152, 28, 14);
    ctx.fillStyle = '#D97706';
    ctx.fill();
    ctx.font = '900 12px system-ui, "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#FFFBEB';
    ctx.fillText('激励视频广告播放中', cx, my);

    roundRectPath(ctx, mx + 22, my + 32, mw - 44, 90, 14);
    ctx.fillStyle = '#120904';
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.35)';
    ctx.stroke();

    ctx.font = '800 13px system-ui, "PingFang SC", sans-serif';
    ctx.fillStyle = '#FDE047';
    ctx.fillText('主厨特选赞助频道', cx, my + 60);

    drawFittedText(
      ctx,
      ad.title,
      cx,
      my + 88,
      mw - 56,
      '700 12px system-ui, "PingFang SC", sans-serif',
      '#FFFBEB',
      'center',
    );

    const progress = Math.max(0, Math.min(1, 1 - ad.timer / ad.duration));
    const barW = mw - 52;
    roundRectPath(ctx, mx + 26, my + 142, barW, 10, 5);
    ctx.fillStyle = '#3B1A08';
    ctx.fill();
    if (progress > 0) {
      roundRectPath(ctx, mx + 26, my + 142, Math.max(10, barW * progress), 10, 5);
      ctx.fillStyle = '#34D399';
      ctx.fill();
    }

    ctx.font = '800 12px system-ui, "PingFang SC", sans-serif';
    ctx.fillStyle = '#6EE7B7';
    ctx.fillText(`还有 ${Math.max(0.1, ad.timer).toFixed(1)} 秒即可领取奖励`, cx, my + 174);

    this.ui.drawButton(ctx, {
      id: 'ad_cancel',
      rect: { x: cx - 70, y: my + 202, w: 140, h: 42 },
      label: '放弃奖励并关闭',
      bgTop: '#64748B',
      bgBottom: '#334155',
      lipColor: '#1E293B',
      fontSize: 12,
      radius: 12,
      onClick: () => {
        this.core.cancelAdModal();
      },
    });

    ctx.restore();
  }

  private drawMuteButton(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    const muted = this.platform.isMuted();
    this.ui.drawButton(ctx, {
      id: 'btn_mute',
      rect: { x, y, w: 44, h: 44 },
      label: '',
      icon: muted ? 'sound_off' : 'sound_on',
      bgTop: muted ? '#64748B' : '#FBBF24',
      bgBottom: muted ? '#334155' : '#D97706',
      lipColor: muted ? '#1E293B' : '#78350F',
      outlineColor: '#FFFBEB',
      radius: 12,
      onClick: () => {
        this.platform.setMuted(!muted);
        if (muted) this.platform.playSound('click');
      },
    });
  }

  private drawToast(ctx: CanvasRenderingContext2D): void {
    if (this.core.toastTimer <= 0 || !this.core.toastMessage) return;

    const alpha = Math.min(1, this.core.toastTimer * 2.5);
    const w = LOGICAL_WIDTH;
    const cx = w / 2;
    const toastH = 38;

    // 无尽局底部有道具栏（y=592..640）：优先把提示放在道具下方；
    // 没有道具栏（菜单/闯关/结算）或底部空间不足时，回退到屏幕正中。
    const hasBoosterDock =
      this.core.state === 'PLAYING' && !this.core.activeStage && !this.core.isCollapsing;
    let toastY = Math.round((LOGICAL_HEIGHT - toastH) / 2);
    if (hasBoosterDock) {
      const v = this.platform.getViewport();
      const safeBottomLogical = v.scale > 0 ? v.safeBottom / v.scale : 0;
      const visibleBottom = LOGICAL_HEIGHT + v.bleedBottom - safeBottomLogical;
      const belowDockY = 646;
      if (visibleBottom - belowDockY >= toastH + 4) {
        toastY = belowDockY;
      }
    }

    ctx.save();
    ctx.globalAlpha = alpha;
    roundRectPath(ctx, 32, toastY, w - 64, toastH, 19);
    ctx.fillStyle = '#0F172A';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#FDE047';
    ctx.stroke();

    drawFittedText(
      ctx,
      this.core.toastMessage,
      cx,
      toastY + toastH / 2 + 1,
      w - 84,
      '800 12.5px system-ui, "PingFang SC", sans-serif',
      '#FEF08A',
      'center',
    );
    ctx.restore();
  }
}
