# 怪物理挑战 / 挑战码（Phase 2A）

## 一句话

一张配方 = 一条怪物理规则 + 固定随机种子 + 一个目标 + 一个可分享的挑战码。

当前版本先做最小闭环，不包含 remix/UGC 发布后的改编关系。

## 已落地

### 1. 同码同种子

- `GameCore` 每局有 `runSeed` / `runSeedKey`
- 挑战码：`challenge|v1|<code>`
- 今日怪物理：`lab_daily|v1|<dateKey>|<code>`
- 今日订单：`daily|v1|<dateKey>|<code>`
- 周主题：`weekly|v1|<weekKey>|<code>`
- 口味/特殊披萨使用独立 `flavorRng`；糖霜环使用独立 `glazeRng`；起手摆动/风/餐盘相位使用 `phaseRng`
- 这样不会因为一次糖霜环把后续披萨序列整体错位

实现位置：`GameCore.setRunSeed / resetSeededRng / pickNextFlavor`

### 2. 官方 20 条本地 fallback

- `officialChallengeRecipes` 内置 20 条精选配方
- 今日怪物理从官方池按日期确定性轮换
- 云端不可用/为空时，热门挑战码展示：
  - 本地发布的码（如果有）
  - 20 条官方精选
- 云端正常时：官方精选置顶 4 条 + 云端热门码
- 官方卡右侧显示「官方」，不请求云端点赞

实现位置：`OFFICIAL_RECIPE_DEFS`、`getOfficialHotEntries`、`getHotLabDisplayEntries`

### 3. 挑战结果胜负

- 挑战码分享 query 增加 `by`（分享者 4 位代号）
- 好友打开后记录 `challengeOpponentAlias`
- 结算：
  - 先比层数，再比分数
  - `getChallengeOutcome(): win / lose / tie`
  - HUD 显示「A7K2 的纪录 18 层 / 800 分 · 我 21 层 / 1234 分 · 挑战成功」
- 成绩卡显示「挑战成功 / 挑战失败 / 打平」
- 成绩卡分享标题带胜负与对手代号，query 带 `by`
- 今日订单的 target 不当作好友挑战，避免显示「好友目标」

### 4. 埋点

新增/扩展：

- `run_start.seed`
- `challenge_result`：outcome / my_height / target_height / my_score / target_score
- `official_code_play`：官方精选码开局
- `share_open.by` 由查询参数进入
- `share_click / share_result` 带 channel

完整字段见 `docs/analytics/events.md`。

## Remix（已落地）

- 挑战码广场每条码有「改」按钮
- 点击后载入高级调参，记录 `remixOf` / `remixSourceName`
- 发布时 payload 带 `remixOf`、`ruleTag=改编`、`desc=改编自...`
- 云端 `pizza_lab_codes_v1` 保存这些字段，热门码显示「改编」
- 高级调参页显示“改编自「原配方」”，发布按钮变为「发布改编」

## 界面拆分（已落地）

- 趣味工坊顶部双 Tab：**配方创作** / **挑战码广场**
- 配方创作：4 个特色配方 + 高级调参
- 挑战码广场：热门/官方码 + 输入挑战码 + 改一版
- 今日怪物理/订单/周赛/签到继续在活动中心，不再进工坊

## 社交闭环（已落地）

- 分享 query：`code/h/s/by/t`
  - `by`：分享者代号
  - `t`：原目标层数
- 开局 HUD 显示好友挑战横幅：`A7K2 的纪录 18 层 · 超过它`
- 挑战结算显示胜负；分享按钮变为「回敬好友」，直接带结果回敬
- 热门码显示 `@创作者代号`；改编码显示「改编自 xxx」
- 厨艺大赛每周真正新增 3 条官方码，`week` 等于当前周才标记「本周新」并置顶
- 周主题自动采用该周新增 3 条之一，不需要人工指定
- 云函数 `labSeedOfficial`

## 下一阶段（未做）

- 周主题内容家族化（本周主题 = 7 天怪物理变体的家族）
- 热门码排序：官方精选 / 本周热门 / 最新
- 官方 20 条 seed 的执行文档见 `docs/cloud/official-seed.md`
- 每周往 `content/official-weekly-queue.json` 补 3 条新配方，执行 `npm run seed:official-weekly`；见 `docs/content/official-weekly-pipeline.md`

## 验收方式

- 同一挑战码两个账号，前 10 块披萨口味序列一致
- 不同挑战码种子不同
- 云端关闭时热门码仍有 20 条官方精选
- 好友挑战结算可判胜负
- 分享 query 带 code/h/s/by
