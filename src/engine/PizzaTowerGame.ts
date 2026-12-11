/**
 * PizzaTowerGame.ts
 * 跨平台主控入口：连接 PlatformAdapter、ResourceManager、GameCore 与 GameRenderer。
 * 在微信小游戏 game.js 中可直接实例化本类而无需 React。
 */

import { IPlatformAdapter } from '../platform/PlatformAdapter';
import { CAMPAIGN_STAGES, GameCore } from './GameCore';
import { GameRenderer } from './GameRenderer';
import { ResourceManager } from './ResourceManager';

export class PizzaTowerGame {
  private platform: IPlatformAdapter;
  private resources: ResourceManager;
  private core: GameCore;
  private renderer: GameRenderer;

  private frameId = 0;
  private lastTime = 0;
  private running = false;
  private unsubscribes: Array<() => void> = [];

  constructor(platform: IPlatformAdapter) {
    this.platform = platform;
    this.resources = new ResourceManager(platform);
    this.resources.preloadAll();

    this.core = new GameCore(platform);
    this.renderer = new GameRenderer(platform, this.core, this.resources);

    // 好友分享卡片进入：?code=PZ-XXXXXX&h=对方层数&s=对方分数
    const launch = this.platform.getLaunchChallenge();
    if (launch) this.core.applyChallengeCode(launch.code, launch);

    // 热启动：游戏在后台时被好友分享卡片唤起
    this.unsubscribes.push(
      this.platform.onLaunchChallenge((next) => {
        console.log('[pizza] hot launch challenge', next.code);
        this.core.applyChallengeCode(next.code, next);
      }),
    );

    this.bindInputs();
  }

  private bindInputs(): void {
    this.unsubscribes.push(
      this.platform.onTouchStart((pt) => this.renderer.handleTouchStart(pt)),
      this.platform.onTouchMove((pt) => this.renderer.handleTouchMove(pt)),
      this.platform.onTouchEnd((pt) => this.renderer.handleTouchEnd(pt)),
      this.platform.onVisibilityBlur(() => {
        this.core.pauseOnBlur();
        // 切后台/退到桌面时立即把待写的云存档推上去，防止杀进程丢最后一段进度。
        this.core.flushCloudSaveIfPending();
      }),
      this.platform.onKeyAction((action) => {
        if (this.core.adModal?.active) {
          if (action === 'BACK') {
            this.core.cancelAdModal();
          }
          return;
        }
        if (action === 'DROP') {
          if (this.core.state === 'TITLE') {
            this.platform.playSound('click');
            this.core.startClassicGame();
          } else if (this.core.state === 'PLAYING') {
            this.core.triggerDrop();
          } else if (this.core.state === 'GAME_OVER') {
            this.platform.playSound('click');
            this.core.restartCurrentGame();
          } else if (this.core.state === 'HOW_TO_PLAY') {
            this.platform.playSound('click');
            this.core.closeHowToPlay();
          } else if (this.core.state === 'ROUND_SUMMARY') {
            this.platform.playSound('click');
            const currId = this.core.activeStage?.id ?? 0;
            const next = CAMPAIGN_STAGES.find((s) => s.id === currId + 1);
            if (next) {
              this.core.startStage(next);
            } else {
              this.core.openStageSelect();
            }
          }
        } else if (action === 'BACK') {
          if (this.core.state === 'PLAYING' || this.core.state === 'PAUSED') {
            this.core.togglePause();
          } else if (this.core.state === 'HOW_TO_PLAY') {
            this.platform.playSound('click');
            this.core.closeHowToPlay();
          } else if (this.core.state === 'SUPPLY') {
            this.platform.playSound('click');
            this.core.closeSupply();
          } else if (this.core.state === 'SCORE_CARD') {
            this.platform.playSound('click');
            this.core.closeScoreCard();
          } else if (this.core.state === 'DAILY_SIGNIN') {
            this.platform.playSound('click');
            this.core.closeSigninModal();
          } else if (this.core.state === 'EVENTS') {
            this.platform.playSound('click');
            this.core.closeEvents();
          } else if (this.core.state === 'CHAPTER_STORY') {
            this.platform.playSound('click');
            if (this.core.chapterStoryView.mode === 'detail') {
              this.core.closeChapterStory();
            } else {
              this.core.closeStoryList();
            }
          } else if (this.core.state === 'CODE_INPUT') {
            if (this.core.previousState === 'LAB') this.core.state = 'LAB';
            else this.core.returnToTitle();
          } else if (
            this.core.state === 'LAB' ||
            this.core.state === 'LEADERBOARD' ||
            this.core.state === 'STAGE_SELECT' ||
            this.core.state === 'CATALOG'
          ) {
            this.core.returnToTitle();
          } else if (this.core.state === 'ROUND_SUMMARY') {
            this.core.openStageSelect();
          }
        }
      }),
    );
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = this.platform.now();

    // 先同步渲染一帧：启动异常会立刻暴露在控制台，同时避免首帧空白
    try {
      this.renderer.render();
      console.log('[pizza] first frame', this.core.state);
    } catch (err) {
      console.error('[pizza] first frame failed', err);
      throw err;
    }

    const loop = () => {
      if (!this.running) return;
      const now = this.platform.now();
      const dt = Math.max(0.001, (now - this.lastTime) / 1000);
      this.lastTime = now;

      this.core.update(dt);
      this.renderer.render();

      this.frameId = this.platform.requestFrame(loop);
    };

    this.frameId = this.platform.requestFrame(loop);
  }

  public destroy(): void {
    this.running = false;
    if (this.frameId) {
      this.platform.cancelFrame(this.frameId);
      this.frameId = 0;
    }
    this.core.destroy();
    this.unsubscribes.forEach((u) => u());
    this.unsubscribes = [];
  }
}
