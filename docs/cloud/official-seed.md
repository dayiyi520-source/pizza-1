# 云端官方挑战码 seed

官方池配方已经内置在客户端作为本地 fallback（`src/engine/official-recipes.json`）。
当前基础 20 条 + 每周新增（2026-W49 已加 3 条，共 23 条）。
要让云端 `pizza_lab_codes_v1` 里也有这些配方，并让热门挑战码在云端正常时也能展示全部官方精选，执行一次 seed。

## 1. 文件

- 客户端官方配方：`src/engine/official-recipes.json`（每周由脚本追加）
- 云函数 seed 数据：`wx/cloudfunctions/pizzaRank/official-recipes.json`（脚本自动生成）
- seed 动作：云函数 `pizzaRank` 的 `labSeedOfficial`
- 每周内容流水线：`docs/content/official-weekly-pipeline.md`

## 2. 部署云函数

把整个 `wx/cloudfunctions/pizzaRank` 目录重新上传部署，确保：

- `index.js`
- `official-recipes.json`
- `package.json`

都在云函数目录内。

## 3. 自动 timer（推荐）

云函数 `config.json` 已配置每周一 00:05 的 timer trigger：

```json
{ "triggers": [{ "name": "weeklyOfficialSeed", "type": "timer", "config": "0 5 0 * * 1 *" }] }
```

timer 会调用 `seedOfficialActive(当前周)`，只写入当前周及之前的官方内容；未来周内容随包内置，到周自动激活。

> 部署后请在云开发控制台确认 timer 触发器和时区；如果控制台按 UTC 显示，请确认实际运行时间是北京时间周一 00:05。

## 手动 seed（补数据/回滚）

在微信开发者工具的“云开发 → 云函数 → pizzaRank → 测试”里，用测试参数调用：

```json
{
  "action": "labSeedOfficial",
  "seedKey": "pizza-official-2026"
}
```

或在云函数控制台/Node 脚本里调用：

```js
wx.cloud.callFunction({
  name: 'pizzaRank',
  data: { action: 'labSeedOfficial', seedKey: 'pizza-official-2026' },
});
```

返回 `{ ok: true, count: <当前已激活数量> }` 即成功（W49 为 23；W50 自动变 26）。

`seedKey` 默认值在云函数顶部：

```js
const OFFICIAL_SEED_KEY = process.env.OFFICIAL_SEED_KEY || 'pizza-official-2026';
```

正式环境建议在云函数环境变量里设置 `OFFICIAL_SEED_KEY`，不要使用默认值。

## 4. 验证

- 云函数测试 `{ action: 'labTop', limit: 20 }` 应能看到 `official: true` 的条目
- 客户端厨艺大赛“官方精选”/热门列表应显示官方卡，右侧为「官方」而不是点赞
- 每周新增的 3 条会显示「本周新」并置顶
- 云端不可用时，客户端仍展示本地 20 条 fallback
- 重跑 seed 会更新官方条目内容，但保留已有 likes/plays

## 5. 说明

- seed 动作只应在后台执行，不要把 `seedKey` 放进客户端代码
- 官方条目不占玩家每日发布限额
- 官方条目在客户端不能被点赞；玩官方码仍会上报 `official_code_play`
