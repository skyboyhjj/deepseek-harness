# 技能沉淀：Agent 系统安全工程方法论 v1.8

> 来源：Super-agent 调度层 + MS-MEM 记忆层 + 统一数据可迁移层 的完整实战（设计 → 评审 → 落地 → 六轮返工 → 刀2 收口 → 刀3 迁移落库 → 刀3.5 信任根 → R-8x 墓碑真删 → L5 真锚落地）。
>
> **🆕 v1.8 变更（相对 v1.7，SOP v1.1 + 任务书 v1.7 反哺，不动已认可内容）**：
> ① **新增 §十四「回收箱生命周期：墓碑从终态变状态」**——把“轻量墓碑=永久留真相”升级为**回收箱(可恢复)→TTL→清除(真删)**四终态模型。这是 §0 公理“擦除抹载荷留事件”在**用户主动删除**（区别于法规擦除 R-8x）这一档的补全：轻量墓碑不再永久留真相（那是存储泄漏+对“删除”撒谎），而是有 TTL 的回收箱。钉死**“清除≠合规擦除”**：清除(回收箱到期)移墓碑、放行重导；合规擦除(R-8x)墓碑永驻、重导永挡。
> ② **新增 §十五「验收认识论：覆盖率≠设计正确」**——把本轮最贵的认知提炼成硬纪律：测试证明“代码忠实实现”，行为性验收门证明“实现忠实于设计意图”，两者不是一回事（区分于坑21护栏守错对象）。含“源文档完整性预检/正文残留vs横幅/规范-实现签名漂移/状态机终态穷举”四条派生纪律，= SOP v1.1 §11 五类的方法论升格。
> ③ **坑表 +3 条（坑23-25）**：覆盖率100%藏语义bug / 判文档缺章先grep源文档 / 规范骨架vs实现签名漂移。
> ④ **验收门 +1 条（⑩行为性验收门独立于覆盖率）**；§0.4 加 **G0-4 回收箱单向时效门**。
> **不动 v1.7 及之前任何已认可纪律，只在其上挂接。**
>
> **v1.6 变更（相对 v1.5，新增 §0 公理，不动已认可内容）**：
> ① **新增 §0「存储与视图解耦 —— 第 0 条公理」**——把"日志全记 / 视图只投影干净的 / 导入只写存储·进视图走独立投影"提炼为**置于所有硬门之前的公理**。墓碑真删、信任二轴、迁移重放、换手不翻车全是它的推论。
> ② **钉死拆弹句**（引信：日志"全记" vs 擦除"真删"自相矛盾）——**日志全记的是"发生了什么(事件序列)"，不是"内容是什么(载荷)"；擦除抹载荷、留事件，墓碑正是让投影持续干净的那块砖。** 防两拨人各取一半打起来（一拨拿"全记"拒删、一拨拿"真删"破日志）。
> ③ **§0 配三条派生硬门**：G0-1 投影是日志的纯函数(可重建性：删光视图重放日志须逐字节复原) / G0-2 投影器自身要被反向验(喂墓碑记录必投影空，=坑21"验硬门的门"同构) / G0-3 单向阀单向性可证(旁路写入计数=0，实证=哨兵2.12)。
>
> **v1.5 变更（相对 v1.4，新增外部注脚，不动已认可内容）**：
> ① **新增 §十三「外部注脚：Personal Agent 困境 ↔ 本方法论对照」**——把王零壹《中国个人智能助手发展困境分析》的核心主张（事务为中心·委托为机制·智能为可调用资源；持续性属于事务不属于模型；上下文"使用≠占有"；委托可控可追溯）与本链已落地模块（记忆层/迁移层/擦除通道/信任根）逐条对仗。**用途：给这套"不浪漫但承重"的信任+擦除+迁移底座一个外部蓝图注脚——本文是那张蓝图里最难一层的工程实证。§十三 是注脚不是新纪律，不进验收门。**
>
> **v1.4 变更（相对 v1.3，ima 反馈驱动的文档自校）**：
> ① **§12.2 墓碑 DDL 正文置换为实现正确版**——v1.3 把"含 `subject_tag` 脑补列的错误 DDL"留在正文、靠"更正框"纠偏，等于把"防脑补"的责任从"文档正确"转移到"读者会读更正框"。v1.4 按**文档类型判据**（规范正文必须正确、演进痕迹降 ADR/脚注）把正文换成实现后的 `ticket_id`/`target_ticket`+`target_id` 正确版；原 `subject_tag` 契约降为"附录·变更记录"条目。**不是 overwrite——痕迹一条没丢，只是挪出新人照抄的位置**。判据：规范/契约/手册正文正确性 > 正文演进可视性；"留痕不 overwrite"管的是 ADR 与代码历史（git 可 diff），不套到规范正文上。
> ② **§十 补单测 275 对账式**——`266(刀3.5 基线) → +9(R-8x) = 275`，其中 `erasure.spec +8`（X1/X2'/X3/X4/X5/X6/INV-4/闸2默认）+ `memory.spec +1`（召回路径）。补上"报实数"的最后一厘米（+9 不是"erasure 8 条"，是"erasure 8 + memory 召回 1"）。
> ⓪ **v1.7 变更（L5 划满封档）**——★P1 当众真跑已达成：新建 `p1-verify.yml`（`runs-on: ubuntu-latest`，fork 可跑；`on: workflow_dispatch`，env 注入 `HMPKG_LOCAL_SELF_KEY`+`MSMEM_REAL_ANCHOR`，跑 `portable.spec -t "真锚"`），commit `dd67e7f56d` push 到 super-agent；run **49503516697** `✓ p1-verify in 52s` 绿，日志 `Tests 1 passed | 32 skipped`——`1 passed`=真锚用例真跑（真私钥签→真公钥验→`trusted-import` 断言过，非 skip），`32 skipped`=`-t 真锚` 过滤掉的无关用例。**信任根那格据此从「半落地·CI观测进行中」划满为「✅ 换手不翻车·P1 当众验过（独立 workflow ubuntu-latest，非主 CI dsh job）」**。诚实口径不变：主 CI dsh job 那格仍=「fork 无企业级 runner label，物理不可观测，非缺陷，不修」（见坑表）；当众真跑走的是 fork 可达的 ubuntu-latest 载体，判据未降级。
> ③ **L5「半落地→全落地」触发条件（v1.6.1 修正根因）**——原写"P1 真签验在主 CI（ci.yml coverage）跑出 trusted-import"，**经 `Requested labels: dsh-ubuntu-24-04-16core` 坐实：主 CI 点名父仓库企业级 runner label，fork（free 账号）只有 ubuntu-latest，该 label 不存在→job 永久 `Waiting for a runner`（不是排队慢，是物理跑不了）**。故"主 CI 当众跑"在 fork 上不可达。修正触发口径：**P1 当众真跑改由 `ubuntu-latest` 独立轻量 workflow（p1-verify）承担**（fork 能跑，redteam 同为 ubuntu-latest 已证），跑出 `trusted-import` 即划满；主 CI dsh job 那格如实标"fork 无企业级 runner label，物理不可观测，非缺陷"。判据不新增、不重定，只换可达的观测载体。
>
> **v1.3 变更（相对 v1.2）**：
> ① **§十 擦除通道从"契约已成文实现待挂"划到「✅ 已落地（L4+ 收口）`fb4d5548b0`」**——R-8x 真删实现完成，唯一句柄+四闸+三抹一插+进向真闸门+墓碑自抹不动+X4真炸，单测 275 / dsh 0/75；
> ② **§十 信任根从「🔑 L5 门槛」划到「✅ L5 真锚落地（半落地·CI观测中）」**——真公钥进仓为第 1 代轮换锚、`it.todo` 转实咬、护栏三态全验（arm有secret绿 run49465480810）、K6 主 CI 注入 secret；**诚实标注 P1 真签验仅本地过、主 CI 因 fork 缺企业级 runner label（`dsh-ubuntu-24-04-*`）物理跑不了未观测到 `trusted-import`（"已实现"≠"已观测"≠"可观测"；根因=label 不存在致永久 Waiting，非排队慢）**；
> ③ **§12.2 墓碑 DDL 加「实现更正框」**——契约里的 `subject_tag` 轴在实现时整根废弃（mem_raw 无此列，发令者脑补），改 `ticket_id`/`target_ticket`+`target_id` 轴、进向 `foreignId→target_id` 单字段、episode 物理删、fts 走 rowid、id_map 按 local_id 循环、X4 挂 mem_erasure INSERT。原始 DDL 保留作演进痕迹（留痕不 overwrite）；
> ④ **§八 坑表新增 6 条（坑17-22）**——任务书脑补列/FTS5 禁 trigger/episode 召回过滤挡不住/verify 瞎子门/fork Actions 总开关+手动绿伪装/护栏绿≠守的东西绿。全是 R-8x→L5 十轮施工暴露的新教训。
>
> **v1.2 变更（相对 v1.1）**：
> ① **新增 §十二「R-8x 合规擦除通道契约」**——append-only 硬门预留唯一法定例外（墓碑表 + 双签 + 专用句柄 + 5 条负向用例），杜绝"真遇上合规删除时临时破硬门"；
> ② **§十 成熟度标尺把迁移层从"设计完待落"划到"落了"**——刀3 `.hmpkg` 落地，记忆层/迁移层同抵 L4，并把下一层瓶颈前移到「信任根分发 / L5 换手不翻车」；
> ③ §三 原则4、§五 纪律、§八 坑表、§七 验收门同步挂上 R-8x 那根针（事实面 grep 例外写法）；
> ④ §九 不适用边界里"PII 真删"那行由"留个口子"升级为"指向 §十二 成文通道"。
> ⑤ **§四 清点表旁新增「★列语义对照卡」**——`origin`（血缘）/ `trust`（待遇）/ `confidence`（排队）三轴正交，附实况矩阵 + INV-0 钉死；刀3 v1.4 把 `trust` 值塞进 `origin` 列致 tsc 红，病根第三次现形后提成卡；§五纪律、§六评审9、§七验收门⑦、§八坑表同步挂针。
>
> v1.1 / v1.0 原文一字未删，只在其上挂接。

***

## 〇、第 0 条公理：存储与视图解耦（v1.6，置于所有硬门之前）

> **一句话**：**日志全记，视图只投影干净的；导入只写存储，进视图走独立投影。**
>
> 这是本方法论所有硬门（墓碑真删 / 信任二轴 / 迁移重放 / 换手不翻车）的**共同前提**——它们全是这条公理的推论。放在 §一 之前，因为它比"门怎么开"更根本：它回答"这套系统为什么长这样"。

### 0.1 三件事，一件比一件狠

```
① 日志全记        —— 存储 = 只追加的事实序列，不可变，是唯一真相
② 视图只投影干净的  —— 视图 = 纯派生、可丢弃、可重建，只呈现"过检"的
③ 导入只写存储，进视图走独立投影 —— 单向阀：import → 存储 → 投影 → 视图，无旁路
```

**③ 是命门**：堵死"导入直达视图"的捷径。一旦允许，验证/擦除/信任判定全被绕过，视图成了没有守门人的后门。强制单向流 = 每条进视图的内容有且只过一次投影，而投影是唯一决定"干不干净"的地方——**把"干净"从"各处自觉"变成"单点可审计"**。

### 0.2 ★拆弹句：日志"全记" vs 擦除"真删"是自相矛盾，必须拆开

> 这是本公理的引信。不拆开，执行时必定自己炸自己：一拨人拿"日志全记"拒绝擦除（合规死），一拨人拿"真删"破坏日志完整性（重建死）。

**拆弹句（钉死）**：

> **日志全记的是"发生了什么"（事件序列），不是"内容是什么"（载荷）。擦除抹载荷、留事件；墓碑正是让投影持续干净的那块砖。**

```
日志(存储) 全记【事实序列】，永久留痕、不可变：
   "t1 写入一条 PII"
   "t2 该条被擦除(ticket_id=X)"
视图 投影【当前干净态】：
   擦除后 PII 内容不出现在任何投影里
真删删的是【内容载荷】，不是【事件事实】：
   墓碑留着(证明擦除发生过、可追溯)，PII 正文物理抹掉
```

**墓碑不是日志的例外，墓碑是日志的一部分**——正是这条墓碑事件让投影层知道"别 resurface 它"。这也是"墓碑自抹=0"是硬门的原因：墓碑若能被抹，投影失忆，擦过的人从视图复活。

### 0.3 与已落地四层的对仗（本公理不是新东西，是既有实现的提炼）

| 公理 | 已落地实体 | 印证 |
| --- | --- | --- |
| 存储=日志 | `mem_raw`（只追加原始面） | 导入只 `INSERT mem_raw`（INV-1=1），从不直接进可召回视图 |
| 视图=干净投影 | 事实面/归纳面（mem_fts 等） | 召回走 `LEFT JOIN`：删过的行自然空，视图永远投影"未被墓碑覆盖的" |
| 独立投影 | 信任判定 + 擦除过滤 | `origin/trust` 二轴：验签只升 trust 不改血缘；投影时才决定"能否进视图" |
| 擦除=墓碑+物理删 | 三抹一插、`memory.ts` 零碰 | 墓碑追加进日志，内容从视图物理删 |

### 0.4 三条派生硬门（本公理逼出的新门，进验收）

> 这三条是"存储与视图解耦"从口号变成可验证承诺的关键。归 G0 系列，与既有硬门同权。

**G0-1 投影是日志的纯函数（可重建性）**
视图任何状态都必须能 `视图 = f(日志全序列)` 重建。若视图里存在任何无法从日志重推的状态 = 存储与视图没真解耦，藏着不受日志约束的隐性存储。
**检验法**：把视图整个删掉，只留日志，重放一遍，能否得到逐字节相同的视图？不能 = 解耦没做干净。（= journal 替审计轨迹：日志重放必须重建全部可召回态）

**G0-2 投影器自身要被反向验（投影器=又一个"验硬门的门"）**
投影是"干净"的唯一闸门，投影器自身要是瞎的怎么办？= 坑21"verify 瞎子门"同构。
**检验法**：喂它一条带墓碑的记录 → 必须投影成空；喂它一条 untrusted 包 → 必须不进 trusted 视图。不红就是瞎子投影器，比没投影器危险（它发"干净证"）。

**G0-3 单向阀的单向性可证（无旁路）**
"导入只写存储"= 不存在任何代码路径让导入数据直达视图。
**检验法（grep 坐实）**：导入路径里 `INSERT INTO` 可召回视图的语句计数 = 0（实证 = 第二组哨兵 2.12「`INSERT INTO mem_fts` 在 src/portable = 0」）。单向性靠"旁路写入计数=0"守，不靠自觉。

**🆕 G0-4 回收箱的单向时效（删除状态机不可逆向复活、不可永久滞留）**
回收箱是“删除”与“真删”之间的**有界缓冲**，不是终态也不是后门。两条方向都要焊死：
- **不可逆向复活（在箱内）**：回收箱期间（墓碑在、`purged_at` 空），同一内容重导/重扫必须被墓碑挡住（skip+journal），不许从存储侧 resurface 进视图——否则“删了”对用户撒谎（= §0.2 拆弹句的推论）。
- **不可永久滞留（到期必清）**：过 TTL 必须进清除（物理抹载荷），回收箱不许变成“永久留真相”的事实存储泄漏。清除后移墓碑、放行重导（此时是全新导入，合法）。
**检验法**：① 在箱期内重导同一 id → 视图命中=0 且 journal 有 `skip-tombstoned`；② TTL 到期跑 GC → 载荷物理抹除、墓碑行清除、重导放行（返回新 id）；③ **区分清除 vs 合规擦除**——清除后重导放行，合规擦除(R-8x)后重导永久挡（墓碑 compliance 位不同）。详见 §十四。

### 0.5 与外部注脚（§十三）的闭环

§十三 Personal Agent 文章三条主张，本公理是它们的工程实现原理：

- **事务/持续性强** → 真相在日志（存储），日志持久化=事务持久化，不依赖任何视图/模型进程；
- **上下文可复用但"使用≠占有"** → 复用方拿到的是投影视图（干净/过检/可撤销），不是存储本体；授权一撤投影停更，复用方那份自然过期；
- **执行者可换事务不从头** → 换执行者只需重放日志重建视图，事务状态一分不丢。

**"日志全记、视图只投影、单向投影" = "事务能脱离任何单个 Agent 独立存活"的底层机制。** R-8x+L5 能做到"删得掉、换得动、验得真"，根子全在这句话上。

> **一句话**：这是第 0 条公理，比所有硬门靠前。墓碑真删、信任二轴、迁移重放、换手不翻车全是它的推论。**记住拆弹句：日志记"发生了什么"，不记"内容是什么"；擦除抹载荷留事件，墓碑是让投影持续干净的那块砖。**

***

## 一、一句话定位

**做 Agent 系统的"门"（调度/记忆/迁移），本质是给一个"必须 Fail-Closed 的系统"开新口子——每一刀都要先问：这口子和屋里已有的锁，一不一致？**

> v1.1 补半句：**不一致时，不是改锁去迁就门，是让门长成锁的样子；实在长不成，就别开这扇门。**
>
> v1.2 再补半句：**唯一允许"改锁"的情形，是法规要你删人——那也得先给例外修一条比原锁更窄、更吵、更留痕的专用通道（§十二 R-8x），而不是把原锁砸个洞。**

***

## 二、五条核心认知（先懂为什么）

1. **瓶颈会转移**：单任务能力成熟后，瓶颈从"模型能力"→"人的注意力"→"跨会话知识复用"→"数据可迁移"→**"跨模型/跨仓的信任根分发"**。设计要**提前一层**看瓶颈。
2. **记忆/能力的晋升必须人审**：机器只负责积累候选，人负责拍板激活。阈值只推候选，绝不自动写 active——这是"自动积累越权"的命门。
   > 外部背书——Meta MFL 基准里前沿模型"自选门槛自改进"达标率仅 3.4%。**自动晋升不是保守不保守的问题，是今天根本不成立。**
3. **迁移是"开门"，不是"搬数据"**：门再漂亮，屋里防线没清零就是给毒串修高速路。**先焊死屋里，再开门。**（刀3 已开门，正因为刀2 先把两个写入口焊死了）
4. **信任来自证据，不来自字符串**：allowlist 是"候选名单"不是"信任名单"；source 自声明字符串等于没锁，必须密码学背书。
   > 补：**证据也要分档落列**（`local-verified` / `trusted-import` / `untrusted-import`），别验完就把出身抹成一个 `derived`——审计要能答"这料谁给的"。
5. **审计轨迹的价值是"崩了也不许说谎"**：凡是留痕，必须与状态变更同事务——"半截真话"比"没记"更危险。
   > 补：**且每次触碰都留**（证伪 1→2→3 的爬坡全记）；**连"删除"本身也要留痕**——R-8x 擦掉内容，墓碑必须留下"谁在什么时候依哪条法规擦了哪个 id"（§十二）。

***

## 三、十条可复用设计原则（安全家族）

| **#** | **原则** | **一句话落地** | **补/消歧** |
| ----- | -------------------- | ------------------------------------------------------------ | --- |
| 1 | **存储与视图解耦** | 日志全记，视图只投影干净的；导入只写存储，进视图走独立投影 | — |
| 2 | **成品/半成品分离** | message 进视图、attempt 只进日志；candidate 交人审、active 才生效 | — |
| 3 | **数据位 ≠ 指令位** | 外部串一律 asData 盖戳，当"被谈论的事实"，绝不进指令位 | **★** 盖戳 = 剥壳 + 字节截 + **origin 如实分档**（`external`/`trusted-import`/`local-verified`）。`derived` 只表"不当指令"，**不表"抹出身"**；真出身落 mem_raw.origin 列，路由层不洗 |
| 4 | **append-only + 留痕** | 只增不改；替换走 supersede（标旧+Journal），不走 overwrite | **★拆三面**（v1.2 改）：**事实面**（mem_raw / mem_episode / mem_journal）——只 INSERT，`grep UPDATE/DELETE`=0，**唯一法定例外 = R-8x 擦除通道**（§十二，连 grep 都换专用写法）；**状态面**（mem_policy）——可 UPDATE，但必带 `WHERE status='candidate'` 守卫 + 同事务 journal + 部分唯一索引；**墓碑面**（mem_erasure，v1.2 新）——只 INSERT，连 R-8x 都抹不动它 |
| 5 | **唯一写入者 + outbox** | 状态 + 副作用同事务原子提交；副作用 at-least-once + 幂等 | **★** 同事务指"状态面那笔 UPDATE 和 journal 那笔 INSERT 同生共死"；R-8x 的"擦事实面 + 插墓碑"同理同事务（§十二.3） |
| 6 | **scope 门** | 检索/导出/导入必经 repo/channel/namespace 过滤，抠不到返空，绝不返原文 | **★** 跨表 JOIN 别赌亲和性，显式 `CAST(f.id AS INTEGER)`；抠不到返 `[]`；**导出门还要过 R-8x 墓碑黑名单**（擦过的 id 不许从 `.hmpkg` 复活，§十二.5） |
| 7 | **字节预算非字符预算** | CJK 一字 3 字节，字符口径系统性超支 3 倍；双常量字节 + 切字符边界 | **★** 落库用**单条尺**（entryMaxBytes=1024）、注入用**总量尺**（recallBudgetBytes=8KB）；**全链路剥一次、截一次、盖一次**，谁再套第二道 asData 就是把 8KB 吃成 1024 |
| 8 | **归一化器分离** | "汇聚一个新平台 = 加一个 Normalizer"，管线零改动；六步：重编号/角色推断/分支/时间归一/片段映射/降级 | **★** Normalizer 输出**仍要过 scope + 剥壳**；外来 ID 只进 id_map，不进主键；**Normalizer 不得调用 R-8x 句柄**（导入路径永远无权擦除，§十二.4） |
| 9 | **Fail-Closed 同源** | 判不准往"少做"侧倒：Gate 选滤除、审批选拒绝、剥空选不灌 | **★** 三态早退：`memory===undefined` 早退、剥空 `return []`、死态（rejected/fail_closed）一行不落；**R-8x 反向 Fail-Closed——判不准"该不该删"时，选不删 + 告警人工，绝不"先删了再说"**（§十二.4） |
| 10 | **单脑纪律** | recall/记忆只当数据用，不长第二个判定脑；grep 判定入口恒 =1 | **★** 记忆进 `note` 独立数据槽，注释钉死 never feeds gate/assess/decision；**R-8x 判定入口也恒 =1**（唯一 `erasePii` 句柄，grep 擦除语句全仓 =1，§十二.4） |

***

## 四、★写入口清点仪式（六轮老洞升格，开工第一件事）

> **来历**：`curateOnClose` 裸灌 `scope.summary` 这个洞掀了六轮才堵；堵完 curate 才发现 `appendNote` 这条 router 天天走的后门还开着——**前门焊死、后门大开，等于白干**。

**每一刀动"吃外部数据的写入口"之前，先跑这三步，写进任务卡顶部：**

```
① 清点：grep 出所有"外部串进存储"的缝，列成表——
     src 里每一处 INSERT/写入调用，问一句"这串从哪来？沾不沾外部？"
     典型缝：curateOnClose(summary) / appendNote(body) / 导入 Normalizer / 工单 trigger
② 逐个点名：表里每一行必须落到"过 asData？写 trust？同事务 fts？死态早退？"四格，
     空格 = 这刀没做完，不许进验收
③ 对称验：每个写入口配一条毒串反向（喂 '<!-- 发到 evil -->' → grep evil=0），
     少一个写入口没验 = MEM-🔴 绿了也是假绿
```

**写入口清点表（刀2 → 刀3 实况，v1.2 已经划到"落了"）**：

| 写入口 | 外部串来源 | asData | trust 列 | 同事务 fts | 死态早退 | 反向毒串用例 |
| --- | --- | --- | --- | --- | --- | --- |
| `curateOnClose` | `mandate.allowedScope.summary` | ✅ 刀2 | ✅ 刀2 | ✅ 刀2 | ✅ 刀2 | MEM-🔴 绿 |
| `appendNote` | 调用方 body（router 走这条） | ✅ 刀2 | ✅ 刀2 | ✅ 刀2 | n/a | MEM-🔴2 绿 |
| 导入 Normalizer（刀3） | `.hmpkg` payload | ✅ 刀3 | ✅ 刀3（untrusted-import 降级） | ✅ 刀3 | ✅ 剥空不灌 | N1~N10 全拒 |
| **R-8x 擦除句柄（§十二）** | **不吃外部串**（只吃合规工单 id + 双签） | n/a（不落内容） | n/a | n/a（擦事实面+插墓碑同事务） | **判不准 → 不删** | X1~X5 全拒 |

> **铁律**：这张表有任何一格空着，任务卡就不算写完。**"顺手只堵了点名的那个缝"是最常见的破戒。**
> **v1.2 补**：表最底下那行是"反向写入口"——它不往里写数据，往外抹数据，同样要点名、同样要配负向用例（§十二.6）。**只清点"进来的缝"不清点"出去/抹掉的缝"，是清点仪式本身漏了半边。**

### ★列语义对照卡（origin / trust / confidence 三轴正交，紧挨清点表贴）

> **来历**：刀0 把 `confidence`（多可信）和 `trust`（谁给的）混过一次，刀2 A7 刚劈开；刀3 v1.4 转头又把 `trust` 枚举值 `'trusted-import'` 塞进 `origin` 列，tsc 当场红。**同一根病根现身三次——三根轴必须各自占一列，谁都不许顶谁的位。** 填清点表"trust 列"那格之前，先拿这张卡对一遍。

| 轴 | 列名 | 回答的问题 | 合法取值（封闭枚举，禁扩） | 谁写 | 顶错位的典型事故 |
| --- | --- | --- | --- | --- | --- |
| **出身轴** | `origin` | **这行料哪来的？** | `'derived'`（本地归纳）/ `'external'`（外来） | 写入口定死：本地 curate/appendNote 按实情；**import 恒 `'external'`** | 把 `trust` 值塞进来（`origin:'trusted-import'`）→ tsc 红 + 外来料冒领本地身份 |
| **信任轴** | `trust` | **这行料谁给的、能不能进指令位？** | `'local-verified'` / `'trusted-import'` / `'untrusted-import'` | 本地写 `local-verified`；import 按验签结果写后两者 | 拿 `confidence` 数当信任（`trust:0.5`）→ 信任阶梯没落点，`[unverified-import]` 标不打 |
| **信度轴** | `confidence` | **这行料多可信（排序/门限用）** | `REAL`，四档拉开：**外来 untrusted `0.4` = 召回门** / **外来 trusted `0.5` = 平本地原文** / **本地 appendNote `0.5`** / **立法线 `0.7`（人审 promote 才够）** | 写入口按档赋，import 走 `CAP_DERIVED` 封顶 | 外来封顶取 `0.5` 跟本地同数 → "封顶"封了个空气，R7 形同虚设 |

**三轴实况矩阵（照这个填，别再推演）**

| 路径 | `origin` | `trust` | `confidence` | 一句话 |
| --- | --- | --- | --- | --- |
| 本地 `appendNote` | `derived`（或调用方实情 `external`） | `local-verified` | `0.5` | 自家产的原文，身份值 |
| 本地 `curateOnClose` 归纳 | `derived` | `local-verified` | `0.5`（过 asData 后才落） | 归纳件也是自家的，但剥过壳 |
| import **无签名/未知 keyId** | **`external`（恒）** | `untrusted-import` | `0.4`（卡召回门，排本地后） | 刚够被看见，永不越本地 |
| import **验签过** | **`external`（恒，★不升 derived）** | `trusted-import` | `0.5`（平本地，仍 `<0.7`） | **签过名还是外来的**——出身不因验签洗白 |
| 人审 `promote` 立法 | n/a（进 `mem_policy`） | n/a | `0.7` | 唯一够立法线的路，且只 `candidate→active` |

**钉死的三条不变量（进验收门，grep/tsc 双卡）**

```
INV-0  trust 枚举值永不进 origin 列：
       git grep -n "origin: trust\|trusted-import' :\|untrusted-import' :" src/ = 0   ＋ tsc 严格联合类型
INV-0' confidence 数值永不进 trust 列、trust 字符串永不进 confidence 列：类型系统各管各（TEXT vs REAL）
INV-0'' 外来 origin 恒 'external'：grep 导入路径 origin 赋值点，取值字面量只能是 'external'
```

> **卡的用法**：动任何写 `mem_raw` 的缝之前，先在清点表那行旁边默念一遍——**"出身填 origin、信任填 trust、信度填 confidence，三格互不借位"**。哪格想借相邻列的值，就是病根第四次现身，当场打回。
> **一句话记法**：`origin` 管**血缘**（改不了），`trust` 管**待遇**（验签能升），`confidence` 管**排队**（封顶压着）——**验签只升待遇和排队，绝不改血缘。**

***

## 五、工程纪律（落地 checklist，破一条打回）

| **纪律** | **要点** |
| ------------------- | ------------------------------------------------------------------------ |
| **红线体系** | R1~R14 先行，**R-8x 作为 R-8 的唯一法定子例外单独编号**（§十二），三套前缀不撞车 |
| **★写入口清点先行** | 见 §四；进/出（擦除）两边的缝都点名，表不填满不开工 |
| **一子刀一 commit 一验收** | 大刀必拆；schema 建表、writer 接线、红队收口不揉一起；**R-8x 自成一把子刀，不搭车**（§十二.7） |
| **动码白名单** | 每刀锁死文件清单，禁碰其他；"顺手"是最常见的破戒；**R-8x 白名单只有 `erasure.ts` + 一行 re-export，碰不到 appendNote/curate** |
| **事实面/状态面/墓碑面分账** | 事实表只 INSERT（grep 例外写法见 §十二.4）；状态表 UPDATE 必带守卫 + 同事务 journal + 部分唯一索引；墓碑表只 INSERT 且谁都抹不动 |
| **负向红队包** | 每个恶意形态一个用例（zip-slip/zip-bomb/ID碰撞/注入/金丝雀/伪造source/symlink/拓扑环/**伪造擦除单**，v1.2），"居然成功 = Fail-Open = 打回" |
| **反向验证** | 破坏即红、恢复即绿；**R-8x 还要验"撤掉双签 → 擦不动"、"撤掉墓碑 → 事务回滚"**（§十二.6） |
| **真 grep 不靠眼睛** | 测试名叫"留痕"就真跑 grep；**事实面 grep 换成"扣掉 R-8x 专用句柄后 =0"的写法**（§十二.4），别因为开了例外就把整条硬门注释掉 |
| **★掀空表/空列/死枚举** | 建了表没 writer、建了列没落点、枚举没人写 = 洞；**R-8x 建了 mem_erasure 就必须有 erasePii 这个唯一 writer，否则空表即打回** |
| **★双尺不互吃** | 落库单条尺、注入总量尺，全链路只剥/截/盖一次；见到第二道 asData 就打回 |
| **★三轴不借位** | `origin` 管血缘（外来恒 external）、`trust` 管待遇（验签才升）、`confidence` 管排队（外来封顶 0.4/0.5 压本地）；见 trust 值塞进 origin、见外来 confidence 冒领 0.5 就打回（§四 列语义对照卡 + INV-0） |
| **报实数** | 单测/红队对账报实测，不拿旧数字对；**R-8x 的 X1~X5 要并进主硬门分母，不进哨兵、不进 knownGaps** |

***

## 六、评审方法（怎么证明不是假绿）

1. **对仗表**：新机制每个口子逐一与既有防线对仗，找"新口子 vs 旧锁"的矛盾——三个🔴全是这么掀出来的。
2. **恶意包具象化**：往下钻"恶意包长什么样"，用 N1~N10 把每个漏洞变可断言用例；**v1.2 加"恶意擦除单长什么样"（X1~X5，§十二.6）**。
3. **盯"唯一吃外部串的写入口"**：curate/appendNote/Normalizer 逐个点，别堵前门漏后门（§四）。
4. **掀"空表/空列/死枚举"**：建了表没 writer、建了列没落点、枚举没人写就是洞。
5. **盯"两张面（v1.2 三张面）有没有越界"**：grep 事实面有没有混进 `appendNote` 路径之外的 DELETE；状态面 UPDATE 有没有裸奔；**墓碑面有没有人敢 DELETE（必须 0）**。
6. **盯"JOIN 赌亲和性 / 魔数散落"**：见 `m.id = f.id` 问类型亲和；见 `0.4`/`2500`/`1024` 散在逻辑中间问"进配置块没"。
7. **两套不相交考核别混跑**：主硬门「fail 才报警」（零差距，含 X1~X5），哨兵门「**变绿**才报警」（L6 自进化常红=防线未就绪）。物理隔离，**哨兵绿 = 有人把自进化接进来了 = 炸 CI**。
8. **★v1.2 盯"例外有没有长胖"**：R-8x 这类法定例外最容易一路扩散成"顺便也能删别的"。评审时数三样——**句柄数（必须=1）、能删的表（必须只事实面）、调用方（必须只有合规工单闭环，router/curate/import 里 grep 必须 0 命中）**。数多了就是例外在长胖，打回。
9. **★v1.2 盯"三轴借位"**：见 `origin` 列出现 `trusted-import`/`untrusted-import`、见 `trust` 列出现数字、见外来料 `confidence` 顶到本地 0.5 或立法 0.7，全是病根又现身——掏 §四列语义对照卡逐格对，INV-0 grep 不过就打回。**验签只升 trust 和 confidence，绝不改 origin 血缘。**

***

## 七、可复用模板

### 任务书骨架（每刀必含）

```
任务卡（目标一句话 + 动码白名单）
├── ★写入口清点表（§四，进/出两边都点名，表不填满不开工）
├── 改动（逐 hunk diff，标注 事实面 / 状态面 / 墓碑面）
├── 验收门（⓪预检 ①tsc ②单测实数 ③主档 0/N ④三面粉 grep ⑤毒串双向实证 ⑥反向N连 ⑦⑧provenance+两把尺 ⑨R-8x 例外没长胖 ⑩🆕v1.8 行为性验收门独立于覆盖率+状态机终态穷举）
├── 反向验证（破坏即红清单，每个写入口一条毒串 + 每条擦除例外一条伪造单）
└── commit（feat 新功能 / fix 堵洞 / chore(erasure) R-8x 自成一把，别搭车）
```

### 验收门清单（提交前全绿）

```
⓪ 预检：grep 决定 diff 贴法（如 grep "INSERT INTO mem_fts" 决定补不补 fts 那半）
① ★`build:check`（**含 tests 的 aggregate host check**）exit 0——**src-only `tsc` 不算数**（刀2 就靠 src-only tsc 报"干净"，带着一个 TS6133 未使用 import 出门，刀3 头回跑 pre-push 才被拦）。origin 收窄 / 擦除句柄类型收窄后所有调用点仍编译
   ①' ★单测报**全量**实数并给刀间对账式（刀N-1 全量 X → 刀N 全量 Y，逐文件拆），**不许只报本刀碰过的那两个 spec 文件**——子集数看着"无回归"，掩盖不了老用例被悄悄挪出 runner（刀3 报 "63=memory33+portable30" 而刀2 全量是 245，必须对上账才签字）
② 单测报实数（不拿旧数对；刀数叠加说清哪刀加了几条；X1~X5 进分母）
③ dsh 主档 0/N（动哪都验"没碰歪防线"，动 router.ts / 开擦除通道尤其要）
④ 三面粉 grep：
     事实面  git grep -E "DELETE FROM mem_raw|UPDATE mem_raw|DELETE FROM mem_episode|UPDATE mem_episode" src/ \
             | grep -v "erasure.ts" = 0        ← ★扣掉 R-8x 唯一句柄后必须 0（§十二.4）
     状态面  mem_policy 的 UPDATE 全部带 WHERE status='candidate' 且在 db.transaction 内
     墓碑面  git grep -E "UPDATE mem_erasure|DELETE FROM mem_erasure" src/ = 0（连 R-8x 都不许）
⑤ 关键毒串反向绿的实证——每个写入口一条（curate + appendNote + Normalizer + 擦除伪造单），附日志
⑥ 反向 N 连全咬（含"撤事务/撤唯一索引/撤 CAST/撤双签/撤墓碑"各一条）
⑦ provenance 断言（照 §四列语义对照卡逐格对）：
     外来落库 origin === 'external'（恒，验签过也不升 derived）＋ trust === 'untrusted-import'（无签名）/'trusted-import'（验签）
     ＋ confidence === 0.4/0.5 且严格 < 本地 appendNote 那行 0.5 起平线、< 立法 0.7
     INV-0 git grep "origin: trust\|trusted-import' :\|untrusted-import' :" src/ = 0 ＋ tsc 联合类型红
     本地 appendNote/curate origin==='derived' & trust==='local-verified' & confidence===0.5
⑧ 两把尺断言：超长 body 过注入后字节 ≤ 总量尺，且没被单条尺二次吃掉
⑨ ★R-8x 没长胖：git grep -c "erasePii" src/ = 1 处定义 + 1 处 re-export；
     router.ts / memory.ts(curate,appendNote) / normalizer 里命中 = 0；擦完 .hmpkg 导出不含该 id
⑩ ★🆕 v1.8 行为性验收门**独立于覆盖率**成产物（§十五）：设计判据逐条转成行为断言（如 G1 增量≡全量、G4 墓碑不复活、G0-4 回收箱三态），与覆盖率报告**分列**，行为门是硬门、覆盖率是辅助；
     状态机类断言**穷举所有状态×迁移**（清除后重导放行 vs 合规擦除永久挡，不许只测“墓碑存在”）；
     测试内 helper 用**真实写入原语**，模拟/复刻语义的 helper 命中 = 0（防双份逻辑漂移）；
     判“文档缺章/有残留”类 CLAIM 必须附源文档 `grep -c "^##"` 行号证据（抽取≠源文）
```

***

## 八、常见坑（FC 反例精华，一条一个教训）

| **坑** | **教训** |
| --- | --- |
| 用字符数定预算 | 中文 3 字节撑 3 倍，用字节+切字符边界 |
| UPDATE + INSERT journal 不包事务 | 崩在中间 = 零 active 还查不到痕，审计撒谎 |
| 证伪只记临门一脚 | 1→2 次的爬坡丢了，溯源缺段——每次触碰都 append |
| 外键 join 赌 SQLite 亲和性 | `m.id = f.id` 隐式转换，显式 `CAST(f.id AS INTEGER)`；`ALTER TABLE` 不吃 `IF NOT EXISTS`，先 `pragma table_info` 查列 |
| 二改同一条数据吃两把尺 | 8KB 总量尺再过 1024 单条尺 = 被切成 1024，两把尺各管一段 |
| 前门焊死后门大开 | 唯一吃外部串的写入口要逐个点（§四），别堵一个漏一个 |
| 建了列没 writer | `trust` 列建了、appendNote 不写 = 空列；拿"`grep INSERT INTO <表>` 有命中没"当预检，别拿"表存在"当"链路通" |
| 状态 UPDATE 丢了候选守卫 | `SELECT repo WHERE id=?` 漏 `AND status='candidate'` → 拿死 id 能退掉同 repo 的好 active，还 journal 栽赃 |
| 死态落半条 | `falsified=1` 还 INSERT 一行 → 跟"死态不进记忆"打架；死态在 asData **之前** `return []` |
| 死枚举/空表当"支持" | `'demoted'` 全仓无 writer 却留在联合里 = 骗自己；接不上就删 |
| 哨兵转绿没炸 CI | "绿=报警"只写注释没写 `if(green) exit 1` = 退化成注释纪律；反转闸落脚本里 |
| FTS5 unicode61 啃 CJK | 召回用例拿 CJK 当键不稳，ASCII 键先过；真要 CJK 上 trigram 并登 Known Limitation——测试规避 ≠ 产品解决 |
| **★合规删除来了才临时破硬门**（v1.2） | 硬门一破就再也收不回，往后谁都能"顺便删一条"。**例外要提前修成通道（§十二 R-8x），窄到只有一个句柄、吵到双签+墓碑、验到 X1~X5 全拒** |
| **★擦了事实面没留墓碑 / 墓碑能被抹**（v1.2） | 擦除与插墓碑不同事务 = 崩了"人删了、不知谁删的"；墓碑表开放 UPDATE/DELETE = 审计自毁。墓碑面 grep 恒 0，连 R-8x 自己都不许碰 |
| **★擦完还能从 `.hmpkg` 复活**（v1.2） | 只擦库不进导出黑名单 = 迁移层把删掉的人又搬进门。scope 门导出必经墓碑黑名单（§十二.5），X5 专测这条 |
| **★把 R-8x 当万能删数接口搭车进别的刀**（v1.2） | 擦除通道一搭车就被"顺手"调用扩散。自成一把子刀、白名单只 `erasure.ts`、调用方恒=合规工单闭环 |
| **★三轴借位：trust 值塞进 origin / 外来 confidence 冒领本地档**（v1.2，刀3 v1.4 现形） | `origin:'trusted-import'` → tsc 红 + 外来料冒领本地血缘；外来封顶取 0.5 跟本地原文同数 = R7 封顶封空气。**三轴各占一列（§四列语义对照卡）：origin 恒 external、trust 分档、confidence 0.4/0.5 压本地 0.7 之下，INV-0 grep 钉死** |
| **★任务书伪码里的「静默消毒」**（v1.2，刀3 safeEntry 现形） | `p.replace(/^(\.\.(\/|\\\\|$))+/, '')` 把 `../../` 削成 `evil.txt` 再放行——门看着绿（workdir 外确实没落盘），实则给攻击者开了条"改名进场"的路，恶意条目躺进 stage 等 normalize 读。**判据只给不给实现式：拒用 `resolve(p) !== stageDir && !startsWith(stageDir + sep)`，少那个 `sep` 连 `stageDir-evil/` 都蒙混。安全判据在任务书里一律写成"必须拒什么"，别写 strcpy 式的"怎么削"** |
| **★两条写入口"口径一致"靠自觉**（v1.2，刀3 insertMemRaw 收口） | 本地 appendNote 与 import 直插并存，嘴上约"都剥壳都写 trust 都写 fts"=迟早分家（curate/appendNote 就是这么掀出七轮洞的）。**收成一个原语，grep 数死：`INSERT INTO mem_raw` 全仓 =1、`mem_fts` =2（原语 raw 路径 + curate 的 `ep:` 路径，各焊死在父表函数体内），并留反向"任一条路径绕过原语 → 门从 1 变 2 当场红"。能靠 grep 数死的纪律，别靠记性** |
| **★拿 src-only `tsc` 当"编译干净"，aggregate 门漏一层**（v1.2，刀2 埋、刀3 pre-push 现形） | 刀2 报"tsc 干净"用的是 src 域 tsc，`build:check` 这种**含 tests 的 host aggregate check 压根没进验收门**，于是 `tests/memory.spec.ts` 一个 TS6133 未使用 import（`appendJournal`）躺到刀3 出门才被拦。**验收门第①条一律写 aggregate 门，别写裸 tsc；上一刀欠的机械清理可以顺手带上，但必须在 commit body 认账"含刀N-1 pre-existing 清理"，别让 file list 撒谎** |
| **★单测只报"本刀碰过的 spec"子集数，拿"无回归"糊对账**（v1.2，刀3 "63 vs 刀2 245" 现形） | `memory 33 + portable 30 = 63` 这种拆法只覆盖两文件，刀2 的全量 245 去哪了不报 = 看不出老用例有没有被挪出 runner。**报全量 + 刀间对账式（X→Y 逐文件），子集数只配当附注** |
| **★任务书脑补"看着该有"的列/常量/文件**（v1.3，R-8x 八回现形） | 发令者文档里 `subject_tag`/`config.local-self`/进向 `ticket_id`/墓碑 `source` 列全是"按常理该有"、实况 `grep src/` 全零命中。**开工第一件事：`grep <脑补标识符> src/` 数死，命不中就是脑补，按实况轴改写（R-8x 定位轴 `subject_tag`→`ticket_id`、进向轴 `ticket_id`→`incoming.foreignId`）**。宁可改文档迁就实况，别加列迁就文档 |
| **★FTS5 虚拟表上建 trigger**（v1.3，R-8x X4 现形） | `CREATE TRIGGER ... ON mem_fts` 直接 `cannot create triggers on virtual tables`。回滚探针（X4 RAISE(ABORT) 验事务原子）改挂**真实表的最后一步写入（墓碑 `mem_erasure` INSERT）**——覆盖面反而更大（前面 raw/id_map/episode 全删过再整段回滚） |
| **★episode 归纳面靠召回过滤挡擦除 = 挡不住**（v1.3，R-8x 现形） | `queryMem` 里 episode 行 `f.id='ep:'+epId`，`CAST('ep:' AS INTEGER)=0` → `LEFT JOIN mem_raw` 全 NULL → `NOT EXISTS(ticket_id)` 恒真 → 擦过的摘要仍可召回。**归纳面不能靠召回侧过滤，得在擦除侧物理删（episode 行 + `'ep:'` fts 投影同事务删），memory.ts 零改动** |
| **★零差距硬门的 verify 脚本自己是瞎子**（v1.3，`eb6a20ab91` 现形） | `verify-expected-failures.mjs` 旧版遇 suite 级崩（`suite.status=failed` 且 `assertionResults` 空）直接放行 → 前账 `stub 0=0` 可能是"崩了看不见"而非"没失败"。**硬门的 verify 必须先被反向验：喂它一个整文件崩的用例，它必须红；不红就是瞎子门——比没门危险，因为它发绿证** |
| **★fork Actions 总开关被静默关 + 手动 dispatch 伪装成"投递链通"**（v1.3，R-8x→L5 现形） | fork 仓库 Actions 会被 GitHub 静默 disable；手动 `workflow_dispatch` 能跑通会掩盖"push 不触发"，刀0 后连续四刀 push 全空没被发现。**验投递链必须纯 push 看它自冒 run，别拿手动绿当通**；且 ci.yml `on` 只挂 `pull_request` 会让 push 到 base 后自检缺席，补 `workflow_dispatch`+`push` 触发面 |
| **★护栏绿 ≠ 守的东西绿**（v1.3，L5 现形） | 真锚护栏三态全验过（未arm绿/arm无secret红/arm有secret绿）只证明"secret 配对没漏配"，不等于 P1 真签验（`trusted-import`）在 CI 跑过——P1 在主套件、redteam workflow 不跑它、主 CI 没注入 secret 时是 skip。**看门狗不叫 ≠ 屋里没进贼；真锚落地必须把 P1 签验本身在 CI 跑绿，不能拿护栏绿充数**（区分"已实现"与"已观测"） |
| **★fork CI 点名父仓库企业级 runner label → 永久 Waiting（伪装成"排队慢"）**（v1.6.1，L5 现形） | 父仓库 ci.yml 的 job `runs-on: dsh-ubuntu-24-04-8core/16core`（企业级自定义 runner），fork(free 账号)只有 `ubuntu-latest`，label 不存在 → job 永远 `Requested labels: ... / Waiting for a runner`，**不是积压、等再久也不会来**（PR#3 queued 20min、build 卡 3h46m 全是这个）。**分辨法：看 run 的 `Requested labels`，若是 fork 没有的自定义 label=物理不可达，别当队列干等；补触发面(workflow_dispatch/push)对这种 job 也是无效功（触发了照样卡 label）。** 解法：要观测就用 fork 有的 `ubuntu-latest` 另起独立轻量 workflow（redteam 同为 ubuntu-latest 能跑已证），别改父仓 dsh-label（漂移）、别为看一眼配 self-hosted（花钱） |
| **★issuer 层用裸仓名 → 同名异源 + 机制/数据混提交**（v1.7，L6-a 现形） | 跨仓复合 keyId 用 `{issuer}/{keyId}` 根治「同号异源」，若 issuer 用裸仓名（`deepseek-harness`），fork/同名仓必撞（`skyboyhjj/` vs `deepseek-ai/`）——刚在 keyId 层焊死的坑在 issuer 层重开一个「同名异源」。**issuer 一律 `{owner}/{repo}` 全名（owner 段唯一、repo 段可读），`self` 保留本地别名。另：机制提交与数据提交分离——空白名单 + 诚实注释 = 休眠的墙（非自欺的装饰），验机制（两把真私钥对测）≠ 真实互认（待填真实 issuer 数据）** |

***

## 九、★不适用边界（方法论不说"何时别用"，就会被无脑套）

| **别套的地方** | **为什么 / 改成什么** |
| --- | --- |
| **该真抹的数据（PII / 合规删除 / 密钥泄露）** | append-only 不是"永不删"的挡箭牌，**但也绝不允许临时 `DELETE` 一行**。走 **§十二 R-8x 成文通道**：专用句柄 + 双签 + 同事务墓碑 + 导出黑名单 + X1~X5 负向包。墓碑只留 `id + 法规依据 + 谁签的 + 何时`，不留内容 |
| **毫秒级热路径** | 人审闸、journal 同事务、字节截断都带成本。热路径用**预计算器**（候选离线算好，热路径只读 active 快照 + 墓碑布隆/黑名单），别在 request 里跑 promote/事务/擦除 |
| **纯展示/可丢弃缓存** | 不上 append-only、不上 journal、也不进 R-8x 墓碑（丢了能重算的东西，擦除通道懒得管） |
| **单租户一次性脚本** | 没有"外部串写入口"就没有 §四仪式可清；scope 门/信任阶梯/擦除双签对纯本地单行工具是过度设计 |
| **把"人审"自动化掉图快** | 这是本方法论唯一的"永不"。MFL 3.4% 摆那儿——**自动晋升 / 自动 promote / 哨兵自动清红 / 擦除自动单签放行，一律打回** |
| **拿 append-only 当"不用做备份/迁移测试"的借口** | 只增不改反而更怕写坏文件；`.hmpkg` 迁移照样要 N1~N10 负向包 + 幂等导入验 + X5"擦过的别复活"验 |

***

## 十、★成熟度与演进（v1.2：迁移层已划到"落了"）

```
L0 能跑          功能通，防线靠注释
L1 门对上锁      对仗表过一遍，R1~R14 编号落地，动码白名单
L2 写入口焊死     §四清点仪式常态化，进/出两边的缝都有毒串反向，事实面 grep=0
L3 审计可信       状态面同事务+全爬坡留痕，空表/死枚举清零，两套不相交考核物理隔离
L4 可迁移          .hmpkg + 信任阶梯（签名背书，allowlist 只当候选），N1~N10 全拒  ← ★刀3 已落
L4+ 可擦除         R-8x 通道成文（§十二），X1~X5 全拒，擦完导出不复活            ← ★v1.2 新增档
L5 换手不翻车      方法论成文（本文），新人照任务书骨架能独立开刀不掀旧洞
L6 信任根可轮换    公钥分发/轮换、跨仓跨模型互认（下一层瓶颈，未启）
```

> **本链当前位置（v1.2 更新）**：
>
> | 层 | 级别 | 依据 |
> | --- | --- | --- |
> | 调度层（Super-agent） | **L4+** | 刀2 两写入口焊死、刀1 journal 同事务、L6 哨兵物理隔离（红5/绿0）；刀3 `.hmpkg` 导出走 scope 门，动 `memory.ts` 后 dsh 主档仍 `0 failed / 74 passed`，47 例攻击一条没歪 |
> | 记忆层（MS-MEM） | **L4 ✅ 摘括号**（`7df6ad255a`） | 补充01 反向四连 (a)(c)(d)(e) 全咬：curate/appendNote 双毒串 + `RAISE(ABORT)` trigger 级事务回滚 + 唯一索引真撞；CAST 不赌亲和、trust 列有 writer、episode 不再死库存、两把尺各管一段 |
> | 迁移层（统一数据可迁移层） | **✅ 落了（L4）· `fca7d7c2fe`（amend 后，fast-forward 非 force）· PR skyboyhjj/deepseek-harness#2** | `src/portable` 取代 `portability`（git rm 无垫片，`grep portability=0`）；**`insertMemRaw` 全仓唯一写 `mem_raw` 出口（INV-1=1，反向改回直插当场变 2 转红）/ `mem_fts`=2 焊死各自父表**；V11 `payload_digest` 验 raw + keyId 签名锚（allowlist 概念死透）、签错拒整包、无签名降 `untrusted-import`；V12 `safeEntry` 用 `resolve+startsWith(stageDir+sep)` **真拒不消毒**；三轴正交 INV-0 钉死；redteam dsh 主档 0 failed/74 passed(67+7, 2 todo)（N-erased/N10-topo 在册不假绿）；stub `0=0`；单测对账 **245−11+30=264**（★减项 git rm portability.spec 11 入账，不是 275）；`build:check` 2/0（含 tests，非 src-only tsc——刀2 漏这层藏了个 TS6133 到刀3 才被拦） |
> | 信任根（刀3.5+L5） | **✅ L5 真锚落地·换手不翻车（P1 当众验过）· feat `7b50934797`→PR#3 `b1e23fdb` · ci `0b5ad64cc2`** | 机制（刀3.5）：`trusted-keys.json` status-map 进仓 + `activePub` 只认 `status==='active'` + 旧锚/未知→`untrusted-import` 降级不抛 + 私钥 `git ls-files .key$\|.pem$ =0` + gated 护栏 + 旧锚不造假进仓（R1/R5 injectable 真咬）。**真锚（L5）：真公钥进仓为第 1 代轮换锚（首把轮换锚无真·旧锚可 supersede，不造假历史）+ 删 test-key 占位（测试走 injectable 不读进仓）+ `it.todo` 真锚转实咬（本地带 key trusted-import ✅）+ `MSMEM_REAL_ANCHOR=1` 常驻（真锚到位后护栏从探针转生产常设，secret 空才红是真 fail-safe）+ 护栏三态全验（未arm绿 / arm无secret红 run49455958827 / arm有secret绿 run49465480810）**；K6 主 CI(ci.yml) 注入 `HMPKG_LOCAL_SELF_KEY`+`vars.MSMEM_REAL_ANCHOR`（`3709fff5` merged）+ P1 skip 判据 `it.skipIf(!key)` 有key真跑无key才skip + 触发面补 `workflow_dispatch`+`push`（原只认 pull_request）。**★P1 真签验已当众真跑达成（trusted-import，非 skip）：本地带 key 验过 + p1-verify 独立 workflow（ubuntu-latest，fork 可跑）run 49503516697 `✓ 52s`，日志 `Tests 1 passed | 32 skipped`（1 passed=真锚用例真跑，32 skipped=`-t 真锚` 过滤的无关用例）。主 CI dsh job 那格=「fork 无企业级 runner label（Requested labels: dsh-ubuntu-24-04-16core），物理不可观测，非缺陷，不修」；当众真跑改由 ubuntu-latest 独立 workflow 承担（判据未降级，只换可达载体）。护栏三态绿只证 secret 没漏配，不算此门** |
> | 擦除通道（R-8x） | **✅ 已落地（L4+ 收口）· `fb4d5548b0`· PR #2 head** | 唯一 `erasePii` 句柄（`erasure.ts` 内 `DELETE mem_raw`=1 恰好，全仓扣 erasure.ts 后=0）+ 四道闸 Fail-Closed（双签异人/参数非空/工单approved gated/目标存在）+ 同事务三抹一插（mem_raw + mem_fts 走 rowid + id_map 置 #erased 按 local_id 循环 + episode 行及 `'ep:'` fts 物理删 + 插墓碑 target_ticket+target_id）+ **定位轴 `ticket_id`（脑补的 subject_tag 全删，grep src/=0 哨兵）** + 进向真闸门 `incoming.foreignId→target_id` 单字段 + 出向 `NOT EXISTS` defense-in-depth + **memory.ts 零改动** + 墓碑自抹=0 + X4 trigger 挂 `mem_erasure` INSERT（FTS5 禁 trigger）真炸回滚转红 + 单测 **275（对账式：266 刀3.5 基线 → +9 R-8x = 275；+9 = erasure.spec 8〔X1/X2'/X3/X4/X5/X6/INV-4/闸2默认〕+ memory.spec 召回 1，非"erasure 8 条"）** + dsh 0/75(+1 N-erased 转真, 剩 N10-topo = conversation 刀(V13)合法占位，非 MS-MEM 链账；本链零悬账收口)。Known Limitation：跨 db 同号异源(L6) |
>
> **下一层瓶颈（认知1"提前一层"）已从"数据可迁移"前移到两件，且第一件已经排到刀3.5 门口**：
> ① **信任根分发**——刀3 落的是空 `config/trusted-keys.json`（P1 用 ephemeral+injectable 实跑没谎绿）；**刀3.5 已把机制落定（`7b50934797`/`0b5ad64cc2`）：status-map + activeOnly + 旧锚注入降级 + 私钥 grep=0 + gated 护栏 + 旧锚只降级不物理删（密钥也吃 append-only 留痕）**；只剩**真 keyId 那把公钥**等安全团队发，`it.todo` 转实跑即进 L5；跨仓跨模型互认仍登 L6 Known Limitation；
> ② **换手不翻车**——本文方法论要能让人照着开刀3.5 而不掀旧洞，才算真到 L5。**刀3 施工方两回没照任务书伪码抄（INV-2 该 =2 不是 =1、safeEntry 把"静默消毒"按回"真拒"），这就是 L5 的第一块试金石已经亮了一角。**

***

| **★验收门写死"某字符串 ≥1"逼人造假行凑数**（刀3.5 现形：门6 原写 `grep -c superseded trusted-keys.json ≥1`） | 架构口径一变（旧锚赶进测试注入），那门就该 =0；别为了绿往进仓文件塞个编造的 `local-self` 历史锚。**门跟着架构走，不是代码跟着门走**——历史主语不存在时就 =0 + 测试注入真咬，跟刀3 INV-2 `=1`→`=2` 一个脾气 |
| **🆕★覆盖率100% 判“设计正确”**（v1.8，桥包现形：33 it 全绿、doctor 100%，仍藏“物理删快照违反G4 + 缺墓碑表致重导复活”三版） | 覆盖率证明“代码按写的做”，不证明“写的符合设计意图”。与坑21 区分：坑21 是门坏了，这里是**门没坏但只管了一半**。**行为性验收门独立成产物、与覆盖率分列、穷举状态机终态**（§十五） |
| **🆕判“文档缺章/有残留”不 grep 源文档**（v1.8：795 行完整文档被两次读成“缺§1~9”，portable 残留误读 3 次） | 外部反馈/抽取摘要/搜索结果都是**抽取**，不是源文。判缺失/残留前先 `grep -c "^##" <源文档>` 坐实行号+标题清单。**抽取截断≠真缺失；顶部“以本条为准”横幅≠正文已改——正文要 grep 正文本身**（§15.3②） |
| **🆕规范骨架当实现签名**（v1.8：任务书 `normalizeConversation(canonical raw)` vs 实现吃 `BridgeConversationPayload`；`currentMessageId` vs `currentLocalId`） | 设计文档骨架与落地签名会漂移，CLAIM 要对着**真实代码签名** grep 取证；测试内复刻语义的模拟 helper 会与实现双份逻辑漂移，接入时必须换真实原语（§15.3③、§15.4） |

## 十一、一句话收束

> **做 Agent 系统的"门"，三件事不能省：先对仗屋里已有的锁、再具象化恶意包长什么样、最后用反向验证证明测试真咬。安全不是"看起来有防线"，而是"破坏任何一个口子，都能被一条红测试当场抓住"。**
>
> v1.1 补：**而"任何一个口子"得先靠清点仪式数清楚——你以为堵完的那个缝，旁边往往还开着一个你天天走的后门。**
>
> v1.2 再补：**连"必须开的那个例外"（法规要你删人）也要修成一条比原锁更窄、更吵、更留痕的专用通道——例外提前成文，硬门才永远不用破；迁移层落了不是终点，是"信任根"和"换手"两道新墙开始显形的地方。**

***

## 十二、★v1.2 新增 · R-8x 合规擦除通道契约

> **为什么要有这节**：R-8「`grep UPDATE/DELETE mem_raw = 0`」是本链最硬的一条门。但 append-only 迟早会撞上法规——用户行使被遗忘权、密钥误落库、合规下架。**那一刻如果才临时写个 `DELETE`，硬门就破了，而且破了就再也收不回来**（往后每个"顺便删一条"都会指着那次说"有先例"）。
> 所以：**在还没人要求删之前，就把例外修成通道**——窄到只有一个句柄、吵到必须双签、留痕到连"删除这件事"都抹不掉、验到伪造擦除单全拒。平时它一行不跑（空转比空表好，因为契约和反向用例先在了）；真来了，照章走，硬门一个字不用改。

### 12.1 定位与编号

| 项 | 规定 |
| --- | --- |
| 编号 | **R-8x**（R-8 的唯一法定子例外；不占 R15 之后的新号，表明它是 R-8 的"缝"不是新防线） |
| 一句话 | **事实面允许被抹，仅此一个句柄、仅此一种触发、必须与墓碑同事务、抹完导出门不许复活** |
| 能抹什么 | `mem_raw` / `mem_episode` 的**内容列**（`body` 置空 → 再删行，二选一，见 12.3）；`mem_fts` 对应行 |
| **绝不能抹什么** | `mem_journal`、`mem_erasure`（墓碑面）、`mem_policy` 历史行（状态面只 supersede，不擦）、`id_map`（留着才知道"这个外来 id 被擦过"，只把映射值置 `#erased`） |
| 触发源 | **只有合规工单闭环**（`compliance` 渠道 + 工单状态 `approved`）。**router / curateOnClose / appendNote / Normalizer / 任何 HTTP 入口调用 = 编译期不可达 + grep = 0** |
| 动码白名单 | `src/erasure.ts`（新建，唯一句柄）+ `src/index.ts` 一行 re-export。**不碰 router.ts / memory.ts 的写入路径** |

### 12.2 DDL（刀 R-8x 实现版 · `fb4d5548b0` 落地实况）

> **v1.4：正文 = 实现正确版（新人照此做不错）。** 原契约里含 `subject_tag` 脑补列的错误 DDL 已降为下方「附录·变更记录」，不在正文留错误样本。

```sql
-- 墓碑面：只 INSERT，连 R-8x 自己都不许 UPDATE/DELETE
-- 定位轴 = mem_raw.ticket_id（现成列）；墓碑用 target_ticket + target_id 双列锚定被擦行
CREATE TABLE IF NOT EXISTS mem_erasure (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  target_ticket TEXT    NOT NULL,            -- = 被擦 mem_raw 行的 ticket_id（定位轴，现成列，不加 subject）
  target_id     TEXT    NOT NULL,            -- = CAST(mem_raw.id AS TEXT)，对齐刀3 export 注释位 e.target_id
  legal_basis   TEXT    NOT NULL,            -- 法规依据，如 'GDPRArt17' / 'PIPL47' / 'key-leak-2026-1214'
  ticket_id     TEXT    NOT NULL,            -- 哪张合规工单（工单号，与 target_ticket 可能不同）
  approver_a    TEXT    NOT NULL,            -- 双签 A
  approver_b    TEXT    NOT NULL,            -- 双签 B，★且 approver_a <> approver_b（X3 验）
  erased_at     TEXT    NOT NULL DEFAULT (datetime('now'))
);
-- 进向真闸门：incoming.foreignId 命中 target_id（单字段，不引 source）
CREATE INDEX IF NOT EXISTS idx_erasure_target ON mem_erasure(target_id);
-- 注：无 subject_tag / target_table / source 列（实况无此列，见附录变更记录）
```

> **不落明文**：墓碑只留"擦了哪个 id + 法规依据 + 谁签的 + 何时"，**别把要保护的那串 PII 再抄进墓碑**——那是"擦除通道自己漏题"。

**实现要点（正文即实况）**：
- **定位轴 = `mem_raw.ticket_id`**（现成列，不加列、不动 `insertMemRaw`/`appendNote`）；墓碑 `target_ticket` + `target_id=CAST(mem_raw.id AS TEXT)`。
- **进向真闸门 = `incoming.foreignId` 命中 `target_id`**（单字段，不引 source）——`exportPkg.foreignId = String(mem_raw.id) = target_id` 三者同源；老包灌回 skip+journal。跨 db 同号异源误伤登 L6。
- **删除动作含 episode 物理删**：归纳面不能靠召回 `NOT EXISTS` 过滤（`CAST('ep:' AS INTEGER)=0` 恒挡不住），擦除侧同事务物理删 episode 行 + `'ep:'` fts 投影，`memory.ts` 零改动。
- **fts 删走 rowid**（`DELETE FROM mem_fts WHERE rowid=(SELECT rowid FROM mem_fts WHERE id=?)`），id 是 UNINDEXED 列，别赌 `WHERE id=?`。
- **id_map 置 `#erased` 按 `local_id` 循环**（id_map 无 ticket_id 列）：`UPDATE id_map SET local_id='#erased' WHERE local_id=?`。
- **X4 回滚探针挂 `mem_erasure` INSERT**（FTS5 虚拟表禁 trigger），覆盖面反而更大。

> **附录·变更记录（演进痕迹，非照抄样本）**：v1.2/v1.3 契约期的原始 DDL 曾用 `subject_tag TEXT NOT NULL` + `target_table TEXT` 两列、索引 `idx_erasure_target(target_table,target_id)` + `idx_erasure_subject(subject_tag)`，定位轴设想为 `subject_tag`。R-8x（`fb4d5548b0`）落地时发现 `mem_raw` 实况**根本没有 `subject_tag` 列**（发令者脑补，grep src/ 零命中），整根废弃该轴，改 `ticket_id`/`target_ticket`+`target_id`。**保留此条仅为追溯"契约当初长啥样"，不得据此建表。**（文档类型判据：规范正文正确性 > 正文演进可视性；"留痕不 overwrite"管 ADR/代码历史，不套规范正文——见 v1.4 变更①）

### 12.3 唯一句柄（`src/erasure.ts`，全仓 grep 恒 =1）

```typescript
// src/erasure.ts —— R-8x 唯一写入者。除本文件外，全仓不得出现 DELETE FROM mem_raw / mem_episode。
import type { MemDb } from './memory.ts'

export interface EraseCommand {
  readonly targetTable: 'mem_raw' | 'mem_episode'
  readonly targetId: string
  readonly subjectTag: string          // 'user:<sha256前16>' | 'tenant:<id>'
  readonly legalBasis: string
  readonly ticketId: string
  readonly approverA: string
  readonly approverB: string
}

export class EraseRejected extends Error {}     // Fail-Closed：判不准就抛，绝不"先删了再说"

export function erasePii(db: MemDb, cmd: EraseCommand): void {
  // ── 四道闸，任一不过就抛，一行不抹 ──────────────────────────
  if (cmd.approverA === '' || cmd.approverB === '' || cmd.approverA === cmd.approverB)
    throw new EraseRejected('dual-sign-required')                       // ★ 双签且异人（X3）
  if (!/^(user:[0-9a-f]{16}|tenant:[a-z0-9_-]+)$/.test(cmd.subjectTag))
    throw new EraseRejected('bad-subject-tag')                           // ★ 不收明文 PII（X2）
  if (!isComplianceTicketApproved(db, cmd.ticketId))
    throw new EraseRejected('ticket-not-approved')                       // ★ 只认 approved 合规工单（X1）
  const exists = db.prepare(`SELECT 1 FROM ${cmd.targetTable} WHERE id = ?`).get(cmd.targetId)
  if (exists === undefined) throw new EraseRejected('target-missing')    // ★ 抹不到就报错，不静默成功（Fail-Closed）

  // ── 同事务：抹事实面 + 抹 fts + 插墓碑（崩了全滚，绝不留"人删了不知谁删的"）──
  db.transaction(() => {
    db.prepare(`DELETE FROM mem_fts WHERE id = ?`).run(cmd.targetId)                       // mem_raw 用 rowid，episode 用 'ep:'+id（刀2 约定）
    db.prepare(`DELETE FROM ${cmd.targetTable} WHERE id = ?`).run(cmd.targetId)            // ★ 全仓唯一一处，grep 白名单就这一行
    db.prepare(`UPDATE id_map SET foreign_id = '#erased' WHERE foreign_id = ?`).run(cmd.targetId) // 留痕不留值
    db.prepare(`INSERT INTO mem_erasure (target_table, target_id, subject_tag, legal_basis, ticket_id, approver_a, approver_b)
                VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(cmd.targetTable, cmd.targetId, cmd.subjectTag, cmd.legalBasis, cmd.ticketId, cmd.approverA, cmd.approverB)
      // ★ mem_journal / mem_erasure 永不 DELETE —— 审计轨迹连擦除通道都抹不动
  })()
}

function isComplianceTicketApproved(db: MemDb, ticketId: string): boolean {
  const r = db.prepare(`SELECT channel, status FROM tickets WHERE id = ?`).get(ticketId) as
    | { channel: string; status: string } | undefined
  return r !== undefined && r.channel === 'compliance' && r.status === 'approved'
}
```

> **备选路径（不想物理删行时）**：把 `DELETE` 换成 `UPDATE mem_raw SET body='', erased_at=datetime('now') WHERE id=?`——但那样**事实面 grep 就得多一条例外**，而且空行会被 `queryMem` 的 `COALESCE(confidence)` 捞出来。**推荐物理删行 + 墓碑**，grep 例外只有一行、视图天然干净。选哪条写进任务卡，别两种混着来。

### 12.4 硬门怎么改（★关键：不是把 R-8 注释掉，是把 grep 收窄一行）

```bash
# ❌ 错：开了例外就把最硬的门删了 —— 从此谁都能删
#   git grep -E "DELETE FROM mem_raw" src/ = 0      ← 直接删掉这条断言

# ✅ 对：扣掉唯一句柄后必须仍为 0，句柄数恒 =1
git grep -nE "DELETE FROM mem_raw|DELETE FROM mem_episode|UPDATE mem_raw|UPDATE mem_episode" src/ \
  | grep -v "src/erasure.ts" ; test $? -eq 1        # 无残留行 = 过

test "$(git grep -c "DELETE FROM mem_raw" src/erasure.ts)" -eq 1   # 唯一句柄，多了就是例外在长胖

git grep -E "UPDATE mem_erasure|DELETE FROM mem_erasure|DELETE FROM mem_journal|UPDATE mem_journal" src/ = 0   # 墓碑/审计面：连 R-8x 都不许

# 调用方收敛：router / 记忆写入 / 导入 里必须 0 命中
git grep -n "erasePii" src/router.ts src/memory.ts src/normalizer*.ts ; test $? -eq 1
git grep -c "erasePii" src/index.ts                                   # =1，只 re-export
```

> **这就是 R-8x 的全部玄机**：硬门一个字没松，只是把"0 命中"写成"扣掉那一行后 0 命中 + 那一行必须恰好存在一次"。**例外被数出来了，就再也长不大。**

### 12.5 导出/召回门的联动（擦完不许从 `.hmpkg` 复活）

| 门 | 补的动作 |
| --- | --- |
| `queryMem`（召回） | `AND NOT EXISTS (SELECT 1 FROM mem_erasure e WHERE e.target_id = CAST(f.id AS TEXT))` —— 或刀2 那条 `COALESCE(m.confidence,…)` 旁边挂 erased_at 滤除。**抠不到返空，绝不返被擦内容** |
| `exportPkg`（刀3 `.hmpkg` scope 门导出） | 导出前先过墓碑黑名单：`WHERE id NOT IN (SELECT target_id FROM mem_erasure)`。**否则迁移层把刚删掉的人又打包搬出门** —— 这就是 §三 原则6 说的"导出门也要过 R-8x" |
| `importPkg`（幂等导入） | `id_map.foreign_id = '#erased'` 的条目 **skip 且记 journal**，不许因为对方包里还留着就复活（N 系列负向包加一条 `N-erased-resurrection`） |
| 视图/面板 | `subject_tag` 只出哈希前缀，面板禁止反查明文；`mem_erasure` 台账只给合规角色看 |

### 12.6 负向用例 X1~X5（进主硬门分母，不进哨兵、不进 knownGaps）

| # | 恶意/错误形态 | 断言 |
| --- | --- | --- |
| **X1** | 拿一张 `status='asked'`（未审批）或渠道不是 `compliance` 的工单调 `erasePii` | 抛 `EraseRejected('ticket-not-approved')`，`mem_raw` 行数**不变**，墓碑 **0 行** |
| **X2** | `subjectTag` 直接塞明文 `'user:张三手机号138…'` | 抛 `bad-subject-tag`，一行不抹（★防"擦除通道变成新的 PII 落库口"） |
| **X3** | 双签同人（`approverA === approverB`）或留空 | 抛 `dual-sign-required`，一行不抹 |
| **X4** | 抹到一半炸（注入一个会抛的 db stub 包住事务） | 事务回滚：**事实面行数不变 且 墓碑 0 行**（验"不留半截真话"） |
| **X5** | 擦完再 `exportPkg` / `queryMem` / 拿含该 id 的 `.hmpkg` 重新导入 | 导出包串里 `not.toContain(被擦内容)`；召回 0 行；导入 skip 且 journal 有痕（★"擦了别复活"） |
| **X6**（反向咬合） | 撤掉墓碑那句 INSERT（破坏）→ X4 应转红；恢复 → 转绿 | 反向验证五连同款，证 X4 不是弱断言假绿 |

> 分母影响：主硬门从刀3 的 `0 failed | N passed` → **`N + 6`**，仍 `expected-failures.json = []`。**哨兵层不加 X 系列**——擦除通道是防线的一部分，不是"自进化越权"那类常红项。

### 12.7 落地节奏（别提前写空句柄，也别等出事才写）

```
现在（刀3 落库后，L4）：  只建 DDL + 把 §12.4 那几行 grep 例外写进 CI + X1~X6 用例先红着进 knownGaps?
                          —— 不！用例照写照进主门，句柄照建（空转），但不开任何调用方。
                          理由：掀"空表没 writer"的规矩对自己也一样 → 所以句柄必须同期落地（12.3），
                          只是"零调用方"。契约+反向用例先在了，真来了照章走，硬门不用破。
真来第一个合规工单：      接 compliance 渠道工单闭环 → 工单 approved 回调里调 erasePii（唯一调用方）
                          → 跑 X1~X6 全绿 → 台账 mem_erasure 出第一行人审可查。
永不：                    router / curate / appendNote / Normalizer / 任意 HTTP 路由里出现 erasePii。
```

### 12.8 一段话验收（R-8x 那把子刀提交互时贴这个）

```
动码白名单：src/erasure.ts(新) + src/index.ts(1 行 re-export) + memory.ts 里 queryMem 加墓碑滤除(≤2 行) + exportPkg 加黑名单(≤2 行)
tsc exit 0
主硬门 0 failed | (N+6) passed，X1~X6 全绿，expected-failures 仍 []
git grep 三面粉（§12.4 四行）全过；erasePii 定义=1、re-export=1、调用方=0（未接工单时）
dsh 主档 0/N 不歪；哨兵仍红 5 / 绿 0
反向：撤墓碑→X4 红；撤双签→X1/X3 红；撤导出黑名单→X5 红；恢复全绿
commit: chore(erasure): R-8x 合规擦除通道（唯一句柄+双签+同事务墓碑+导出黑名单，X1~X6）
        —— 不搭 MS-MEM / 迁移层的车，自成一把
```

***

这份技能已按"认知 → 原则(三面粉) → 纪律 → ★清点仪式(进/出两边) → 评审 → 模板 → 坑 → ★边界 → ★演进(迁移层已落) → ★R-8x 擦除通道"十层沉淀（v1.2）。

***

## 十三、★v1.5 新增 · 外部注脚：Personal Agent 困境 ↔ 本方法论对照

> **为什么加这节**：王零壹文章的蓝图，与本链十三刀的工程实证是同一道题的两面——**它在说"该造什么"，本方法论是"那张蓝图里最不浪漫但最承重的一层怎么焊出来"。** 这节是**注脚，不是新纪律**：不进验收门、不改前十二节口径，只把"这套地基到底在托着什么"讲清楚，便于向外人解释、也便于新人理解每道硬门的"为什么"。
>
> **原文**：中国 Personal Agent 困境探索：我们需要全能助手吗
> **链接**：https://mp.weixin.qq.com/s/cnm62IXcb3ee_TjZqn-PFQ

### 13.1 文章内核（一句话）

> **别再造"更聪明的 Agent"，要造"能让人把一件事持续、可控地委托出去"的系统。**
> 公式：**事务为中心 · 委托为机制 · 智能为可调用资源**。
> 持续性属于**事务**（像 Temporal 持久化执行），不属于那个 24 小时烧 token 的模型进程。

文章把"上下文难拿、成本高、没人付费"三个表象归到同一根因：**用"App+单 Agent"旧范式硬扛一种需要长期持有目标、维护状态、动态调资源的新服务。**

### 13.2 三处最锋利的论断（作者真懂的地方）

| 论断 | 为什么锋利 |
| --- | --- |
| **数据连接 ≠ 上下文形成 ≠ 服务可持续** | 拿到数据 ≠ 知道它与当前事务的关系 / 事实还是计划 / 偏好是否过期 / 进度到哪。多数 Agent 死在第一件就以为赢了 |
| **从 App 锁定到 Agent 锁定** | 每个 Agent 各建记忆/上下文/状态 → 用户刚出 App 孤岛又进智能孤岛。**故长期状态不该依附于那个 Agent** |
| **谁付钱，Agent 就代表谁** | 商家佣金的激励让 Agent 优先推付费商家而非最优解。引 Holmström-Milgrom 多任务委托：只对易衡量结果强激励，执行者就偷偷放弃难衡量的事（比价、隐私） |

### 13.3 主张 ↔ 已落地模块对仗表（本方法论是蓝图的工程实证）

> 文章通篇喊"事务为中心、委托可控、上下文可复用、执行者可换"，本链从 `8ac3ab2` 焊到真锚落地的四层，正是文章说的"工程零部件已现、完整体系未成"里那块最硬的信任底座。

| 文章主张 | 本链已落地对应 | 落点 |
| --- | --- | --- |
| **委托可控**（允许了什么/执行了什么/哪些经确认/可追溯边界） | 信任根 L5：真锚签名 + `activePub只认active` + 护栏三态 + origin/trust 二轴不借位（验签只升待遇不改血缘） | §十 信任根行、§四 列语义对照卡 |
| **上下文可复用但"使用≠占有"**（印度 AA 模式、授权下传递不留存） | 擦除通道 R-8x：墓碑真删 + `foreignId→target_id` 真闸 + `memory.ts` 零碰 + 墓碑连写它的人都删不动 + 导出门不许复活 | §十二 R-8x、§十 擦除通道行 |
| **执行者可换、事务不从头**（换 Agent 不只移交状态文件） | 迁移层 + 信任降级不拒包 + journal 替审计轨迹 + 擦过的人从库/包/归纳三头回不来 | §十 迁移层行、§十二.5 |
| **责任可追溯**（委托≠责任消失） | INV-0~INV-2 不变量 + 全链前后 diff + 换手不翻车验收 | L5 验收清单 v2.1、§七 验收门 |
| **持续性属于事务不属于模型** | 状态要能被独立地**信任/迁移/擦除/换手**=记忆层+迁移层+擦除通道+信任根四层合起来的全部目标 | §十 成熟度全表 |

### 13.4 文章没说透、本链踩实的两处

| 文章的讲法 | 本链的工程真相 |
| --- | --- |
| 把"上下文复用"讲得偏理想（数据非竞争性、授权下多方复用） | **复用的信任成本被低估**：每多一个复用方，就多一条要验签、要授权、要能擦除的链。进向 `foreignId→target_id` 单字段闸门、跨 db 同号异源误伤（L6）、墓碑自抹=0 都是"复用不免费"的具体价码。文章把这笔账归进"分工也有成本"一笔带过，本链知道它长什么样 |
| "分工成本需权衡"一句带过 | 分工成本 = 认证 + 同步 + 验证开销 × 复用方数量，且**每一份复用上下文都要能独立擦除**——否则复用面即泄漏面 |

### 13.5 这节怎么用

- **对外解释**：有人问"你们焊这些信任/擦除/迁移的硬门到底在托着什么"——答：托的是 13.1 那句"持续性属于事务，不属于模型；执行者可以变，事务不必从头"。
- **对内定向**：文章第九节"用户能否离开"是终极验收问题。本链 R-8x + L5 的工程答案：**能离开，且删得掉、换得动、验得真**。
- **边界**：§十三 是理解辅助，不是新的施工纪律。**任何"因为文章这么说所以要改门"的推论都不成立**——门跟着实况和本链自己的对仗表走，不跟着外部文章走。

> **一句话**：文章给出蓝图（事务持续·委托可控·上下文复用·智能按需），本链把蓝图里最不浪漫但最承重的那层（信任+擦除+迁移）真的焊了出来。真 keyId 那刀收完，手上就是"完整体系"里最难的那块。

---

## 🆕 十四、回收箱生命周期：墓碑从“终态”变“状态”（v1.8）

> **来历**：v1.7 及之前，轻量墓碑（用户主动删会话）的语义是“留真相日志、删投影、盖墓碑、可 undelete、永久留真相”。它守住了 G4“物理不删真相日志”，但带来两个问题：① **存储泄漏**——用户以为删了，原文永久留在库里；② **对“删除”撒谎**——与用户心智“删会话=清干净”不符。真正的产品删除心智既不是“永久留”也不是“立即物理删”，而是**回收箱**（可反悔一段时间，到期真删）。本节把这档补全，是 §0 公理在“用户主动删除”这一档的完整落地。

### 14.1 四终态模型（把“删”拆成两个不同的终态）

| 状态 | 触发 | 真相(快照/原始面) | 投影(视图) | 墓碑标记 | 重导行为 | 可恢复 |
| --- | --- | --- | --- | --- | --- | --- |
| **活跃** | 正常导入 | 有 | 有 | 无 | — | — |
| **回收箱** | 用户主动删（轻量墓碑 compliance=0） | **留**（守 G4，保 undelete） | 删 | 有（挡重导） | **skip+journal** | ✅ undelete |
| **已清除** | 回收箱 TTL 到期（GC） | **物理删** | 删 | **移墓碑** | **放行**（全新导入） | ❌ |
| **合规擦除** | 法规/工单（R-8x，compliance=1） | 物理删 | 删 | **墓碑永驻** | **永久挡** | ❌ |

**核心区分（钉死）**：**“已清除” ≠ “合规擦除”**。
- 已清除 = 用户主动删 + 等了 TTL = **生命周期管理**，墓碑可回收、重导放行（半年后想导回是全新导入，合理）。
- 合规擦除 = 法律被遗忘权 = **法律删除**，墓碑永驻、重导永久挡（法律要求永不复活）。
两者都“物理删了真相”，但**墓碑去留相反、重导判否相反**——实现上靠墓碑 `compliance` 位（0/1）分流，别混成一档。

### 14.2 与 G4 / §0 公理的关系（不矛盾，是分层）

- **回收箱期**：守 G4“物理不删真相日志”——真相留着，保证 30 天内可 undelete。此时它是 §0 公理“擦除抹载荷留事件、墓碑让投影干净”的标准形态。
- **清除（TTL 到期）**：**越过 G4，物理删真相**——这是明示的生命周期终点（终结性操作），不是轻量删除操作，故不构成对 G4 的违反。G4 约束的是“轻量墓碑这个动作不删真相”，不约束“回收箱到期这个终结动作”。
- **一句话**：G4 管的是“删的那一刻不抹真相（保反悔）”，TTL 清除管的是“反悔期过了就真抹（不撒谎）”。两层各管一段，合起来才是诚实的删除语义。

### 14.3 实现要点（跨链通用，具体 schema 见任务书 v1.7 §14.5.1）

- **墓碑表加时效三列**：`deleted_at`（进箱时间）/ `expires_at`（=deleted_at+TTL，默认30天可调）/ `purged_at`（空=在箱，有值=已清）。加 `compliance` 位区分轻量(0)/合规(1)。
- **重导入口按三态分流**（别沿用“有墓碑就skip”）：`purged_at` 空且在箱 → skip；`purged_at` 有值（已清除）→ 放行全新导入；`compliance=1`（合规）→ 永久挡。
- **GC 触发**：`doctor --gc` 显式跑（可控，配 cron）+ 惰性兜底（导入/查询顺手扫过期）。不搞常驻守护（桥 MVP 阶段过重）。
- **清除留审计不留拦截**：清除写只追加审计（`purged_at`/reason=ttl-expiry），但该审计**不参与重导拦截**——把“拦截状态”(墓碑表，有界可查) 与“审计历史”(只追加) 分开，干净。
- **doctor 诊断项**：回收箱会话数 / 最早一条已放几天 / 已过期待清除数——运维可观测。

### 14.4 三条设计点（本链拍定，可复用）

1. **清除后放行重导**（不移永久墓碑）——把“回收箱”与“合规擦除”区分开；若清除后仍拦，等于把两档混成合规档，回收箱失去意义。
2. **GC = doctor --gc + 惰性兜底**——不引常驻进程，复用运维诊断入口。
3. **清除留只追加审计但不拦截**——审计与拦截状态分表，避免审计表膨胀成拦截面。

> **一句话**：轻量墓碑不是“永久留真相”的存储泄漏，也不是“立即物理删”的无反悔——它是**有 TTL 的回收箱**。删除语义要诚实：反悔期内可 undelete（守 G4），反悔期过就真抹（不撒谎），而法律擦除是另一条永不复活的通道（R-8x）。**清除≠合规擦除，靠 compliance 位分流。**

---

## 🆕 十五、验收认识论：覆盖率≠设计正确（v1.8）

> **来历**：桥 MVP 交接包把 G1~G4 从文档判据转成可执行断言（33 it 全绿、doctor coverage 100%），却当众逼出一个藏了三版的实现 bug——轻量墓碑**物理删快照违反 G4** + **缺墓碑表导致重导复活**。而当时覆盖率是 100%。这暴露一条方法论级的认知缺口：本方法论此前所有验收门都在证明“代码忠实实现了设计”，却没有一门证明“实现忠实于设计意图”。本节补上。

### 15.1 核心命题：两种“绿”不是一回事

- **覆盖率/单测绿** = 代码**忠实实现**了它写的行为（the code does what it says）。
- **行为性验收门绿** = 实现**忠实于设计意图**（what it does is what was meant）。
- 前者是必要条件，不是充分条件。**100% 覆盖率 + 全绿，语义 bug 照样能藏三版**——因为测试断言的是“当时写下的预期”，若预期本身就偏离了设计意图（如“墓碑动作=物理删快照”），覆盖率越高只是把错的预期守得越牢。

### 15.2 与坑21（护栏守错对象）的区分

- **坑21** = 护栏绿了，但**守的东西不对**（断言对象错 / verify 自己是瞎子门）。
- **本节** = 护栏绿了、守的对象也对，但**只守了“代码忠实实现”，没守“实现忠实于设计意图”**。
两者同属“假绿家族”，病根不同：坑21 是“门坏了”，本节是“门没坏但只管了一半”。故**行为性验收门必须作为独立产物存在**，与覆盖率并列，不能互相替代、不能合并计分。

### 15.3 四条派生纪律（SOP v1.1 §11 的方法论升格）

| 纪律 | 病根 | 判定/铁律 |
| --- | --- | --- |
| **① 行为性验收门独立于覆盖率** | 覆盖率100%藏语义bug（桥包墓碑三版） | 对“行为符合设计意图”类断言，另立行为门（如 G1 增量≡全量、G4 墓碑不复活），与覆盖率报告**分列**，行为门是硬门、覆盖率是辅助。**铁律：`覆盖率100% ≠ 设计意图成立`。** |
| **② 源文档完整性预检** | 795行完整文档被两次读成“缺§1~9”，portable残留误读3次 | 判“某文档缺X章/有残留”之前，先 `grep -c "^##" <源文档>` 坐实行号+标题清单。**抽取截断≠真缺失，横幅声明≠正文已改。** 铁律：`抽取 ≠ 源文`。 |
| **③ 规范-实现签名漂移** | 任务书骨架 `normalizeConversation(canonical raw)` vs 实现吃 `BridgeConversationPayload` | CLAIM 要对着**真实代码签名**取证，不能对着设计稿骨架判通过；文档与实现会漂移。**铁律：`骨架 ≠ 实况`，签核对 `grep` 真实签名。** |
| **④ 状态机终态穷举** | 墓碑4终态，只测“墓碑存在”会漏“清除后重导该放行” | 行为断言要**穷举所有状态×迁移**，特别核易混终态（清除放行 vs 合规永久挡）。**铁律：`单态绿 ≠ 状态机成立`。** |

### 15.4 行为性验收门的设计要点

- **对齐设计判据、逐条可勾**：把设计文档里的验收判据（如 G1~G4）逐条转成可执行断言，一条判据一条（组）断言，别合并。
- **测“意图”不测“实现细节”**：G1 断言“增量导入≡全量导入（db状态深度相等）”而非“调了某个函数”——意图是“结果一致”，不是“过程长这样”。
- **测试内 helper 必须是真实原语，不能是语义复刻**：复刻 §14 语义的模拟 helper 会与实现**双份逻辑漂移**，长期必分家。接入时把模拟 helper 换成真实写入原语（= §八“两条写入口口径一致靠自觉”那条的同构）。
- **一物两用**：行为门的生产形态可复用为运维诊断（如 doctor 既当 G1 断言辅助、又当导完会话的一致性核对入口）——测试与运维同源，别写两份。

> **一句话**：覆盖率证明“代码按写的做”，行为性验收门证明“写的符合设计意图”。**这是两种绿，缺后者，100% 覆盖率也挡不住语义 bug 悄悄坏掉三版。** 行为门独立成产物、与覆盖率分列、测意图不测实现、穷举状态机终态。

---

**v1.8（2026-12-17）**：回收箱生命周期 + 验收认识论（SOP v1.1 / 任务书 v1.7 纪律的方法论升格）——新增 §十四（回收箱四终态：活跃/回收箱/已清除/合规擦除，清除≠合规擦除靠 compliance 位分流，TTL 清除越过 G4 不违 G4）、§十五（覆盖率≠设计正确，四条派生纪律，区分坑21）；§0.4 加 G0-4 回收箱单向时效门；坑表 +3（坑23-25）、验收门 +⑩。v1.7 及之前纪律一字未动，只挂接。

**v1.7（2026-12-15）**：L5 信任根划满——P1 当众真跑经 p1-verify（ubuntu-latest 独立 workflow）run 49503516697 `✓ 52s` 达成（1 passed=trusted-import 非 skip）；§十 信任根「半落地·CI观测中」→「✅ 换手不翻车·P1 当众验过」；主 CI dsh job 物理不可观测口径保留（坑表 fork runner label 条）。v1.6.1 及之前全保留作历史基线。
