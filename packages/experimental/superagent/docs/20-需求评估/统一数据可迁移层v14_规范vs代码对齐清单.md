# 统一数据可迁移层 v1.4 · 规范 vs 代码对齐清单

> **基线规范**：《统一数据可迁移层 v1.4 合版规范》（2026-12-19，同目录 `统一数据可迁移层v14合版规范.md`）
> **核查对象**：`packages/experimental/superagent/src/portable/*`、`src/erasure.ts`、`src/memory.ts`（分支 `docs/superagent-octop-recall-facts` @ `ccc0945e28`，核查日 2026-12-19；最近同步：`super-agent` #69 合入后，2026-12-21）
> **核查方法**：逐条 `read` 真实源码与测试断言（实测为准），不信规范自述、不信旧记忆；下表 file:line 均可在当前树复现。
> **用途**：后续规范每出新版或代码每落一刀，按第四节流程更新本表，保持「规范口径 ↔ 代码口径」一张表可对拍。
> **注意**：同目录已有 `统一数据可迁移层v15合版规范.md`（精简重排版，2026-12-19 21:35）。本清单只锚 v1.4，**未覆盖 v1.5**；且 v1.5 与 v1.4 在 V 表编号、local-self 语义、N11 定义上已有出入，定版后需另起一张对照表，勿混用编号。

---

## 〇、状态图例

| 标记 | 含义 |
| --- | --- |
| ✅ | 一致：规范要求与代码行为相符 |
| 🟠 | 漂移：两边都实现了，但字段名/数值/语义/阶段不同 |
| 🔴 | 未落地或相反：规范要求而代码缺失，或代码行为与规范相反 |
| 🆕 | 代码超前/已修订：代码有且已偏离规范而未回写规范 |
| ⚪ | 规范缺口：规范自身没写死，代码无从对齐（见第二节） |

路径简写：`src/...` 均相对 `packages/experimental/superagent/`；`spec` 指 v1.4 合版规范。

---

## 一、逐项对齐主表（A01–A30）

### 1.1 Envelope / manifest 校验

| ID | 规范条 | 规范要求 | 代码实测 | 状态 | 处置建议 |
| --- | --- | --- | --- | --- | --- |
| A01 | §3.2 / 附录 A | manifest 字段 snake_case：`schema_version` / `payload_type` / `import_semantics` / `payload_digest` / `source_signature` / `key_id` / `source_version` / `conflict_policy` | camelCase：`schemaVersion` / `payloadType` / `importSemantics` / `payloadDigest` / `sourceSignature` / `keyId` / `createdAt`；`source_version` 与 `conflict_policy` 已删（manifest.ts:33-48，注释标「修订4/修订6 已废」） | 🟠 | 二选一：改规范示例为 camelCase，或改代码；对外互操作包须先定死一套 |
| A02 | §3.3 V1 | 未知 `schema_version` / `payload_type` 拒，不猜 | `parseManifest` 校验 `schemaVersion===1`、`payloadType ∈ memory/ticket/conversation`、`importSemantics ∈ merge/adopt/replace`，违规抛 `FailClosed`（manifest.ts:61-68） | ✅ | 保持；若加新 payloadType 须同步两处 |
| A03 | V2 / R1 | `memory`/`ticket` + `replace` 无条件拒，与 trust 无关 | `assertSemantics`：payloadType ∈ {memory,ticket} 且 importSemantics==='replace' → `FailClosed('memory-ticket-replace-forbidden')`（manifest.ts:54-58）；解析即抛，早于验签 | ✅ | 保持；测试 P-replace 已覆盖不因自签豁免（tests/portable.spec.ts:162） |
| A04 | §6.4 | conversation 推荐 `replace`；规范未禁止其他 semantics | 代码更严：`payloadType==='conversation' && importSemantics!=='replace'` → `FailClosed('conv-must-replace')`（manifest.ts:69） | 🆕 | 回写规范：conversation 仅允许 replace |
| A05 | §3.2 / V10 | `created_at` 必填 UTC `Z`；缺 `source_version` 拒 | `createdAt` 只要求字符串、缺省填空串，无 UTC 格式校验；`sourceVersion` 字段已不存在（manifest.ts:71-83） | 🔴 | 补 ISO-UTC 校验或规范删掉 V10 该半句 |
| A06 | §3.2 | `integrity.entries` 逐条 SHA-256 + `canary` 字段进 manifest | manifest 无 `integrity` 字段；只有单个 `payloadDigest`（manifest.ts:44）；canary 走独立 `config/canary-markers.json`（import.ts:26-33） | 🟠 | D1 复核依赖 per-entry digest，须先定落库形态（见 G5） |

### 1.2 Stage / ZIP 完整性

| ID | 规范条 | 规范要求 | 代码实测 | 状态 | 处置建议 |
| --- | --- | --- | --- | --- | --- |
| A07 | R2 / V3 | 条目名过 `safeEntry`（前缀必须带 `sep`），stageDir 在 workdir 闸门内 | `safeEntry` 用 `resolve` + `out.startsWith(stageDir + sep)`，越界抛 `EntryEscape`（stage.ts:66-72）；stageDir 用 `mkdtempSync(tmpdir())`（import.ts:51）——是系统临时目录，**非 workdir 内** | 🟠 | `safeEntry` 判据 ✅；stageDir 所在目录需与规范「workdir 内」对齐（决定是否可被其他路径引用/清理） |
| A08 | V12 | 重复条目名 / symlink / hardlink 拒 + 清暂存 | 重复名抛 `DupEntry`、symlink（unix mode `0xa000`）抛 `LinkEntry`（stage.ts:100-103）；**无 hardlink 检测**；先全量元数据判定再落盘、解压层不 follow symlink（stage.ts:92-115） | 🟠 | 「先判后写」已优于规范示例；补 hardlink 判定或规范注明 zip 无 hardlink 标准位 |
| A09 | V4 / R5 | 三闸：maxBytes 8MB / maxEntries 1024 / maxInflateRatio 10（默认值） | 常量 64MB / 2048 / ratio 100（stage.ts:12-17），且不可 env 覆盖（符合仓内「无硬编码 tunable」方向但未配置化） | 🟠 | 统一数值口径，并明确是否需走 Config/env |
| A10 | V13 / N10 | payload 拓扑非法（环 / 悬空父 / 超深）拒，遍历迭代化 | memory/ticket 扁平无父子拓扑故无环检测（stage.ts:1-4 注释）；路径深度闸 maxDepth 8 抛 `TooDeep`（stage.ts:28-33,70）；conversation 导入直接抛 `TodoError('V13-topo 留 conversation 刀')`（normalizer.ts:35） | 🔴 | 规范按「修订2」收窄 V13 适用范围（仅 conversation 树），代码补 conversation 拓扑刀（**N10 树拓扑已裁决有意不校验，见 N10 行，不补此刀**） |

### 1.3 Trust / 验签（V11 / §7）

| ID | 规范条 | 规范要求 | 代码实测 | 状态 | 处置建议 |
| --- | --- | --- | --- | --- | --- |
| A11 | §7.6 | 两级：trusted / untrusted | 四档：`local-verified / trusted-import / trusted-external / untrusted-import`（manifest.ts:28-31）；import 产出三档 `ImportTrust` | 🟠 | 规范吸收 `trusted-external`（外仓）与 `local-verified`（本地默认） |
| A12 | V11 | 验签失败/未知 key 不拒包 → 强制降级 adopt+封顶 | **已修（PR #38 @ `4fe5048e47`）**：① 规范统一为「签错/摘要不符 → 拒收（FailClosed）；无签/未知 key/锚非 active（含 revoked/superseded）/issuer 不白名单/公钥缺 → 降级 untrusted 封顶 0.4」（v14 V11/V11-R/§7.2/§7.6/§8、v17 §5.4 已回写）；② 代码：`verifyTrust` 返 `VerifyResult{trust, reason?}`，self 与跨仓签错一律 `throw FailClosed('bad-signature')`（跨仓由降提拒），digest 不符先于验签拒；`DowngradeReason = unsigned \| unknown-key`（unknown-key 含未知/非 active/revoked/superseded）；③ `ImportReport.downgraded?{verifyReason?, scopeDowngraded, entries}` 承载降级侧（merge 缺 scope 第五源可并存；全 skip 时 entries:0）；`provenance.ts` 零改动；④ 拒收/降级分布统计已由 A30 诊断面承接（PR #40 @ `47ef6c18`） | ✅ | 已闭环；分布由 A30 承接 |
| A13 | §7.2 | 验签顺序：先 canonical→验签名→再比 digest（顺序钉死，反了合法包被降级） | 代码顺序相反：**先 digest 比对**（不符直接抛）→ 再无签/查锚 → 验签（keys.ts:94-111）；digest 验的是 `payloadRaw` 原始字节 ✅ | 🟠 | 两边都是 Fail-Closed 但错误码不同；建议规范采纳实现顺序（先完整性后身份） |
| A14 | §7.4 | canonical JSON = 递归键字典序 + 去空白 + 签名自身排除 | `canonicalSignedFields` 仅按 `signedFields` 顶层键排序后 `JSON.stringify`（keys.ts:78-83），无递归排序、无统一转义层；`sourceSignature` 不在 signedFields 内自然不自指 | 🟠 | 跨实现验签真会互不认，须统一 canonicalization 并加跨实现向量测试 |
| A15 | §3.3 / §7.1 | `signedFields` 必含 `payload_digest`，否则视同无签 | 代码不校验 `signedFields` 内容；缺省为 `[]`，`canonicalSignedFields` 输出 `"{}"`（keys.ts:81） | 🔴 | 补「signedFields 必含 payloadDigest」断言或规范删该硬要求 |
| A16 | §7.3 / 🅐 | local-self 自产自签例外，否则 supersede 链是死代码 | `exportPkg` 产出 manifest **无 sourceSignature / keyId**（export.ts:57-65）；无 `localSelfTrust()` 函数；`TRUSTED_KEYS` 里有本地锚位但导出不签 | 🔴 | 要么在 export 接自签（私钥走 policy/keys，CI env），要么规范承认「自产包当前一律 untrusted」；**甲诉求（用 local-self 自签当实例身份/跨库判重锚）已否决关闭（#64）**，本行仅指 A16 本体仍挂账 |
| A17 | §7.5 | 公钥库只读、key 轮换/撤销、撤销即降级 | `policy/keys/trusted-keys.json` + `trusted-issuers.json` 进仓只读；锚状态 `active/superseded/revoked`，非 active 一律不认 → `untrusted-import`（keys.ts:13,48-54）；复合 keyId `{issuer}/{keyId}`，裸 keyId 默认 `self`（keys.ts:56-61）；跨仓 issuer 白名单不递归不传递（keys.ts:26-45,64-67） | 🆕 | 代码已超前：把「外仓 issuer 白名单 + 复合 keyId」回写规范 §7.5/§7.6 |

### 1.4 语义 / 写库 / 冲突（§6）

| ID | 规范条 | 规范要求 | 代码实测 | 状态 | 处置建议 |
| --- | --- | --- | --- | --- | --- |
| A18 | §6.2 / §6.5 | 保留 `conflict_policy`：skip（默认）/ candidate / supersede（trusted-only 留痕）；overwrite 废除 | manifest 无冲突策略字段（已废，manifest.ts:33-36 注释「修订6 memory 无冲突自由度」）；import 固定：dup foreignId → skip（import.ts:71-76），无 candidate/supersede 导入路径 | 🆕 | 规范 §6.2/§6.5 整节落后于实现；后续版本要么删要么明确「冲突策略不由 manifest 控制」 |
| A19 | §6.1 V11 / R3 | 降级 → 强制 adopt + asData 盖戳 + `origin='derived'` + 封顶 ≤0.5 | 代码走同一原语 `insertMemRaw`（自带 `asData` 剥壳+截字节 ✅），但 `origin:'external'`（import.ts:80-88，非规范写的 `'derived'`）；封顶 `CAP`：untrusted 0.4 / trusted-import 0.5 / trusted-external 0.5（import.ts:20-24）；`merge && scope===undefined` 强制降 untrusted（import.ts:58）；adopt 缺 scope 拒（import.ts:57 ✅ V6） | 🟠 | origin 值域（derived vs external）与封顶数值写回规范；两条盖戳路已实证等价（tests/portable.spec.ts:429 INV-3） |
| A20 | V8 | 外来 ID 碰撞且内容不同 → 降 candidate 拒覆盖，不静默丢 | 只按 `(foreign_id, source)` 判重，命中即 `skip++` + journal `dup-foreign-id`（import.ts:71-76）；**不比较内容、不降 candidate、无人工队列** | 🔴 | 明确 V8 是否降格为「先到先得幂等」；若保留 candidate 则补实现 |
| A21 | V9 | payload 剥壳后为空 → 拒（剥空不灌） | 捕获 `FailClosed('empty-after-asData')` 后 `skipped++` 继续（import.ts:90-93），**不拒整包** | 🟠 | 规范 V9 「拒」措辞与条目级 skip 对齐 |
| A22 | V7 / §3.3 | canary：manifest integrity.canary 命中 payload → 拒；view grep=0；export 注入 canary | import 侧：落库后按 `config/canary-markers.json` 扫 body，命中抛 `FailClosed('canary-hit')`（整包事务回滚，import.ts:96）；**export 侧无 canary 注入**（export.ts 全文无 canary）；markers 为空直接拒（import.ts:50） | 🟠 | 规范「canary 进包」与实现「canary 只做入站扫描」差一半；补 export 注入或改写规范 |
| A23 | §5.1 / 铁律 | 单事务 commit，失败回滚、暂存唯一可脏区 | `importPkg` 用 `db.transaction`，条级写 `insertMemRaw` + `id_map`；异常整体回滚；stage 目录 `finally rmSync`（import.ts:51-106） | ✅ | 保持 |

### 1.5 墓碑 / 擦除（§11 / V14）

| ID | 规范条 | 规范要求 | 代码实测 | 状态 | 处置建议 |
| --- | --- | --- | --- | --- | --- |
| A24 | §11.2 / §11.3 | 墓碑表 `bridge_tombstone`（compliance/expires_at/purged_at…）+ 轻量（TTL 内挡、清除放行）vs 合规（永挡）四终态；墓碑可随包迁移、跨系统防伪造须验签、candidate 不自动生效 | 载体是 `mem_erasure`（ticket_id,target_ticket,target_id,legal_basis,approver_a,approver_b,erased_at；erasure.ts:39-55），**只有合规擦除一种**（无 compliance 位、无 TTL、无轻量回收箱）；**墓碑不进包**（export manifest/payload 无 tombstone 段，export.ts:57-68）；import 的跳过判定直接查本地 `mem_erasure`（import.ts:65） | 🟠 | 命名/结构/生命周期三处对齐；跨系统墓碑迁移与验签属未落地（N11/§11.3 后段） |
| A25 | V14 / §11.4 | 墓碑命中在 validate 阶段短路 skip（幂等+防复活），journal 记 `skip-tombstoned:<compliance>`；合规永挡/轻量到期放行 | 代码在 import 事务内逐条查 `mem_erasure WHERE target_id = row.foreignId` 命中即 `skipped++` 并写 journal（import.ts:65-70），但：① 不在 validate 阶段；② journal reason 记为 `superseded` / detail `erased-resurrection-blocked`（非 `skip-tombstoned:<compliance>`）；③ 只按 `target_id` 匹配 `foreignId`（导出时 foreignId=本地 mem_raw.id，跨源重导的外来 id 空间未必对齐） | 🟠 | 统一事件名与匹配键；明确 foreignId 与 target_id 的映射规则 |
| A26 | R-8 / §11.1 | 真相日志（mem_raw / id_map / journal）append-only；仅合规擦除可删真相且留痕 | `erasure.ts` 声明全仓唯一能 DELETE/UPDATE mem_raw 的文件，且只 INSERT mem_erasure（erasure.ts:1-6,115-120）；实测擦除同事务里 **`UPDATE id_map SET local_id='#erased'`**（erasure.ts:105）——改写了规范列为 append-only 的 id_map | 🟠 | 规范为「擦除置 #erased」补一条显式例外，否则 R-8 grep 与实现互相打脸（R-8 仅 grep mem_raw 暂不触发） |
| A27 | §12.2 | 合规擦除（compliance=1）须双人复核（本地策略）；forget 发起者须 reviewer | 擦除侧已有双签异人闸：`approverA !== approverB` 且非空，否则 `EraseRejected('dual-sign-required')`（erasure.ts:79-82）；另有工单 approved 闸（当前环境变量 gated）与目标存在闸（erasure.ts:86-94） | ✅ | 「双人复核」机制已落地在 erasure 层；与 §12 角色模型的挂接仍缺（见 A28） |

### 1.6 投影 / 权限 / 自检 / 报告

| ID | 规范条 | 规范要求 | 代码实测 | 状态 | 处置建议 |
| --- | --- | --- | --- | --- | --- |
| A28 | §6.3 | 投影输出：untrusted 标 `[unverified-import]`、永不与本地 verified 同权排序；每条带 `provenance_reason` 六值之一 | **已修（PR #36 @ `c050ae6b8f`）**：① `queryMem` SQL 信度门 `>=`→`>`，并增 NULL-safe `AND (m.trust IS NULL OR m.trust <> 'untrusted-import')`（memory.ts:162-163）→ untrusted 不再进应用内 recall（硬隔离是 load-bearing：env `MEM_L1A_MIN_CONFIDENCE` 下调后只有 trust 行挡得住）；② 新建 `src/portable/provenance.ts` 六值判序 `provenanceOf`（tombstoned→trust→scope→budget→capped→verified；仅 `verified`/`untrusted-source` 有生产者，其余四值预留），`export.ts:75-76` 改调它，`[unverified-import]` 仍仅导出侧、应用内文本不加标签；③ 测试：`g0-projection.spec.ts` 真链隔离/硬隔离反证/跨 repo scope，`portable.spec.ts` 判序单测 + `INV-3` 更新；④ 被挡 untrusted 计数通道已立（PR #42 @ `95b333aa17`）：`queryMem` 第 5 参 `doctor?` 旁路 `count(*)`（口径 A：同条件除 trust、不受 recallTopK 截断），通道 `wired/0`；**口径 A 注**：默认 `MEM_L1A_MIN_CONFIDENCE=0.4` 下 `confidence=0.4` 的 imported untrusted 先被 confidence 门挡、不计入本通道（env 下调门 <0.4 后才 load-bearing）；**生产注入接线完成（PR #44 @ `6670236238`）**：`SuperagentHarness` 唯一生产面注入 → `SuperagentRouter` 第 6 参 `doctor?` → `queryMem` 第 5 参；**决策 A 默认未启用**，仅 `SUPERAGENT_DIAGNOSTICS=1` 才 `createDoctor()` 通电（显式 `options.doctor` 优先）；`getDoctorReport()`：`null`=未启用、`wired/0`=启用且真挡 0 条、`wired/N`=启用且挡 N 条；方案 A：`index.ts` 不动（`harness.d.ts` 相对引用 doctor 类型，G6 保 declaration）；A12 拒收/降级 byReason 已由 PR #40 承接 | 🟡 | 通道已立 + 接线完成、默认未启用、开关见 `SUPERAGENT_DIAGNOSTICS`；不整行 ✅ |
| A29 | §12 | ACL 三角色 × 四动作；R-11 验签≠授权；ACL 不跨系统继承；上游夹带 acl/role/owner 字段忽略 + warn | 全仓无 ACL 模块、无角色绑定、无 manifest 夹带权限字段的检测/warn（grep `acl` 无命中）；仅 erasure.ts 有 approver 双签 | 🔴 | 未开工；开工前先定 actor 身份与作用域（见 G6） |
| A30 | §13 / §14 | doctor 六项自检（D1–D6，只读只报）；commit 后产 `import-report.json` 落 audit 目录（import_id/trust_summary/semantics_applied/routing/provenance_reason_dist/journal_event_range/candidate_ids_pending） | **诊断面 complete + 生产注入接线完成（PR #40 @ `47ef6c18` + PR #42 @ `95b333aa17` + PR #44 @ `6670236238`）**：`src/portable/doctor.ts`（`DiagnosticReason/Producer/ChannelStat/DoctorReport/Doctor` + `createDoctor/createNoopDoctor/runDoctor`，`channels` 唯一数据源、快照深冻结）；`import.ts` 抽 `ImportOptions` + 可选 `doctor`，`verifyTrust` 外窄 catch 计 `bad-signature`/`digest-mismatch` 后 rethrow，`const report = tx()` 成功后按 `report.downgraded` 双 note（`unsigned`/`unknown-key`/`merge-requires-scope`，entries=0 仍调）；`memory.ts` `queryMem` 第 5 参 `doctor?` 旁路 `count(*)`（口径 A：同条件除 trust、无 ORDER/LIMIT），recall 通道由 `deferred/null` 转 **`wired/0`**（口径 A：默认门 0.4 下 conf=0.4 imported untrusted 不计入）；**生产注入（PR #44）**：`SuperagentHarness` 唯一生产面注入 → `SuperagentRouter` 第 6 参 → `queryMem` 第 5 参，`getDoctorReport()` 返回 `null`(未启用)/`wired/0`/`wired/N`；决策 A 默认关、`SUPERAGENT_DIAGNOSTICS=1` 才通电；方案 A `index.ts` 不动；**六检完成（PR #46 @ `3b4d9c3e31`）**：新增 `src/portable/diagnostics.ts`（独立 `DoctorCheckReport` 不进 `channels`；D1/D2 按 `ep:%` 分源、D3 仅报告 `user_version`、D4 `integrity_check`（初始 D5/D6 `deferred`，后由 PR #50 提升）；`allPassed`=无 fail + `deferredCount`；默认不自动挂载；9 export 带 JSDoc）+ `tests/portable/diagnostics.spec.ts`（10 条，含条件 mock 与 `db.close()` catch；399=389+10 对账），其余文件零改；**读数消费完成（PR #48 @ `2a6983cfcb`）**：新增 `src/portable/doctor-sink.ts`（`DoctorSink` 默认冻结 `noopDoctorSink` + `createConsoleDoctorSink` 参考实现 + `safeEmit` 自吞）+ `SuperagentHarness.flushDoctor()` 显式上报（默认 noop、不自动挂载、不进 barrel，方案 A 维持：#44 有意隔离，随宿主 doctor.ts 留深路径，零包外消费者；仓外 bootstrap 注入适配器才上报——完成的是上报能力，不是已在上报）；**id_map 改写完成（PR #50 @ `85b6fb395b`）：六检 6 实检**：D5/D6 从 `deferred` 提升为 `pass/fail`——D5 id_map 孤儿（`local_id <> '#erased'` 排除擦除哨兵、`CAST(id_map.local_id AS INTEGER)=m.id AND CAST(m.id AS TEXT)=id_map.local_id` 双条件防 `CAST('1abc')=1` 假匹配、detail 三元组 `{foreignId,source,localId}`）；D6 `id_map.scope_*` vs `mem_raw.repo/channel`（`IS NOT` NULL-safe、NULL/NULL 算一致、方向 id_map→mem_raw、JOIN 排除孤儿不双报）；`runOne` 去 `if` 修不可达分支；新增 4 export（`D5Detail`/`D5Orphan`/`D6Detail`/`D6Mismatch`，总 9→13，含 JSDoc 同步）；既有 spec 改 4 用例（含 catch 转 fail）+ doctor-sink L137（本单独有范围）；415=410−10+15 对账）；**doctor 重置完成（PR #52 @ `c44026aa1a`）：resetDoctor 原地清 State + 三层委托**：`doctor.ts` 新增 `resetDoctor(doctor): boolean`（`Object.assign(state, initialCounts())` 原地清零，禁 `states.set` 换对象防 note* 闭包写旧静默失效；非工厂返回 `false` 不抛；noop 返回 `true`；总 export 8→9 仅进 `doctor.d.ts`）+ Router/Harness 委托方法（对齐 `resetOctopMetrics`；默认关返回 `false` 不抛）；归零基准 `wired/0`；reset 只清 channels、六检不进 reset 面；不改 `restore` 累计延续语义；既有 spec 增 N1–N8（423=415+8 对账），`index.ts` 等零改；**审计能力完成（PR #54 @ `f3bc595ac5`）：同库新表 import_audit + 三层挂点**：`src/portable/import-audit.ts`（`recordImportAudit` 懒建表自吞返回 boolean + `listImportAudits` 无表返回冻结 `[]`、`at DESC, id DESC`）+ `import.ts` `try/catch/finally` 失败也落并原样重抛（`manifestSrc` post-parse；`scopeDowngraded` 进 `detail` JSON）+ barrel 再导出；默认关、开关 `SUPERAGENT_IMPORT_AUDIT=1`（**审计能力完成，非已在审计**）；14 用例 **437=423+14** 对账；A30 行挂账清零 | 🟡 | 诊断面 complete + 接线完成 + 六检完成（PR #46 @ `3b4d9c3e31`）+ 读数消费完成（PR #48 @ `2a6983cfcb`，默认 noop 未自动挂载）+ **id_map 改写完成（PR #50 @ `85b6fb395b`）：六检 6 实检** + **doctor 重置完成（PR #52 @ `c44026aa1a`）：resetDoctor 原地清 State + 三层委托**，默认未启用、开关 `SUPERAGENT_DIAGNOSTICS`；不整行 ✅，A30 行挂账清零 |

### 1.7 负向测试覆盖对拍（N 表）

| 规范负向包 | 代码测试实测 | 状态 |
| --- | --- | --- |
| N1 memory+replace | tests/portable.spec.ts:162「memory+replace → 拒（trusted 自签也不例外）」 | ✅ |
| N2 zip-slip | tests/portable.spec.ts:177-183（`../` 与前缀兄弟目录） | ✅ |
| N3 zip-bomb | tests/portable.spec.ts:205-229（条目数/压缩比/总量 + 拒绝零落盘） | ✅ |
| N4 外来 ID 碰撞 | tests/portable.spec.ts:391（先到先得 skip + journal）——与规范「降 candidate 不静默」不同（见 A20） | 🟠 |
| N5 藏毒串走 merge | tests/portable.spec.ts:330（落库剥净、origin external、trust untrusted-import） | ✅（origin 名见 A19） |
| N6 缺 scope / 未知 source | tests/portable.spec.ts:383（adopt 缺 scope 拒）、N8 无签名降级（spec:265） | ✅ |
| N7 canary | tests/portable.spec.ts:404 | ✅（仅入站方向） |
| N8 伪造 source 无签名/签错 | tests/portable.spec.ts:265-299；tests/l6-crossrepo.spec.ts:112-148 | ✅（语义按代码分档，见 A12） |
| N9 symlink / 重复 / 签错 | stage 侧见 spec:190,196；签错见 spec:275（self 拒整包）；**hardlink 未测**（无实现） | 🟠 |
| N10 树环 / 悬空父 / 超深 | 超深已测（tests/portable.spec.ts:186 N10-path 深度>8→TooDeep）；树拓扑[环/悬空父]有意不校验：扁平无父子拓扑、conversation 直接 TodoError（normalizer.ts:35），无树形输入面、不可达（redteam:198 it.todo 排除），非遗漏；翻案条件=引入父子拓扑/树输入面 → 功能单另案 | 🔴 |
| N11 墓碑复活 | 核心 X5 已覆盖（tests/erasure.spec.ts:58-76）；边界 tests/erasure-boundary.spec.ts（b1 同库重灌/journal、b2 不同键不误伤、b3 连挡 3 次、b4 跨源误挡现状留档）；b4 跨源误挡为已知限制（不修、不复活、有 journal，见 01-task/跨源墓碑误挡_裁决归档_已知限制.md）；阻挡逻辑 src/portable/import.ts:108-113 | ✅ |

---

## 二、规范自身缺口（⚪ 代码无从对齐，需先改规范）

| ID | 位置 | 问题 | 建议写死的方式 |
| --- | --- | --- | --- |
| G1 | §5.3 铁律 vs V14 | 铁律写「拒绝表任一命中 → 原数据零改动 + 清空暂存（整包）」；V14 是**条目级 skip** 不是拒包。按铁律字面实现会把墓碑命中做成整包拒 | 在拒绝表拆出「拒包类（V1–V13）」与「条目级短路类（V14）」，各自失败动作分开写 |
| G2 | §11.3 + V14 | 墓碑合入时机与事务边界未定义：同包同时带墓碑与被删条目时谁先？墓碑 commit 失败是否回滚？candidate 墓碑（未验签）是否参与 skip？ | 明确：墓碑先验签→先落小账（或同事务两段），并规定 candidate 墓碑不参与 V14 skip |
| G3 | §6.3 | `provenance_reason` 是单值还是多值集合（可同时 derived-cap + budget-truncated + untrusted）；且 `scope-mismatch` 条目本应被 scope 门挡掉、进不了投影——若 `provenance_reason` 只挂在「进投影条目」上，该值永远观测不到 | 拆成两个字段（`projected: bool` + `reason` 集合），或明确 `provenance_reason` 统计面覆盖「被挡记录」 |
| G4 | §14.1 | 示例数字不闭合：trust_summary 15、semantics 17、routing 18、provenance 18，差 3 且无对账等式 | 补 `total = imported + skipped + rejected` 等式与各桶定义，示例按等式重算 |
| G5 | §13 D1 / D5 | D1 要比对 `integrity.entries` 的逐条 SHA-256，但 per-entry digest 没给落库 DDL；D5「重放 journal 重建 mem_raw」但正常入库不写 journal，重放不出来 | D1 补落库列或改口径为「按入库时摘要表」；D5 要么规定全量写入记 journal，要么改口径为「按 journal 覆盖的事件集合校验」 |
| G6 | §12 | 只有角色×动作矩阵：actor 身份来源、reviewer 作用域（全局/per-resource）、跨 source 的 importer 可见性、双人复核谁审批——均空 | 补 actor 身份与绑定存储、作用域模型；双人复核可直接引用 erasure.ts 现有闸（A27） |
| G7 | §11.5 | `.hmpkg` 互认「四件套」中的 tombstone 格式未给 schema，与代码 `mem_erasure` 字段对不上 | 先定跨系统 tombstone 的 JSON schema（可参考 mem_erasure 列名扩展 compliance/expires_at） |
| G8 | §2 / §7.3 | 「local-self 自签」与「同进程信任锚 `localSelfTrust()`」两种实现并列，边界（跨机/跨仓一律不认）只在注里，未成字段/判定表 | 收敛成一条判定表，删掉另一种写法 |

---

## 三、代码超前 / 规范已落后（🆕 汇总，便于新版规范吸收）

| ID | 位置 | 内容 | 注（代码里的依据） |
| --- | --- | --- | --- |
| C1 | manifest.ts:33-36 | `source_version` 与 `conflict_policy` 已废（修订4 身份自证 / 修订6 memory 无冲突自由度） | 规范 §3.2、§6.2、§6.5 仍按旧字段写 |
| C2 | manifest.ts:28-31 | 信任从两级扩成四档（local-verified/trusted-import/trusted-external/untrusted-import） | 规范 §7.6 仍是 trusted/untrusted |
| C3 | keys.ts:26-67 | 外仓 issuer 白名单 + 复合 keyId `{issuer}/{keyId}` + 裸 keyId 默认 self + 不递归不传递 | 规范 §7 无此项 |
| C4 | keys.ts:12-16,48-54 | 公钥锚三态 active/superseded/revoked；过期≠伪造 → 降级不拒 | 规范 §7.5 只写「删 key_id 即撤销」 |
| C5 | stage.ts:1-4 | 「memory 四表扁平无父子拓扑 → 不做环检测」（修订2） | 与规范 V13 冲突，需规范收窄 |
| C6 | erasure.ts:79-94 | 合规擦除四道闸（双签异人 / 参数 / 工单 approved / 目标存在），双签异人正是 §12.2「双人复核」 | 规范 §12.2 只说「本地策略」未指实现 |
| C7 | memory.ts:104-111 | `WeakMap<MemDb, MemRawMirror>` 把镜像挂 db 写出口（与迁移层无关，但说明写入原语唯一出口已焊死） | 供后续「全量写入记 journal」参考 |

---

## 四、后续版本对照流程（每次规范出新版 / 代码落新刀）

1. **定基线**：把上方「基线规范 + 核查对象（分支@commit）+ 日期」换成新版；旧版表归档保留，不覆盖。
2. **对表先看三列**：`规范要求` 与 `代码实测` 有差异 → 更新 `状态` 与 `处置建议`；规范新增条 → 追加 `A31+` 行。
3. **编号只增不改**：A/G/C 编号永久保留；某行失效用「已废止（见 Axx）」注明，不删行（防止历史对照断链）。
4. **每条结论必须带 file:line**：无 file:line 的结论不写进表（实测为准；文档/记忆/口述只算线索）。
5. **改代码后回填**：修复一条只改对应行的「代码实测 + 状态」，顺手把 commit 记在行尾（`@<short-sha>`）。
6. **v1.5 起另起表**：同目录 v1.5 合版与 v1.4 在 V 表编号、local-self 语义、N11 定义有出入，禁止跨版本复用同一编号；v1.5 另建 `统一数据可迁移层v15_规范vs代码对齐清单.md`，两表只在「代码实测」列共享同一基线。

---

## 五、收口摘要（一眼看）

- 已一致且稳定（可依赖）：manifest 拒绝口径（A02/A03）、safeEntry 与 ZIP 先判后写（A07/A08 前半）、单事务导入（A23）、擦除双签异人（A27）。
- 方向相反/必须二选一：`signedFields` 是否硬含 payloadDigest（A15）、canonical JSON 实现（A14）。
- 本轮新增闭环：A12（验签失败口径统一：签错/摘要不符拒收、无签/未知 key 降级 + `VerifyResult`/`DowngradeReason` + `ImportReport.downgraded`，PR #38 @ `4fe5048e47`；分布统计已由 A30 诊断面承接（PR #40 @ `47ef6c18`））。
- 规范整块落后代码：conflict_policy / supersede 整节（A18）、source_version（A01）、两级信任（A11）。
- 本轮新增闭环：A28（应用内 recall 隔离 untrusted + `provenance.ts` 六值判序 + export 复用，PR #36 @ `c050ae6b8f`；计数通道已立 PR #42 @ `95b333aa17`（wired/0；口径 A 0.4 语义）；生产注入接线完成 PR #44 @ `6670236238`（默认未启用，开关 `SUPERAGENT_DIAGNOSTICS=1`））。
- 本轮新增闭环：A30 诊断面 complete + 生产注入接线完成（PR #40 @ `47ef6c18` 拒收/降级 byReason + PR #42 @ `95b333aa17` recall 通道 wired/0 + PR #44 @ `6670236238` Harness/Router 透传与 `getDoctorReport()`；口径 A：默认门 0.4 下 conf=0.4 imported untrusted 不计入；决策 A 默认未启用、开关 `SUPERAGENT_DIAGNOSTICS=1`；六检完成 PR #46 @ `3b4d9c3e31`（D1–D6 独立 `DoctorCheckReport`，初始 D5/D6 deferred，默认不自动挂载）；读数消费完成 PR #48 @ `2a6983cfcb`（`DoctorSink` 默认冻结 noop + `flushDoctor()` 显式上报，不自动挂载、仓外注入适配器才上报——完成的是上报能力，不是已在上报）；id_map 改写完成 PR #50 @ `85b6fb395b`（D5/D6 提升为 pass/fail，六检 6 实检）；doctor 重置完成 PR #52 @ `c44026aa1a`（`resetDoctor` 原地清 State + Harness/Router 委托，默认关 false 不抛，六检不进 reset 面）；审计能力完成 PR #54 @ `f3bc595ac5`（同库新表 import_audit + 三层挂点，默认关、开关 `SUPERAGENT_IMPORT_AUDIT=1`，审计能力完成非已在审计；14 用例 437=423+14）；A30 行挂账清零）。
- 代码缺、规范已写：ACL（A29）、local-self 自签（A16 本体）。已结：N11 边界测试补测完成（#61，核心 X5 已覆盖）；N10 树拓扑裁决有意不校验（#61，非遗漏）；A16 甲诉求（自签当实例身份）否决关闭（#64）。
- 后续同步（#56–#69）：S-8/N4 timeout 15s→30s 缓解 flaky（#56，根因另案）；诊断面三项评审裁决零代码：doctor-sink 不进 barrel（#58）、dispose 不立项（#59）、六检不自动挂载（#60）；N11 边界测试 + N10 排除（#61/#62）；跨源墓碑误挡=已知限制（#63，墓碑防复活不可绕过）；A16 甲诉求 CLOSED（#64）；导入结果视图能力层（#66–#68：`explainImport` + `explain-import-query` + flow 回归 E1–E8，未挂 barrel、无生产消费方，能力层已验证非运行时生效）；经验总结归档（#69）。当前全包对账 469 = 464 passed + 5 skipped。
- 先改规范再开工：G1（V14 vs 铁律）、G2（墓碑时机）、G5（D1/D5 前置）、G3（provenance 可观测性）。
