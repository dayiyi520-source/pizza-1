# 埋点事件说明

> **当前后台入口**：统计 → 游戏日志分析。代码通过 `wx.getGameLogManager` 上报，不需要提前创建事件/字段。
> 详细说明见 [game-log-analysis.md](game-log-analysis.md)。
> D1/D7 用后台“概况/访问分析”的留存指标；场景分析只适合曝光/点击漏斗，不承载这些多字段事件。

当前版本不依赖流量主/IAA，先通过微信自定义分析事件 `wx.reportEvent` 记录关键行为；后续接广告后可以直接沿用同一套 run/level 漏斗。

本地调试时 `ANALYTICS_DEBUG` 为 `true` 会在开发者工具打印 `[pizza][analytics]` 日志。正式环境可以改为 `false`。

## 一、微信后台配置

1. 打开微信公众平台 → 小程序/小游戏后台 → 数据分析 → 自定义分析。
2. 新建事件，事件 ID/名称必须与本文件的事件名一致。
3. 为每个事件配置字段，字段名必须与代码中的 `data` key 一致；字段类型选字符串或数值。
4. 未在后台配置的事件不会入库，但客户端仍会正常执行，不会影响游戏。

建议先配置以下最小事件集：

`session_start`、`run_start`、`run_end`、`level_start`、`level_end`、`signin_claim`、`daily_order_claim`、`events_open`、`events_card_click`、`share_click`、`share_result`。

## 二、事件表

### session_start

每次冷启动/新 GameCore 初始化上报一次，用于 DAU、D1/D7 和版本分布。

| 字段 | 类型 | 说明 |
|---|---|---|
| date | string | 本地日期 `YYYY-MM-DD` |
| week | string | ISO 周 `YYYY-Www` |
| total_signins | number | 累计签到天数 |
| cleared_stages | number | 已通关关卡数 |
| unlocked_flavors | number | 已解锁风味数 |
| unlocked_skins | number | 已解锁外观数 |

### run_start

每次开始一局上报。

| 字段 | 类型 | 说明 |
|---|---|---|
| run_id | string | 本局唯一 ID |
| mode | string | `stage` / `classic` / `daily` / `lab_daily` / `weekly` / `lab` / `challenge` |
| stage_id | number | 闯关关卡 ID；非闯关为 0 |
| target_height | number | 本局目标层数，没有目标为 0 |
| boosters | number | 本局带入道具总数 |
| seed | number | 本局固定随机种子（同码/同日/同周一致） |
| week_key | string? | 周赛周次 |
| theme | string? | 周赛主题 |
| recipe | string? | 今日怪物理配方 ID |
| code | string? | 趣味挑战码 |

### run_end

每次结束/退出/被中断上报；与 `run_start` 按 `run_id` 关联。

| 字段 | 类型 | 说明 |
|---|---|---|
| run_id | string | 本局唯一 ID |
| mode | string | 同 run_start |
| stage_id | number | 闯关关卡 ID |
| result | string | `game_over` / `stage_clear` / `quit` / `interrupted` |
| score | number | 本局得分 |
| height | number | 最高堆叠层数 |
| perfect | number | Perfect 次数 |
| max_combo | number | 最高连击 |
| accuracy_pct | number | 落盘精准度 |
| duration_s | number | 本局时长（秒） |
| revived | number | 是否复活过：1/0 |
| stars | number? | 闯关过关星级 |

### challenge_result

好友挑战码结算时上报（在 game_over 里附带），用于看同码挑战的胜负分布。

| 字段 | 类型 | 说明 |
|---|---|---|
| mode | string | 模式 |
| outcome | string | `win` / `lose` / `tie` |
| my_height | number | 我的层数 |
| target_height | number | 好友层数 |
| my_score | number | 我的分数 |
| target_score | number | 好友分数 |

### official_code_play

官方精选挑战码开局时上报。

| 字段 | 类型 | 说明 |
|---|---|---|
| code | string | 挑战码 |
| name | string | 配方名 |
| target_height | number | 官方目标层数 |

### game_over

倒塌瞬间上报，不等玩家离开结算页；复活不会提前结束本局。

| 字段 | 类型 | 说明 |
|---|---|---|
| run_id | string | 本局唯一 ID |
| mode | string | 模式 |
| stage_id | number | 闯关关卡 ID |
| target_height | number | 本局目标 |
| score | number | 倒塌时得分 |
| height | number | 倒塌时层数 |
| revived | number | 是否已复活过：1/0 |

`run_end(result=game_over)` 会在玩家打开成绩卡/再来一局/返回主页时补报，`duration_s` 和 `revived` 为最终值。

### level_start / level_end

专用于主厨闯关漏斗，1-10 关调优时看这两张表。

| 字段 | 类型 | 说明 |
|---|---|---|
| level_id | number | 关卡 ID |
| target_height | number | 目标层数 |
| wind_max | number | 本关最大风力（level_start） |
| platter_amp | number | 本关移动餐盘幅度（level_start） |
| result | string | `clear` / `fail` / `quit`（level_end） |
| stars | number | 过关星级（level_end） |
| score | number | 得分 |
| height | number | 层数 |
| duration_s | number | 时长 |
| revived | number | 是否复活 |

### signin_claim

| 字段 | 类型 | 说明 |
|---|---|---|
| day | number | 本次是 7 天循环中的第几天 |
| streak | number | 当前连续签到天数 |
| total | number | 累计签到天数 |
| reward | string | `title_steady` / `skin_cheese` / `title_three` / `skin_spicy` / `title_fire` / `skin_veggie` / `title_seven` / `none` |

### daily_order_claim

| 字段 | 类型 | 说明 |
|---|---|---|
| item | string | 随机道具：`shield` / `honey` / `glaze` / `magnet` |
| streak | number | 连续完成订单天数 |

### events_open

| 字段 | 类型 | 说明 |
|---|---|---|
| daily_claimed | number | 今日订单是否已领：1/0 |
| signin_claimed | number | 今日签到是否已领：1/0 |
| weekly_plays | number | 本周主题已玩次数 |
| lab_plays | number | 今日怪物理已玩次数 |

### events_card_click

| 字段 | 类型 | 说明 |
|---|---|---|
| card | string | `signin` / `order` / `lab` / `week` |

### leaderboard_open / leaderboard_tab

| 字段 | 类型 | 说明 |
|---|---|---|
| tab | string | `STAGE` / `CLASSIC` / `CHALLENGE` / `WEEKLY` |

### share_click / share_result / share_open

| 字段 | 类型 | 说明 |
|---|---|---|
| channel | string | `score_card` / `challenge_code` / `rematch` |
| mode | string | 分享成绩卡时的模式名 |
| code | string | 挑战码（share_click/share_open） |
| ok | number | 是否成功拉起分享：1/0 |
| has_target | number | share_open 是否带好友成绩：1/0 |

### revive_success

| 字段 | 类型 | 说明 |
|---|---|---|
| mode | string | 复活时的模式 |
| stage_id | number | 闯关关卡 ID |

## 三、先看哪些指标

1. **新手漏斗**：`level_start(1) → level_end(1, clear)` 通过率；目标第 1 关 ≥ 70%，第 5 关 ≥ 60%，第 10 关 ≥ 45%。
2. **失败层数分布**：`level_end.height` 集中在第几层，判断目标高度是否过高。
3. **重开率**：同一 `level_id` 的 `run_start` 次数 / `level_end(clear)`。
4. **回访**：`session_start` 的日去重；签到/订单领取率；活动卡点击分布。
5. **分享**：`share_click` 到 `share_result(ok=1)` 的转化；好友打开后的 `share_open`。
6. **广告（后续）**：接入 IAA 后在同一套 run/level ID 上追加 ad_request/ad_show/ad_close/ad_error。

## 四、说明

- 埋点不采集 openid、昵称、头像、聊天内容等个人信息；只记录匿名行为、模式、分数、层数和本地日期。
- `session_start` 以 GameCore 初始化次数为准；如果后续增加“从后台热启动”逻辑，需要再加 session_resume。
- 官方关卡分析（MiniReportManager）当前未接入；先用 `level_start/level_end` 自定义事件替代，后续可按微信官方文档补官方关卡上报。
