# 桥 MVP 工作总结与经验沉淀

> 沉淀日期：2026-12-16
> 覆盖链路：透出树 → 契约收口 → 契约进主线 → 桥补 TODO 缺口 → 合入 super-agent → 任务书 v1.2 校准
> 最终产物：3 个 merged PR + 任务书 v1.2（十六节，权威快照）
>
> **注（冻结范围）**：本总结冻结在 #14 桥 MVP 里程碑（任务书 v1.2、3 个 merged PR：#12/#13/#14）。任务书后续已演进至 v1.7（十七节：含 #15 阶段A+B G1~G4 验收门+doctor、#16 坑24 加固、回收箱模型 §14.5.1），权威快照见《TASK_桥MVP_v12对齐完整版.md》。

---

## 一、做了什么（成果清单）

### 三个 PR（一刀一留痕，依赖边干净）

| PR | 刀 | 内容 | 状态 |
|---|---|---|---|
| #12 | 地基1 | canonical 契约收口 router（id:string + source + treeComplete） | merged |
| #13 | 同步 | router/legacy 同步到 super-agent（Session.create→checkSessionLog 适配） | merged |
| #14 | 桥 MVP | conversation 落盘三阶段 + 三缝 + 迁移层注册点 | merged（merge commit 3416790ca4，三 commit 粒度保留） |

### 桥 MVP 三步（commit 粒度）

| commit | 阶段 | 职责 |
|---|---|---|
| 5b88d77819 | 映射层 | canonicalToConversationPayload（canonical→payload，四映射决策） |
| 4a1f4f3ede | 落盘准备层 | normalizeConversation（payload→NormalizedConversation，树保真+发号） |
| 142809bbef | 落盘+编排 | 快照/投影/墓碑/自编排 + 迁移层 hook |

### 验收实测
- vitest 17 passed；桥包 src per-file coverage 100%；build:check 2/0；tsc 绿
- 迁移层改动：仅 erasure.ts 加 registerErasureHook（4 行通用注册点，无钩子时行为逐字节不变）

### 贯通链（可用能力）
```
DeepSeek导出 → converter → canonical契约(#12/#13)
  → bridge.importConversation(桥包,#14)
    → conv_snapshot(真相,replace,树保真)
    → mem_raw派生(origin=derived,confidence≤0.5,id_map去重)
    → 轻量墓碑 + 合规擦除级联
```

### 任务书演进
v0.1（私有sidecar）→ v0.9（v12回炉）→ v0.95（完整版+方向B）→ v0.97（§13骨架）→ v0.98（§14真实接线）→ v0.99（§15 Octop）→ v1.0（A1落点纠偏）→ v1.1（三缝结论）→ v1.2（反馈校准）

---

## 二、关键决策（定了就不动摇的）

1. **落点 A1：桥自编排、桥包自持、迁移层零改动**。所有 conversation 代码住桥包，normalizeConversation 不进 portable/；TodoError 正名为"包路径有意边界"。否决 B（全进 portable，污染核心）、挂账 A2（注册表挂钩，动核心，等真实需求）。
2. **两套生命周期分离**：conversation 快照 = replace（像 git commit，快照语义）；mem_raw 派生 = append-only（记忆语义）。快照可换、记忆只增。
3. **三轴正交**：origin（恒 derived，不信 source 串）≠ trust（来源可信度，由签名定）≠ confidence（内容信度，硬封顶 0.5）。来源可信 ≠ 内容可当事实。
4. **回退机制**：拿不到真值不硬猜——currentMessageId 未指向节点→抛错；未知 role→抛错；source_version 从 source 派生不空串；timestamp 兜底但注明不表达时序。
5. **唯一跨包改动走依赖倒置**：erasure.ts 加通用注册点，桥注册回调，迁移层不反向 import 桥。

---

## 三、经验沉淀（可复用的方法论）

### A. 架构类

**A1. 依赖方向恒定"新→稳"。** 新能力（桥）依赖稳定核心（迁移层原语），核心永远不知道新能力的存在。判据：能不能随时拆掉桥而不伤核心。B 方案（往核心塞业务）之所以否，就是因为它让核心从"稳定机制"退化为"业务增长点"。

**A2. "不改核心"要划清边界，不是"禁止一切触碰"。** 加一个通用扩展口（registerErasureHook，无业务知识、无钩子时行为不变）≠ 改核心逻辑。区分标准：是否改变核心既有行为、是否携带业务知识。加注册点允许，改调度/改 schema 不允许。

**A3. 两套生命周期的数据不要塞进同一张表/同一条调度。** 快照（整体换版）和记忆（只追加）语义正交，强行合并必然产生"替换 vs 追加"的分支复杂度。独立成表（conv_snapshot vs mem_raw）各自干净。

**A4. 外来内容永不冒充本地。** 三道闸：origin 标 derived、trust 禁 local-verified（编译期 Exclude 类型兜死）、confidence 硬封顶。任何一道漏了都会让外来内容穿透成"本地已验证事实"。

### B. 实现纪律类

**B1. Fail-loud 优于静默降级。** 拿不到真值宁可抛错也不猜：currentMessageId 悬空→抛、未知 role→抛、mapImportTrust default→最低档。静默降级会让错误数据悄悄进库，半年后无从追溯。

**B2. 默认值是陷阱，语义决策要显式。** insertMemRaw 的 trust 默认 local-verified——桥若依赖默认就把外来内容盖成已验证。凡是"安全相关"的参数，一律显式传，不碰默认值。

**B3. 外来 ID 不当主键。** 外来 id 只进 id-map 查重，本地另发号（c0/c1）。否则第二源接入时 id 空间冲突。

**B4. 去重是分层的。** 会话级查快照主键、消息级查 id-map，两层键空间不同（local_id 桥内 vs mem_raw.id 自动），别混进一个去重逻辑。

### C. 文档工程类（本轮踩坑最多的隐性成本）

**C1. 规范正文必须正确，演进痕迹降脚注。** portable/ 残留路径教训：顶部挂"以本条为准"的纠偏横幅不够，TRAE 施工扫的是标题和正文路径，看到 portable/conversation-types.ts 就会照着建。正确做法：正文路径直接写对的，旧值降为变更记录脚注。

**C2. 抽取/检索到的内容要核完整性再下结论。** 那份 v1.0 反馈把 795 行的完整文档读成"缺 §1~§9"，5 个问题里 2 个是抽取截断误读。用外部材料前先验证它看到的是不是全貌，否则会被伪问题带偏。

**C3. 覆盖率口径要在验收前定义，不能等争议。** H12 "per-file 100%"没定义 branch/line/fixture 计入与否，会成为争议门。验收标准的模糊 = 未来的扯皮，预先钉死（映射纯函数 branch+line 100%、converter fixture 全覆盖、fixture 不计分母、加源不降桥覆盖率）。

**C4. 版本留痕 + 一刀一 PR。** 每次大决策 +0.0.1（或 +0.1），版本记录表记全；每个逻辑单元一个 PR。半年前后的自己/接手者靠版本表和 PR 粒度重建决策上下文。

### D. 协作类

**D1. 外部旁证用来印证方向，不照搬语义。** Octop .hmpkg 印证了"流水线/参数化/双版本/只追加日志"四个判断，但它的 replace 覆盖语义比我们的 supersede 弱——借鉴不照搬，且要能说清"我们为什么更严"。

**D2. 砍需求看边界而非看功能。** importArchive 挂账：它是两行胶水（converter.convert + bridge.importConversation），属上层编排，塞进桥会破"只认 canonical"边界。判断依据不是"要不要这个功能"，而是"它该不该住在这一层"。

---

## 四、留给下一步

- **优先还债**：bridge doctor（G1 增量导入 ≡ 全量重投影）做成可执行断言——守卫"增量不产生重复/漂移"这条最易悄悄坏的语义。
- **压力测试**：接第二源（ChatGPT/Claude converter），验证"接第二源桥零改动、只加 converter"初心是否真成立。
- **触发式挂账**（11 条，无真实需求别动）：legacy 完整树、kind 松绑、包名去 deepseek- 前缀、sourceVersion 细粒度、快照换版历史等。

---

## 五、一句话总纲

> **方向对了就守死边界，拿不到真值就 fail-loud，文档正文写对的而非贴补丁，每个决策留痕可追溯。** 整条线的质量不在"做完了"，而在"依赖边干净、核心零污染、外来不冒充、半年后仍可重建上下文"。
