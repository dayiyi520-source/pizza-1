# 每周官方新码自动激活流水线

目标：不再每周手动执行 seed。内容随版本预置，到周自动激活；云函数 timer 自动把当前周内容写入云端。

## 机制

1. `content/official-weekly-queue.json` 按周预置 3 条真实配方
2. `npm run sync:official-content` 把队列编译到：
   - 客户端 `src/engine/official-recipes.json`（带 `week`，未来周休眠）
   - 云函数 `wx/cloudfunctions/pizzaRank/official-recipes.json`（带 `week`）
3. 客户端 `getActiveOfficialRecipes()` 只激活 `week <= 当前周` 的配方
   - 未来周的码已随包内置，但不进每日/热门/本周新
   - 到周自动进入官方池
4. 云函数 `config.json` 配了每周一 00:05 的 timer trigger
   - timer 执行 `seedOfficialActive(currentWeek)`
   - 只 seed 当前周及之前的官方码，未来周不提前写入
5. 「本周新」只标记 `week === 当前周` 的 3 条，并置顶
6. 周主题自动从该周新增的 3 条中选一条，作为本周周赛规则

## 现在预置了什么

- 基础 20 条：`week` 为空，永远激活
- `2026-W49`：3 条（已激活）
- `2026-W50`：3 条（休眠）
- `2026-W51`：3 条（休眠）
- `2026-W52`：3 条（休眠）
- `2026-W53`：3 条（休眠）
- `2027-W01`：3 条（休眠）
- `2027-W02`：3 条（休眠）

按当前日期 W49：
- 激活 23 条
- W50 → 26，W53 → 35，2027-W01 → 38，W02 → 41
- 不需要每周跑脚本
- 每周主题自动采用该周新增的 3 条之一，无需人工指定

## 内容更新（不是每周）

一批内容用完后，才需要：

1. 往 `content/official-weekly-queue.json` 追加未来 3–4 周的配方
2. 执行一次：

```bash
npm run sync:official-content
```

3. `npm run wx:build`
4. 重新部署云函数（含 `config.json` timer 和 `official-recipes.json`）
5. 上传新版本小程序

之后几周的激活全自动。

## 手动 seed（仅补数据/回滚）

`labSeedOfficial` 仍保留，但现在只 seed 当前周及之前的内容，不会提前放出未来周。

```json
{ "action": "labSeedOfficial", "seedKey": "..." }
```

## 验证

```bash
npm run seed:official-weekly -- --week=2026-W50 --dry-run
```

- 应只显示 dry-run，不写文件
- 真正内容已由 `sync:official-content` 编译
- smoke 会验证 W49=23、W50=26、未来周不提前激活
