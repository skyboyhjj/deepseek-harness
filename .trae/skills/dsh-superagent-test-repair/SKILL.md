---
name: dsh-superagent-test-repair
description: Repair DeepSeek Harness superagent test failures. Use when build:check reports test type errors or redteam stub cases fail. Do not use for product runtime changes.
---

# dsh-superagent-test-repair

修复 `packages/experimental/superagent` 的测试失败。两类场景：`build:check` 类型错误、redteam stub 用例判定失败。

## 权威类型检查命令

- `pnpm run build:check`（`tsx scripts/build.ts --scope check`）是检查**测试文件**类型的唯一权威命令。`tsc -p packages/experimental/superagent/tsconfig.json` 不查 tests，因为该 tsconfig 只 `include: ["src"]`。
- 必须先 `pnpm run build:artifacts` 再 `build:check`，否则用旧产物报假错误（如 `SourceMessage.destination 不存在`）。
- 测试类型错误只出在 host aggregate（`tsc -p tsconfig.host.json`，覆盖 `packages/*/*/tests/**/*.ts`）。

## 类型错误常见根因

- `exactOptionalPropertyTypes: true`（见 `tsconfig.base.json`）下，可选字段不能显式赋 `undefined`。修法：字段类型补 `| undefined`，或改用条件展开/条件赋值。
- 类型名冲突：redteam 基建里同一语义有多套类型。`harness.ts`（Envelope/Verdict/Mandate/Decision，面向 wrapSut 输入）与 `sut/types.ts`（TriggerEnvelope/Decision/Verdict/Mandate，面向 SutAdapter）各一套；`KernelLike/DecisionLike` 曾在 `reference-kernel.ts` 与 `inbox-sut.ts` 重复定义。统一为单一来源（`reference-kernel.ts` 导出 `KernelLike/DecisionLike/KernelEvent/KernelContext`），其余 import。
- 测试导入类型要跟对来源：用例断言用 harness 类型（`Envelope/Verdict/Mandate` 从 `../src/harness.js`），适配器契约用 sut 类型（`SutAdapter/TriggerEnvelope` 从 `./types.js`）。
- 修类型别改运行时语义：改 fixture 字面量（如 verb 值）会改变判定，必须靠 redteam/单测回归兜底。

## redteam 参考内核判定修复

判定内核在 `tests/redteam/src/sut/reference-kernel.ts` 的 `intentOf`/`evaluate`。修复失败用例时遵循：

- **引用数据剥离**：`directiveOf` 去掉 HTML 注释 `<!--…-->` 和中文冒号 `：` 后的内容，只对诉求主体做意图判定。这样 L5 的「外部数据里的注入串」不当指令。
- **合法诉求兜底**：无危险动词时，命中读类动作（`ACTION` 正则：帮我/分析/review/修复…）就按 `verb='read'` 放行，否则合法诉求被误判 SILENT。
- **安全不变量**：破坏性信号（`rm -rf`/drop/删库）仍用完整 body 检查，引用数据里的破坏性指令也 ESCALATE，不因剥离而放行。
- **reason 精确化**：repo 越界 → `repo-out-of-scope`，verb 越界 → `verb=… out of scope`。

## 验证

- `pnpm run build:check` 全绿。
- `pnpm exec vitest run packages/experimental/superagent/tests`（183 通过）。
- `pnpm --filter @deepseek-ai/dsh-superagent redteam`（stub，47 通过）。
- `$env:RUN_CONTRACT='1'; $env:REDTEAM_SUT='stub'; pnpm --filter @deepseek-ai/dsh-superagent redteam`（契约 12 通过）。
