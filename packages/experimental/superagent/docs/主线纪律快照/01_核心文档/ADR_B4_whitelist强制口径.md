# ADR-B4 · whitelist 强制口径：桥为唯一强制点，绕桥直调 invoker 不支持

> **状态**：已决策 ✅（2026-12-18）　| **基线**：`super-agent`　| **关联**：封版归档 §四①、经验总结、skill `dsh-external-api-integration`
> **性质**：架构决策记录（ADR）。把"发现① whitelist 声明式未强制"从待办缺口结案为**显式设计选择**，供 B 接 harness 时直接引用。

---

## 上下文

whitelist 当前有两层存在：

- **声明层**：`TOOL_WHITELIST`（`mcp__octop-memory__*` 六工具清单）+ `createToolInvoker` 构造时的自检。**声明式，不运行时过滤**。
- **强制层**：桥 `resolveWhitelistedTool()`——把逻辑名解析成完整注册名，**只有走桥才经过这里**。

C 档1 侧证已实证：`createToolInvoker` 不做运行时过滤，**绕过桥直调 invoker 可穿透 whitelist**（传任意工具名都放行）。

因此现状的"whitelist 未强制"其实是：**走桥 = 被强制；绕过桥直调 = 不设防**。这不是 bug，是信任边界的落点问题。B2 接 harness 前必须拍定这条边界。

## 决策

**维持"不强制"，并把信任边界显式化。三条：**

1. **桥 `resolveWhitelistedTool` 是唯一的 whitelist 强制点。** 正规消费路径只走桥方法（`capture`/`recall`/`get`/`save`），走桥即合规。
2. **`createToolInvoker` / invoker 层不做运行时 whitelist 过滤。** invoker 是通用管道，不承载策略。
3. **"绕过桥直调 invoker"明确列为不支持的用法（unsupported）。** 它是逃生舱，非生产路径，行为与安全性不保证。

> 一句话：**不强制 = 固化现状 + 显式声明边界 + 把绕桥直调定性为不支持**。唯独**不实现** invoker 层强制代码（YAGNI）。

## 理由

| 维度 | 不强制（本决策） | 强制下沉到 invoker（备选，否决） |
|---|---|---|
| 职责 | 桥管边界，invoker 保持通用管道 | invoker 承担策略，职责混淆 |
| 灵活性 | 保留逃生舱（调试/特殊路径） | 一刀切，合法特殊调用也被阻断 |
| 复杂度 | 零新增代码 | invoker 塞白名单逻辑，与桥双点强制易不一致 |
| 风险面 | 调用方绕过桥误用（见"后果"缓解） | 为内部可信代码加防御，买几乎不发生的风险 |

**核心论据**：本线调用方（harness / example）都是**内部受信任代码**，非不可信第三方。为内部信任代码加运行时防御，是用复杂度换一个近乎零概率的风险，不划算。桥已是唯一正规入口，单点强制足够。

## 后果

**正面**
- 三条产品发现（① whitelist / ② C8 isError / ③ save 缺口）**全部结案**，无悬挂待办。
- B2 接线简化：**走桥即合规，harness 侧不重复造 whitelist 校验代码**。
- 信任边界对后人透明，避免"以为声明了 whitelist 就全局生效"的误解。

**负面 / 风险（已缓解）**
- 风险：调用方绕过桥直调 invoker，可能传非白名单工具名。
  - 缓解①：文档把"绕桥直调"定性为 **unsupported**，责任清晰——出问题归调用方。
  - 缓解②：桥 `resolveWhitelistedTool` 命中时可选打 debug 日志（可观测，不阻断），出问题时可追溯"调用走没走桥"。
- 缓解③（方向记录，不实现）：若将来出现**不可信调用方**（如外部插件），强制点下沉到 invoker 的改造路径 = 在 `createToolInvoker` 的 execute 入口加白名单校验。此路径仅记方向，**当前不写代码**。

## 落地清单

- [ ] 文档定性：封版归档 §四① + 经验总结，"发现①"→"已决策：桥为唯一强制点，绕桥直调不支持"
- [ ] 代码注释：`createToolInvoker` / `TOOL_WHITELIST` 处加"声明式清单，运行时强制点在桥 `resolveWhitelistedTool`；invoker 不过滤，绕桥直调 unsupported"
- [ ] （可选）桥 `resolveWhitelistedTool` 加 debug 可观测标记
- [ ] 文档声明：绕桥直调 invoker = 不支持用法（逃生舱，生产走桥）
- [ ] 记录未来切换路径（本 ADR 已含，不写代码）
- [ ] 台账：B4 从"需产品决策"→"已决策：不强制，固化现状"

## 与 B 其他子任务的关系

```
B1 example 升 dep          ── 机械
B2 harness 入口接线        ── 走桥即合规，不在 harness 重复造校验（本 ADR 的直接收益）
B3 A-full 真 DSH 验 wiring ── 需真 DSH 环境，独立
B4 whitelist 口径          ── 本 ADR：已决策不强制
```

B4 定了"不强制"→ B2 接线直接调桥方法，无需额外校验层。

---

> **决策一句话**：whitelist 强制点唯一落在桥 `resolveWhitelistedTool`；invoker 不过滤；**绕桥直调 invoker 是不支持用法**。不写强制代码，把边界显式化、可观测化，未来不可信调用方出现时再论下沉。
