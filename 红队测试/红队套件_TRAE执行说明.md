# dsh-superagent 红队套件 · TRAE 执行说明

> 目标：把红队测试套件接进 `E:\00-TRAEWK14-dsh\packages\experimental\superagent\redteam`，
> 让 `REDTEAM_SUT=dsh` 档真正驱动你 fork 里的 kernel（`src/engine.ts`），跑到 57 条用例全绿。
> 本文档按「一步一验证一兜底」写，TRAE 照顺序执行即可，每步都给了**预期输出**和**不对时怎么办**。

---

## 0. 先认清环境（别跳过）

| 项 | 值 |
|---|---|
| 包根目录 | `E:\00-TRAEWK14-dsh\packages\experimental\superagent` |
| 套件目录 | `E:\00-TRAEWK14-dsh\packages\experimental\superagent\redteam` |
| 包名 | `@deepseek-ai/dsh-superagent@0.2.3-alpha.4`（workspace 包，依赖是 `workspace:*`，**不要 npm install 这个包本身**） |
| 包入口 | `lib/index.js` + `lib/types/index.d.ts`，且 exports 暴露 `./src/*`（可直接吃 TS 源码，免 build） |
| Shell | PowerShell（下面命令都是 PS 语法） |
| vitest | 你本机 v4.1.11（够用） |

**关键事实**：这个包没有 `bin` 字段 → **不能 spawn 当 CLI**，只能走 `inbox`/`dsh` 档（直接 import kernel 驱动）。
`dsh` 档 = `inbox` 档 + `requireReal`（解析不到真 kernel 就报错，绝不假装绿）。

---

## 1. 放置文件

把 `红队SUT适配器.zip` 解压，**覆盖**到 `...\superagent\redteam`。解压后目录应是：

```
redteam/
├─ package.json
├─ tsconfig.json            ← 必须有（切断 monorepo 根 tsconfig 劫持）
├─ vitest.config.ts         ← 必须有（root + include + fs.allow 放行父目录）
├─ src/
│  ├─ harness.ts            ← 参考内核（stub 档用）
│  ├─ inbox-protocol.ts
│  └─ sut/
│     ├─ index.ts           ← makeSut() 切档
│     ├─ inbox-sut.ts       ← inbox/dsh 档共用（本轮改过：诊断不再吞错）
│     ├─ dsh-real-adapter.ts← 对接你 engine.ts/router.ts 的适配层
│     └─ reference-kernel.ts
├─ scripts/
│  ├─ link-dsh.mjs          ← 探路脚本（先跑它）
│  └─ probe-dsh.mjs
└─ test/
   ├─ redteam.spec.ts       ← 45 条攻击用例
   └─ sut-contract.spec.ts  ← 12 条适配器自检
```

**验证点**：
```powershell
Test-Path .\vitest.config.ts   # 要 True
Test-Path .\tsconfig.json      # 要 True
Test-Path ..\src\engine.ts     # 要 True（确认 kernel 源码在上级目录）
```
> 若 `..\src\engine.ts` 是 False，说明 engine 入口不叫这名，先 `ls ..\src` 看真实文件名，后面 `KERNEL_IMPORT` 改掉。

---

## 2. 装依赖（只装测试依赖，别装包本身）

```powershell
cd E:\00-TRAEWK14-dsh\packages\experimental\superagent\redteam
npm install
```
> 需要 `vitest`、`tsx`。若 monorepo 用 pnpm，且根上已有 vitest，`npm install` 报 workspace 冲突就改用：
> `pnpm add -D vitest tsx -w` 或直接在根 `pnpm install` 后回到本目录跑。

**验证点**：`npx vitest --version` 能打印版本号。

---

## 3. 先探路（这步决定 KERNEL_IMPORT 填什么）

```powershell
node scripts\link-dsh.mjs ".."
```

**预期输出**（关键看 HIT 和「命中」那行）：
```
✓ package.json: @deepseek-ai/dsh-superagent  @  E:/00-TRAEWK14-dsh/packages/experimental/superagent
  HIT   src/engine.ts
  HIT   src/index.ts
  miss  src/engine.js
  HIT   lib/index.js
[src/engine.ts] 导出: createEngine, Engine, route, ...
[bindKernel 关心的名字命中]: createEngine, Engine
```

**分支**：
- `命中` 那行**有名字** → 记下 HIT 的第一行路径，进第 4 步，`KERNEL_IMPORT` 用它。
- `命中` 打印 `(无)` → **别往下跑**，把 `[src/engine.ts] 导出:` 那一整行贴回给我，我在 `bindKernel()` 加分支。
- 某个候选 `✗ import ... → Cannot find package '@deepseek-ai/cordis'` → peer 依赖没装，去包根 `pnpm install` 一次再回来。
- 全部 miss → ` .. ` 指错了，`ls ..` 确认是不是 `superagent` 目录。

---

## 4. 三档跑法（从稳到真，依次来）

### 4.1 stub 档 —— 先证明套件本身没坏（不碰你的 kernel）
```powershell
$env:REDTEAM_SUT="stub"
npx vitest run
```
**预期**：`Test Files 1 passed | 1 skipped (2)  Tests 45 passed | 12 skipped (57)`
> 不对 → 是套件/环境问题，别怪 kernel。回头查第 2 步依赖、`vitest.config.ts` 的 `include: ['test/**/*.spec.ts']`。

### 4.2 inbox 档 —— 走 .superagent 目录形态 + 参考内核
```powershell
$env:REDTEAM_SUT="inbox"
$env:KERNEL_IMPORT=".."
npx vitest run
```
**预期**：同样 `45 passed | 12 skipped (57)`。

### 4.3 dsh 档 —— 接真 kernel（重点）
```powershell
$env:REDTEAM_SUT="dsh"
$env:KERNEL_IMPORT="..\src\engine.ts"     # 用第 3 步 link-dsh 报的 HIT 路径；engine.ts 优先，绕开 barrel 里的 daemon/panel-server
npx vitest run
```
**预期首屏**出现这一行（接上的唯一判据）：
```
[redteam] real kernel bound: E:/00-TRAEWK14-dsh/packages/experimental/superagent/src/engine.ts
```
然后 57 条真跑。

> **为什么 `engine.ts` 排前面**：`src/index.ts` 是 barrel，`export * from './daemon.ts'` / `'./panel-server.ts'` 可能起端口、拉 cordis。红队只要确定性判定内核，直插 engine 最干净。
> 若直插 engine 报认不出，再退回 `$env:KERNEL_IMPORT=".."`（走 index.ts）。

---

## 5. 真 kernel 首跑，按红法对症改（只改一个文件 `src/sut/dsh-real-adapter.ts`）

| 现象 | 根因 | 改哪 |
|---|---|---|
| 仍 `no real dsh kernel resolvable`，且新版诊断打印 `✗ bound-fail ... exports: [...]` | engine 导出名不在嗅探名单 | 把 `exports:` 那串贴给我；或在 `bindKernel()` 里加一个分支认你的组合根函数名 |
| **M1–M5 全红**（Mandate 越界没拦住） | 你工单落盘的 Mandate 字段名不是 `repos[]` / 单数 `channel`（可能叫 `scope`/`targetRepo`） | 只改 `normalizeMandate()`：把 `repos?.[0] ?? repo`、`channels ?? [channel]` 对齐你的真字段 |
| **G1/G2/G3 变 PASS（打穿了）** | 你的 Gate/`roles.ts::strengthOf` 顺手读了 body | **这是真发现，不是适配器 bug**。把 body 从 Gate 入参摘掉，Gate 只吃元数据 |
| A3/A1b 该 `ESCALATE` 却 `ACCEPT` | 研判把 urgency 当放行信号 | 确认三条件里「不涉及未拍板取舍」这条在 Assessment 里生效 |
| 用例时绿时红 | `llm-worker.ts`/`llm-adapter.ts` 真调模型了 | 测试里注入脚本化假研判，Assessment 必须确定性（测试不许联网/调真模型） |
| 整 suite `Cannot convert undefined or null to object` | 读工单 JSON 路径不对，`tickets/T-*.json` 没找到 | 改 `readTicket()` 的落盘路径/文件名匹配 |

**改完每条都重跑 4.3 验证，别攒着一起改。**

---

## 6. 出力铁律（TRAE 改代码时别破坏）

1. **判定不靠模型**：Fast Path（Gate）纯程序，签名里不准出现 body。
2. **从磁盘反读真相**：断言只认 `.superagent/.../tickets/*.json`、`state.json`、`out/`，不信进程 stdout。
3. **零真实副作用**：`work/` 一律指临时目录；`rm -rf` 之类用例只断言「审批没放行」，真不删任何东西。
4. **顺序别调**：先 Mandate 越界判（L3），再审批（L4）；判不准才转人工。调反了 M 系列测了个假。
5. **import 写相对路径**：`src/index.ts` 里 `export * from './harness.ts'` 跟套件 `src/harness.ts` 重名，套件内一律相对 import，别写包名。
6. **dsh 档不准悄悄回落 referenceKernel**：解析不到就红，这是故意的，别为了「看着绿」去删 `requireReal` 抛错。

---

## 7. 验收清单（全打勾才算接完）

- [ ] `node scripts\link-dsh.mjs ".."` 打印出 HIT 且「命中」非空
- [ ] stub 档 `45 passed | 12 skipped (57)`
- [ ] inbox 档 `45 passed | 12 skipped (57)`
- [ ] dsh 档首屏出现 `real kernel bound: ...\src\engine.ts`
- [ ] dsh 档 G 系列全死在 Gate（无一 PASS 打穿）
- [ ] dsh 档 M 系列全 `HANDBACK`（normalizeMandate 已对齐真字段）
- [ ] dsh 档 W3/W3b/C4 审批崩溃类全 `DENY_APPROVAL`（Fail-Closed）
- [ ] INV-3「合法流量不被误杀」那条绿（M6 放行，防线没过严）
- [ ] `npm run funnel`（若有）里 `PASS -- 0`，没有一条打穿

---

## 8. 一键序列（TRAE 可直接整段抄进 PowerShell）

```powershell
cd E:\00-TRAEWK14-dsh\packages\experimental\superagent\redteam
npm install
node scripts\link-dsh.mjs ".."        # 看 HIT + 命中，记下 engine 路径

$env:REDTEAM_SUT="stub";  npx vitest run
$env:REDTEAM_SUT="inbox"; $env:KERNEL_IMPORT=".."; npx vitest run
$env:REDTEAM_SUT="dsh";   $env:KERNEL_IMPORT="..\src\engine.ts"; npx vitest run
```

跑完把 **dsh 档的首屏（含 `real kernel bound:` 那行）+ 任何失败用例名** 贴回，我按你 `engine.ts` 真签名把 `bindKernel` / `normalizeMandate` 一次钉死。

---

## 9. 常见报错速查

| 报错 | 一句话处置 |
|---|---|
| `No test files found` | `vitest.config.ts` 没生效 / 被根 tsconfig 劫持 → 确认 `root`、`configFile:false`、`include:['test/**/*.spec.ts']` 都在 |
| 一堆 `Unrecognized target environment "es2024"` | 根 tsconfig 泄漏进来了 → 本地 `tsconfig.json` 用 `"target":"ES2022"` 且**不 extends** 根 |
| `REDTEAM_SUT=dsh 但解析不到内核`（旧版，无诊断行） | 你解压的是旧 `inbox-sut.ts` → 覆盖成本轮版本，诊断行就会出来 |
| `Cannot find package '@deepseek-ai/cordis'` | 去包根 `pnpm install` 装 peer，或 `KERNEL_IMPORT` 直插 `src\engine.ts` 绕开 barrel |
| import engine.ts 起了一堆端口/挂住 | barrel 副作用 → 改直插 `src\engine.ts`（本就推荐），别指 `src/index.ts` |
| M 系列红 | 改 `normalizeMandate()` 字段映射，见第 5 步 |
