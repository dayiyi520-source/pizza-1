# 小游戏官方数据分析：游戏日志分析

## 结论

当前后台只有「场景分析」时，不要用场景分析承载我们的自定义事件。

场景分析只支持“曝光/点击 + branchDim（1–100 整数）”，不适合 run_start / level_end / challenge_result 这种带多字段的事件。

正确入口是后台的 **统计 → 游戏日志分析**。它使用 `wx.getGameLogManager`，不需要提前创建事件和字段，按 `key` 归类，`value` 可以是任意可 JSON 序列化的对象。

## 代码现状

`PlatformAdapter.reportEvent` 现在同时走两条通道：

1. `wx.reportEvent`（保留，未来有 We分析/实验事件入口时可用）
2. `wx.getGameLogManager().log({ level, key, value })`（当前正式数据主通道）

- `key` = 事件名，例如 `level_end`
- `value` = 原埋点 payload，例如 `{ level_id: 3, result: 'clear', stars: 3 }`
- `commonInfo.version` = GAME_VERSION
- 基础库 3.7.4 以下没有该 API，会自动 no-op，不崩溃

## 平台查看方式

1. 微信公众平台 → 小游戏后台 → 统计
2. 顶部选择 **游戏日志分析**
3. 选择时间范围 / 版本
4. 按 `key` 过滤：
   - `session_start`：启动
   - `run_start`：开局
   - `level_start` / `level_end`：关卡
   - `challenge_result`：挑战胜负
   - `events_open` / `events_card_click`：活动中心
   - `signin_claim` / `daily_order_claim`：签到与订单
5. 查看 `value` JSON 里的字段，例如：
   - `level_end.value.level_id`
   - `level_end.value.result`（clear / fail / quit）
   - `challenge_result.value.outcome`（win / lose / tie）

## 先看什么

### D1 / D7

不用自定义事件：

- 统计 → 概况 / 访问分析里的留存指标
- D1 看次日活跃留存，D7 看 7 日活跃留存
- 游戏日志分析不负责 D1/D7 的报表口径

### 关卡通过率

在游戏日志分析里按 `key = level_end` 过滤：

- `result = clear`：通关
- `result = fail`：失败
- `level_id`：关卡
- `height`：失败层数

关卡开始用 `key = level_start`、`value.level_id` 对照。

如果日志页面只支持检索，不支持直接算比率，就导出日志或用后台查询做聚合。

### 挑战参与率

- `run_start` 且 `value.mode` 为 `challenge` / `daily` / `weekly`
- `challenge_result` 的 `value.outcome`
- `official_code_play` 的 `value.code` / `value.name`

## 场景分析要不要配

**当前不需要。**

场景分析适合：

- 某个按钮曝光/点击
- 分享/广告行为的漏斗
- 用 branchDim 区分 1–100 的分支

不适合我们现有的多字段自定义事件。等以后需要“曝光→点击”的专门漏斗，再单独加场景和行为分支。

## 注意

- `wx.getGameLogManager` 需要基础库 3.7.4+
- 发版后要实际打开游戏触发事件，后台才会出现日志
- 上线前把 `GAME_VERSION` 更新为本次版本号，日志才能按版本筛选
- 日志里有 mode/score/level 等行为数据，不包含 openid、头像、昵称
