# W1 留存改造 · 可执行方案

> 目标：**新增次日留存 20% → 28%**
> 周期：第 1~7 天
> 唯一验收指标：新增用户次日留存

---

## 改造前先做一件事：确认基线

在动手改之前，先记录当前基线，否则改完不知道有没有效。

| 要记录的 | 从哪里看 | 当前值 |
|---|---|---|
| 新增次日留存 | 数据后台 | 20.0% |
| 活跃次日留存 | 数据后台 | 23.3% |
| 分享率 | 数据后台 | 20.2% |
| 单聊+群聊来源占比 | 数据后台渠道 | 38.3% |
| 首局完成率（新用户玩完第一局的比例） | 需本次埋点 | 未知 |

**记下当前日期**，改造上线后满 7 天才评估，中间不要改别的。

---

## 动作 1：分享文案改写（优先做，1 小时）

### 现在的问题

代码位置：`src/platform/PlatformAdapter.ts:719-720`

```ts
const target = height && height > 0 ? `我叠了 ${height} 层` : '同一套物理参数';
const title = `我用 ${code} ${target}，你敢来比拼吗？`;
```

实际输出：`我用 PZ3K9M2 我叠了 12 层，你敢来比拼吗？`

**三个问题**：
1. 挑战码 `PZ3K9M2` 占了标题前 8 个字，**熟人根本不需要看码**
2. 「比拼」「你敢来」是**主播腔**，30~49 岁人群不吃这套
3. 没有画面感，读完不知道发生了什么

### 改成什么

分两个场景，按「收到的对方是谁」来选文案：

**场景 A：发给熟人（结算页「挑战好友」按钮）**
```
第 12 层塌了，就差一点到 15 层
```
- 有画面（塌了）
- 有遗憾（就差一点）
- 有隐含挑战（15 层）

**场景 B：需要对方复现同参数（分享挑战码）**
```
同一套手感，我 12 层，你能过 15 吗？
```
- 强调「同一套手感」，让对方明白是对等竞技
- 码藏进 query，不占标题

### 具体改法

```ts
// src/platform/PlatformAdapter.ts
public async shareChallenge(
  code: string,
  height?: number,
  score?: number,
  alias?: string,
  targetHeight?: number,
): Promise<boolean> {
  // 目标层数：优先用传入的 targetHeight，否则按当前高度 +3 推算一个"稍微够得着"的目标
  const goal = targetHeight && targetHeight > 0
    ? targetHeight
    : height && height > 0
      ? height + 3
      : 0;

  let title: string;
  if (height && height > 0 && goal > 0) {
    // 场景 A：具体失败画面（最容易点开）
    title = `第 ${height} 层塌了，就差一点到 ${goal} 层`;
  } else if (height && height > 0) {
    title = `我叠到了 ${height} 层，你能更高吗？`;
  } else {
    title = '同一套手感，来试试你能叠几层';
  }

  // 码不再进标题，只进 query
  const query = [
    `code=${encodeURIComponent(code)}`,
    height && height > 0 ? `h=${Math.max(0, Math.floor(height))}` : '',
    score && score > 0 ? `s=${Math.max(0, Math.floor(score))}` : '',
    alias ? `by=${encodeURIComponent(alias.toUpperCase().slice(0, 4))}` : '',
    goal > 0 ? `t=${Math.max(0, Math.floor(goal))}` : '',
  ].filter(Boolean).join('&');

  // ... 其余保持不变
}
```

### 文案规则（下次自己改也照这个）

| 规则 | 反例 | 正例 |
|---|---|---|
| 前 10 字要有具体数字 | 「来挑战我的纪录」 | 「第 12 层塌了」 |
| 用「塌/差一点/差 3 层」这类具体词 | 「比拼」「PK」「对决」 | 「就差一点」 |
| 不写感叹号 | 「快来挑战！」 | 「你能过 15 吗？」 |
| 码不进标题 | `PZ3K9M2 我叠了 12 层` | 码只在 query |

### 验收

- 改完观察 7 天：**分享率 20% → 25%**
- 分渠道「单聊分享 + 群聊分享」占比 38% → 42%
- 分享卡片点击率（分享次数 → 带来访问的比例）提升

---

## 动作 2：首日新用户「明日订单预告」（2~3 小时，核心动作）

### 为什么这条最重要

新增次日留存只有 20%，意味着 **80% 的人第二天不来**。
他们离开时，屏幕上只有「再来一局」——**没有任何「明天还有东西等你」的暗示**。

这一条的预期收益最大：**新增次留 20% → 26%**（单条贡献）。

### 判定「首日新用户」

代码里已有现成字段：`chefJoinedAt`（首次进入的时间戳）。

```ts
// GameCore 里加一个 getter
public isFirstDayUser(): boolean {
  return Date.now() - this.chefJoinedAt < 86_400_000; // 24 小时内
}

// 首次玩（还没玩过第二局）
public isVeryFirstRun(): boolean {
  return this.leaderboard.length === 0 && this.isFirstDayUser();
}
```

**判定条件用「首日 + 第一次结算」双条件**，避免每次结算都弹。

### UI 放在哪里

结算页结构（`GameRenderer.ts:5955-5960`）：

```
my + 34   最终得分
my + 70   分数大字
my + 106  刷新最高分 / 模式名
my + 126  三个数据卡片（层数/完美/连击）
my + 186  PK 横幅（仅挑战局）
my + 206  按钮区开始（复活 / 再来一局 / 功能+分享）
```

**方案：插在按钮区下方**，不动现有布局。

```
┌──────────────────────────────┐
│         ♥ 最终得分             │
│           463                 │
│      第 5 层塌了，就差一点       │
│  ┌────┐ ┌────┐ ┌────┐        │
│  │层数│ │完美│ │连击│        │
│  └────┘ └────┘ └────┘        │
│                              │
│  [▶ 看广告复活]               │
│  [    再来一局    ]           │
│  [功能] [分享]                │
│ ┌──────────────────────────┐ │  ← 新增
│ │ 🍕 明早 0 点有专属订单     │ │
│ │ 完成可得 2 个护盾  ›     │ │
│ └──────────────────────────┘ │
└──────────────────────────────┘
```

### 代码实现

**第一步：GameCore 加状态**

```ts
// 在 GameCore 里
public firstDayTeaserDismissed = false;

/** 是否应该展示明日订单预告：首日 + 首次结算 + 未关闭 + 不是挑战局 */
public shouldShowTomorrowTeaser(): boolean {
  if (this.firstDayTeaserDismissed) return false;
  if (this.challengeTarget) return false;      // 挑战局不打扰
  if (this.isLabDailyRun) return false;         // 今日怪物理不打扰
  return this.leaderboard.length <= 1 && this.isFirstDayUser();
}

public dismissTomorrowTeaser(): void {
  this.firstDayTeaserDismissed = true;
}
```

**第二步：GameRenderer 结算页加卡片**

在按钮区绘制完毕后（约 `GameRenderer.ts:6060` 之后），插入：

```ts
// 首日新用户：明日订单预告（唯一目的：给一个明天再来的理由）
if (this.core.shouldShowTomorrowTeaser()) {
  const teaserY = my + 206 + (canRevive ? 52 : 0) + 96; // 按钮区下方
  const teaserH = 46;
  roundRectPath(ctx, mx + 20, teaserY, mw - 40, teaserH, 12);
  ctx.fillStyle = 'rgba(251, 191, 36, 0.14)';
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(253, 224, 71, 0.55)';
  ctx.stroke();

  ctx.font = '800 11px system-ui, "PingFang SC", sans-serif';
  ctx.fillStyle = '#FDE047';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('🍕 明早 0 点有专属订单', mx + 34, teaserY + 17);

  ctx.font = '600 9.5px system-ui, "PingFang SC", sans-serif';
  ctx.fillStyle = '#FDBA74';
  ctx.fillText('完成可得 2 个护盾', mx + 34, teaserY + 32);

  // 可点击区域
  this.ui.pushTapArea('tomorrow_teaser', {
    x: mx + 20, y: teaserY, w: mw - 40, h: teaserH,
  });
}
```

**第三步：路由**

```ts
// 点击处理里
case 'tomorrow_teaser':
  this.core.dismissTomorrowTeaser();
  this.core.trackEvent('tomorrow_teaser_click', {
    height: this.core.stack.length,
  });
  this.core.openDailyChallenge();  // 直接进每日订单预览
  break;
```

**第四步：静态调整 modal 高度**

因为底部多了一行，`mh` 要加 56：

```ts
// GameRenderer.ts:5830 附近
const teaserExtra = this.core.shouldShowTomorrowTeaser() ? 56 : 0;
const mh = 340 + extraHeight + teaserExtra;
```

### 埋点（3 个）

```ts
// 展示时
this.core.trackEvent('tomorrow_teaser_show', { height: this.core.stack.length });

// 点击时
this.core.trackEvent('tomorrow_teaser_click', {});

// 次日真的回来了（这个在 session_start 里判断）
// session_start 已有，加一个字段：
is_from_yesterday_teaser: this.core.firstDayTeaserDismissed ? 1 : 0
```

### 验收

- **新增次日留存 20% → 26%**（这是唯一指标）
- `tomorrow_teaser_show` 到 `tomorrow_teaser_click` 的点击率 > 30%
- 点过预告的用户，次日回访率明显高于没点过的

---

## 动作 3：首局必给 near-miss（1 小时）

### 现状

你已经有倒塌慢动作 + near-miss 提示（「差 Xpx 就是 Perfect」），但**不确保首局一定触发**。

新用户第一局可能因为乱玩直接崩到底，看不到任何「差一点」的提示。

### 改法

在首局失败时，**强制显示一个「差 X 层到目标」的提示**（而不是「差 Xpx 完美」）。

```ts
// GameCore 结算处，首局特殊处理
if (this.isVeryFirstRun() && this.activeStage) {
  const targetH = this.activeStage.targetHeight ?? 0;
  const gap = Math.max(0, targetH - this.stack.length);
  if (gap > 0 && gap <= 5) {
    // 差得不多 → 强调"就差一点"
    this.firstRunNearMissText = `差 ${gap} 层就到目标了`;
  } else if (gap > 5) {
    // 差得多 → 不说差距，说"下次试试"
    this.firstRunNearMissText = `再叠 ${Math.min(3, gap)} 层就有奖励`;
  }
}
```

在结算页显示这一句，位置就用现在 `my + 106` 的 summaryText 位置（首局且非今日怪物理时，替换掉模式名）。

### 验收

- 抽 10 位新用户观察，**至少 7 人首局能看到「差 X 层」提示**
- 首局结束后「再来一局」点击率 > 50%
- 首局后立即退出率下降

---

## 实施顺序与时间安排

| 顺序 | 动作 | 工时 | 依赖 |
|---|---|---|---|
| 1 | 分享文案改写 | 1 小时 | 无 |
| 2 | 明日订单预告 | 2~3 小时 | 无 |
| 3 | 首局 near-miss | 1 小时 | 无 |
| 4 | 跑 verify + 渲染截图验证 | 30 分钟 | 1~3 |
| 5 | 发布上线 | 10 分钟 | 4 |

**建议一天内全做完，一起发版**——单发一个改动数据量太小，测不出来。

---

## 验收节奏

| 时间点 | 做什么 |
|---|---|
| 上线当天 | 记录基线，确认 3 个埋点都有数据 |
| 上线后第 3 天 | 看 `tomorrow_teaser_show/click` 有没有数（先确认功能正常，不看留存） |
| 上线后第 7 天 | **看新增次日留存**，与 20% 基线对比 |
| 上线后第 10 天 | 归因：3 个动作分别起了多少作用 |

### 归因方法

因为三个动作同时上线，无法单独归因。建议：

- 如果留存涨到 26~28% → 说明有效，全部保留
- 如果只涨到 22~24% → 优先怀疑明日预告没被看到，检查 `show` 埋点数量是否等于新用户数
- 如果完全没涨 → 说明方向错了，需要重新看新用户第一局的实际行为（这时补的埋点就派上用场了）

---

## 附：这次不要做的事

| 别做 | 原因 |
|---|---|
| 同时加新玩法/新系统 | 无法归因，且新用户认知负担更重 |
| 改首关难度 | 会污染已有数据，W1 只做「提示」不做「难度」 |
| 加更多弹窗 | 弹窗越多越烦，明日预告是**卡片**不是弹窗，这是刻意设计 |
| 现在就申请种子计划 | 留存没上去，申请大概率被拒，且只有一次机会 |
