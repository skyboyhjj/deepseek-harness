# T1 / A12 施工单 · untrusted 来源细分（v5 可合版）

> **配套**：对齐清单行 A12；PR #36（A28）已合 @ `c050ae6b8f`（merge 77dcf849e8）；PR #37（A28 docs）已合 @ `463200167a`
> **规范条款**：v1.4 §6.3 六值投影（不动）+ v14 §7.2/§7.6/V11 + v17 §5.4 回写
> **优先级**：P0（安全口径统一）
> **基线**：`origin/super-agent @ 463200167a`，核查日 2026-12-20
> **路径简写**：相对 `packages/experimental/superagent/src/`
> **状态**：v5 —— 在 v4（`VerifyResult` 对象 + `DowngradeInfo` 方案1）基础上，按读解修 3 处落代码细节：① §3.2 改为真实 `verifyTrust(m, payloadRaw, keys, issuers)` 签名 + `canonicalSignedFields(m)` 验签的最小 diff（撤销 `VerifyInput` 虚构草图；验签消息**不是** digest）；② §2.2 保持 `ImportReport` 现有 `readonly`/`trust` 必填，仅追加 `readonly downgraded?`；③ §3.3 写死 `buildDowngrade` 时序（事务前算 flags、事务后填 `entries=imported`）与 `entries=0` 边界；另补 §4 脚手架证据状态与 §5 规范回写范围（含 §8 边界表）。

---

## §0 三把锁（已定，AAA + 两处收口）

| 锁 | 裁决 | 落地 |
|---|---|---|
| ① 签错语义 | **A 拒** | self + 跨仓 bad-signature 一律 `throw FailClosed('bad-signature')`；digest 不符 `throw FailClosed('digest-mismatch')`（验签前） |
| ② 细分粒度 | **A 降级二值 + 拒收二码** | 降级 `DowngradeReason='unsigned'\|'unknown-key'`；拒收沿用 `FailClosed.code`；**不扩六值投影** |
| ③ 落点 | **A keys.ts 承载，provenance 零改动** | 验签/拒收裁决在 `keys.ts`；`provenance.ts` 六值投影逐字不动 |

**v4 新增收口（v5 保留）**：
- **返回形态**：`verifyTrust` 返 `VerifyResult { trust, reason? }` 对象，不再返裸字符串；拒收仍 throw。
- **并存降级源**：`ImportReport.downgraded` 用方案1结构 `{ verifyReason?, scopeDowngraded, entries }`，两源可并存。

**v5 定稿修订**：
- §3.2 改用真仓真实签名与真实验签字节（`canonicalSignedFields(m)`、`createPublicKey(pub)`、`m.sourceSignature` base64url），只改返回对象与跨仓签错出口；
- §2.2 `ImportReport` 保留 `readonly imported/skipped/trust`（`trust: ImportTrust` 必填），只追加 `readonly downgraded?: DowngradeInfo`；
- §3.3 明确 `entries` 只能在事务内数完条目后填充；不搞「事务前 buildDowngrade 却需要 entries」的伪时序。

---

## §1 失败态 × 现状 × 目标出口（对照真仓 keys.ts:94-111）

| 失败态 | 现状（463200167a） | A12 目标 | 载体 |
|---|---|---|---|
| 无签名 / 无 keyId | 降 untrusted | 降 + `reason:'unsigned'` | VerifyResult.reason |
| 未知 keyId / 非 active 锚 | 降 untrusted | 降 + `reason:'unknown-key'` | VerifyResult.reason |
| self 签错 | 拒 bad-signature | **保持拒** | throw FailClosed |
| **跨仓签错** | **降 untrusted** | **拒 bad-signature（锁①A）** | throw FailClosed ← 本单核心改动 |
| digest 不符 | 拒（验签前，两路都拒） | **保持拒 + 归类**（不入降级枚举） | throw FailClosed |
| revoked/superseded 锚 | 降 untrusted（R1/R5） | **保持降**（决策3：改规范不改代码） | VerifyResult.reason='unknown-key'（见下注） |
| 验签过 self | trusted-import | 保持 | VerifyResult |
| 验签过跨仓+白名单 | trusted-external | 保持（不合并档位） | VerifyResult |
| 第五源：trusted 包 merge 缺 scope | 降 untrusted（import.ts:58） | 保持降 + 记 `scopeDowngraded` | DowngradeInfo |

> **注（unknown-key 语义）**：本单 `DowngradeReason` 只取二值；`unknown-key` 覆盖「keyId 未知 / 锚非 active / revoked / superseded」四种情形（统一归为「签发方不再授信/查无可用锚」）。若 A30 诊断需要把「撤销锚」与「未知锚」拆开统计，再扩枚举，不在本单范围。

---

## §2 核心结构决定（v4 定死）

### 2.1 verifyTrust 返回对象（不再二选一）

```ts
// src/portable/keys.ts
export type DowngradeReason = 'unsigned' | 'unknown-key'   // 降级侧二值（不含第五源）
// 拒收码复用 FailClosed.code：'bad-signature' | 'digest-mismatch'

/** verifyTrust 非拒收返回：放行或降级；拒收一律 throw，不进此结构 */
export interface VerifyResult {
  readonly trust: ImportTrust                 // trusted-import | trusted-external | untrusted-import
  readonly reason?: DowngradeReason           // 仅 trust==='untrusted-import' 时携带
}

export function verifyTrust(...): VerifyResult   // 拒收 throw FailClosed，见 §3.2
```

**理由**：pre-stable API 本就要求同步消费者；对象返回让 `importPkg` 能拿到降级 reason 填 `ImportReport`，否则 §3.4 不可兑现。20 处调用点（import.ts 1 / portable.spec.ts 10 / l6-crossrepo.spec.ts 7 / redteam 2）全部按 `.trust` / `.reason` 断言。

### 2.2 并存降级源：方案1结构（不做单值覆盖）

```ts
// src/portable/import.ts —— 保留现有 ImportReport 形状（readonly / trust 必填），仅追加可选 downgraded
export interface DowngradeInfo {
  readonly verifyReason?: DowngradeReason   // 验签侧降级原因；验签过/拒收时无
  readonly scopeDowngraded: boolean         // import.ts:58 merge 缺 scope 强制降
  readonly entries: number                  // 成功入库的降级条数（dup/erased skip 不计；事务结束后填）
}
export interface ImportReport {
  readonly imported: number
  readonly skipped: number
  readonly trust: ImportTrust               // 现为必填 readonly，保持不动（= effectiveTrust）
  readonly downgraded?: DowngradeInfo       // 仅降级侧；拒收 throw 后无返回值，靠 FailClosed.code
}
```

**不变量**：`trust==='untrusted-import' ⟺ downgraded 存在`（`verifyReason` / `scopeDowngraded` 至少一个成立）。一个无签名包又走 merge 缺 scope 时，两源并存：`{ verifyReason:'unsigned', scopeDowngraded:true }`——不互相覆盖，消解“单值取谁”的争议。边界：若该包所有条目均被 dup/erased skip（`imported===0`），`downgraded` 仍存在且 `entries:0`（不变量按 `effectiveTrust` 判定，不按 `entries>0`）。

---

## §3 可合 diff

### §3.1 provenance.ts —— **零改动**

`GateVerdict` / 六值 `ProvenanceReason` / `provenanceOf` 判序逐字不动，`export.ts:75` 调用不变。**A28 合的东西零回改**是本单最省的一刀。

### §3.2 keys.ts —— 真实签名不变，只改返回对象 + 跨仓签错出口

> ⚠️ v4 的 `verifyTrust(inp: VerifyInput)` 草图作废：真实入参是 `(m: PortableManifest, payloadRaw: Buffer, keys = TRUSTED_KEYS, issuers = TRUSTED_ISSUERS)`；真实签名签的是 **`canonicalSignedFields(m)`**（不是 `payloadDigest`），签名是 `m.sourceSignature`（base64url 字符串）；密钥映射是 `Record<keyId, { pub, status }>`（无 `publicKeyPem`），issuer 用 `splitKeyId` + `issuerAllowed` 判定（无 `issuerKind`/`crossWhitelist`）。

```ts
// src/portable/keys.ts —— 保留真实签名与验签字节，只改返回对象与跨仓签错出口
import { FailClosed, type ImportTrust, type PortableManifest } from './manifest.ts'   // 现成

/** 验签降级原因（仅 trust==='untrusted-import' 时携带；unknown-key 含未知/非 active/revoked/superseded 锚）。 */
export type DowngradeReason = 'unsigned' | 'unknown-key'

/** verifyTrust 非拒收返回；拒收仍 throw FailClosed('bad-signature' | 'digest-mismatch')。 */
export interface VerifyResult {
  readonly trust: ImportTrust
  readonly reason?: DowngradeReason
}

export function verifyTrust(
  m: PortableManifest,
  payloadRaw: Buffer,
  keys: TrustedKeys = TRUSTED_KEYS,
  issuers: TrustedIssuers = TRUSTED_ISSUERS,
): VerifyResult {
  if (sha256Hex(payloadRaw) !== m.payloadDigest) throw new FailClosed('digest-mismatch')   // 保持拒（先于验签）
  if (!m.sourceSignature || !m.keyId) return { trust: 'untrusted-import', reason: 'unsigned' }
  const { issuer, localId } = splitKeyId(m.keyId)
  if (issuer === 'self') {
    const pub = activePub(keys, localId) ?? activePub(keys, 'self/' + localId)
    if (pub === undefined) return { trust: 'untrusted-import', reason: 'unknown-key' }
    if (!verify(null, canonicalSignedFields(m), createPublicKey(pub), Buffer.from(m.sourceSignature, 'base64url')))
      throw new FailClosed('bad-signature')                                                // 保持拒
    return { trust: 'trusted-import' }
  }
  if (!issuerAllowed(issuers, issuer, localId)) return { trust: 'untrusted-import', reason: 'unknown-key' }
  const pub = activePub(keys, m.keyId)
  if (pub === undefined) return { trust: 'untrusted-import', reason: 'unknown-key' }
  if (!verify(null, canonicalSignedFields(m), createPublicKey(pub), Buffer.from(m.sourceSignature, 'base64url')))
    throw new FailClosed('bad-signature')                                                  // ★A12：跨仓从降提拒
  return { trust: 'trusted-external' }
}
```

> 三条红线：① 验签消息**绝不能用 `payloadDigest` / `computedDigest`**（真实签的是 `canonicalSignedFields(m)` 字节），否则所有合法签名验挂；② 保留 self 的 `activePub(keys, localId) ?? activePub(keys, 'self/' + localId)` 零迁移回退；③ 保留 `splitKeyId`/`issuerAllowed`/`activePub`，不要引入 `VerifyInput`/`issuerKind`/`publicKeyPem`。JSDoc 同步改 `@returns VerifyResult` 与 `@throws FailClosed('digest-mismatch' | 'bad-signature')`。

**调用点同步（20 处）**：`import.ts:56` 改 `const { trust, reason: verifyReason } = verifyTrust(m, payloadRaw, opts.trustedKeys, opts.trustedIssuers)`；`portable.spec.ts` ×10、`l6-crossrepo.spec.ts` ×7、`redteam/test/portable.redteam.spec.ts` ×2 的字符串断言改 `.trust` / `.reason`（`redteam:121` 改 `.trust`；`l6:139` 改 `toThrow(/bad-signature/)`；`redteam:131` 保持 `toThrow(/bad-signature/)`）。

### §3.3 import.ts —— 两阶段：事务前算 flags，事务后填 entries

`entries` 只能在条目循环里数出来（dup/erased skip 不计），所以不能「事务前 buildDowngrade 就拿 entries」。按下面两阶段落：

```ts
// 1) 验签（拒收在此 throw，调用方收不到 report）
const { trust, reason: verifyReason } = verifyTrust(m, payloadRaw, opts.trustedKeys, opts.trustedIssuers)
if (m.importSemantics === 'adopt' && m.scope === undefined) throw new FailClosed('adopt-requires-scope')

// 2) 事务前：算最终档与降级 flags（此处不含 entries）
const scopeDowngraded = m.importSemantics === 'merge' && m.scope === undefined
const effectiveTrust: ImportTrust = scopeDowngraded ? 'untrusted-import' : trust
const downgradeBase = effectiveTrust === 'untrusted-import'
  ? { ...(verifyReason === undefined ? {} : { verifyReason }), scopeDowngraded }   // exactOptionalPropertyTypes：不显式传 undefined
  : undefined

// 3) 事务内：原循环继续数 imported / skipped（不变）
// 4) 事务后 return report：这里才填 entries
const report: ImportReport = {
  imported,
  skipped,
  trust: effectiveTrust,
  ...(downgradeBase === undefined
    ? {}
    : { downgraded: { ...downgradeBase, entries: imported } }),
}
```

> 若抽 `buildDowngrade` 辅助函数，签名应保持两阶段：返回 `{ trust: effectiveTrust, downgraded?: Omit<DowngradeInfo, 'entries'> }`（只接收 `trust, verifyReason, semantics, scope`），`entries` 由调用方在事务后补；**不要让辅助函数在事务前收 `entries`**。不变量边界见 §2.2（`imported===0` 时 `downgraded` 仍存在、`entries:0`）。

### §3.4 载体边界（重述 v3，不变）

- **拒收侧**：`throw FailClosed` 后无返回值，不进 report；拒收计数靠 `FailClosed.code`，分布统计挂账 A30。
- **降级侧**：`ImportReport.downgraded: DowngradeInfo`（可选字段，现有测试只断 `.imported/.skipped/.trust`，不破坏）。
- 不碰 `journal` 联合类型（`'falsified'|'superseded'`），不动持久化 schema。

---

## §4 测试（真实入口；脚手架 17/17 目前为文档自述，本仓未见脚手架文件，待入仓复核）

| # | 用例 | 落点 | 结果 |
|---|---|---|---|
| ① | 无签名 → 降 unsigned | keys.spec | ✅ |
| ② | 未知 keyId → 降 unknown-key | keys.spec | ✅ |
| ③ | self 签错 → 拒 bad-signature | keys.spec | ✅ |
| **④** | **★跨仓签错反证：旧降/新拒（退回新拒即挂）** | keys.spec | ✅ load-bearing |
| ⑤ | digest 不符 → 拒（验签前） | keys.spec | ✅ |
| ⑥ | 验签过 self → trusted-import | keys.spec | ✅ |
| ⑦ | 验签过跨仓+白名单 → trusted-external（不合并档） | keys.spec | ✅ |
| ⑧ | 决策3 撤销锚 → 降级（改规范不改代码） | keys.spec | ✅ |
| ⑨ | 仅验签降级 → verifyReason=unsigned | import.spec | ✅ |
| ⑩ | 仅第五源（merge 缺 scope）→ scopeDowngraded | import.spec | ✅ |
| **⑪** | **★并存源：无签名 + merge 缺 scope 同时记录（方案1）** | import.spec | ✅ |
| ⑫ | 不变量：放行无 downgraded | import.spec | ✅ |
| — | provenance 六值零回归 + 边界 | provenance.spec | ✅ |

**真仓归位**：`portable.spec.ts` N2/N8/N9/P1/R1/R5 更新断言；`l6-crossrepo.spec.ts:139`（A 私钥冒充 B/key-1）由 `'untrusted-import'` 改 `toThrow(/bad-signature/)`，L6-3/4/5/6 不变；`redteam:121/131` 同步（:121 改 `.trust`，:131 保持 `toThrow(/bad-signature/)`）。

> **证据状态**：17/17 脚手架未随本单入仓（本仓实测仅此 md），实现前需将脚手架源码/zip 入仓或补真跑输出；其中 `provenance.spec` 测的是六值判序零回归（`provenance.ts` 零改动，理论应原样绿）。

---

## §5 规范回写（三决策已拍：拒/拒/改规范）

| 处 | 现状表述 | 改为 |
|---|---|---|
| v14 V11 联合条件 | 「签不匹配 / payload_digest 不符 → 强制降级」 | 签错 / digest 不符 → **拒收**（FailClosed），非降级 |
| v14 §7.2 代码块 | 「签不匹配→untrusted」 | 验签失败 → **拒**；未签名/未知 key → untrusted |
| v14 §7.6 四路表 | 签错列标 untrusted | 拆列为：**签错/摘要不符→拒；无签/未知 key→untrusted** |
| v14 §8 安全边界表 | 「V11 allowlist≠信任名单；无签/验签败=untrusted 降级」 | 同口径改为「签错/摘要不符→拒；无签/未知 key/撤销或超期锚→untrusted 降级」 |
| v17 §5.4 | 「撤销密钥签发的包一律拒绝」 | 收窄为「验签失败才拒；撤销/超期锚降级隔离」 |

六值 `ProvenanceReason` 不动，`untrusted-source` 仍唯一投影值。

---

## §6 完成判据

- [ ] `verifyTrust` 保持真实签名 `(m, payloadRaw, keys, issuers)` 与 `canonicalSignedFields(m)` 验签，返 `VerifyResult` 对象；20 调用点同步 `.trust`/`.reason`
- [ ] 跨仓签错改 `throw FailClosed('bad-signature')`；digest 归类拒收码（先于验签，保持 throw）
- [ ] `provenance.ts` 零改动（逐字核对）
- [ ] `ImportReport` 保持 `readonly` + `trust: ImportTrust` 必填；仅追加 `readonly downgraded?: DowngradeInfo`（方案1，并存源可记录）
- [ ] `buildDowngrade` 两阶段：事务前算 flags、事务后填 `entries=imported`；`imported===0` 边界按 §2.2 不变量
- [ ] §4 全部 13 行全绿（含 ④ 反证、⑪ 并存源、不变量）；脚手架入仓或补真跑证据
- [ ] l6:139 / redteam:121、131 / portable N2-N9 断言更新
- [ ] 新增类型/函数补 JSDoc（verify-export-jsdoc）：VerifyResult / DowngradeReason / DowngradeInfo / buildDowngrade；`verifyTrust` 的 `@returns` 改 VerifyResult、补 `@throws`
- [ ] 规范回写 v14 V11/§7.2/§7.6/§8 + v17 §5.4（按 §5 表）
- [ ] 回写对齐清单 A12：🔴→✅，注明分布统计挂账 A30

---

## §7 范围声明

- **本 PR**：keys.ts 返回对象 + 跨仓提拒 + import.ts buildDowngrade + 20 调用点 + JSDoc + 测试 + 规范回写。provenance.ts 零改动。
- **待 A30(doctor)**：拒收/降级**分布统计**（`byReason` 计数 + 诊断面）。本单只承载 `downgraded` 结构，不落计数消费。
- **预留**：`DowngradeReason` 二值（unsigned/unknown-key）有生产者；第五源 scopeDowngraded 有生产者；拒收二码靠 throw。分布聚合随 A30。

---

**一句话**：v5 在 v4 定死 `VerifyResult` 对象 + `DowngradeInfo` 方案1 的基础上，按读解修订了三处落代码细节——§3.2 改回真实 `verifyTrust(m, payloadRaw, keys, issuers)` 签名与 `canonicalSignedFields(m)` 验签的最小 diff（撤销 `VerifyInput` 虚构草图）、§2.2 保留 `ImportReport` 现有 `readonly`/`trust` 必填仅加 `readonly downgraded?`、§3.3 写明 `entries` 只能在事务后填充的两阶段时序；补 §5 规范回写范围（含 v14 §8）。`provenance.ts` 逐字不动，A28 契约零回改。脚手架 17/17 为文档自述，实现前需入仓复核。
