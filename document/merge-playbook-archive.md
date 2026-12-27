# OMP Merge Playbook Archive

Historical merge-round measurements, incident triage, and superseded transport notes moved out of [`merge-playbook.md`](./merge-playbook.md). Historical evidence only; see ADR-0108 / ADR-0115 for the current read-only upstream policy.

## 双 tag 连续合并方法论（v18.1.13 → v18.1.14 实战归纳，2026-09-08）

上游连发两个 release 而本地落后两个版本时，**在一个 sync 分支上按 tag 顺序串联合并**
（v13 双亲 merge → v14 双亲 merge），不要跳过中间 tag 直接合最新——中间 tag 的
冲突解决结果是后续 merge 的基座，跳过会让 git 的 merge-base 落在更早的共同祖先上，
把本已解决的 Zeta 适配整批重新变成冲突（v14 直合出现过 604 冲突 vs 串联后的 22+584，
其中后者几乎全是可机械 resolve 的 scope 噪声）。

### 大批量冲突的分级 resolve

1. **先分类再动手。** 对每个 UU 文件取 ours/theirs 两侧，scope 归一化
   （`@linxiraos/*`↔`@linxiraos/*`、`pi-coding-agent`↔`zeta`、import 排序与空白）
   后比较：归一化相等的算 **scope 噪声**，整文件取 theirs + 跑 scope 重写
   （brand-overlay.ts + `@linxiraos/ → @linxiraos/pi-`、双前缀 `pi-pi-` 收敛）。
2. **批量 resolve 用 stage-3 blob 直写**（`git show ":3:<path>" > <path>` +
   `git add`）。Windows 上 `git checkout --theirs` 在索引含未合并 stage 时不可靠。
   批量脚本必须 checkout-index 与 add 分两步——checkout-index 只写工作树不动索引。
3. **共享文件里的 Zeta 行为必须先立哨兵，再动刀**：凡是把 Zeta 的**行为**（不只是
   符号）写进上游也有的文件，同一个提交必须给 `scripts/brand/zeta-sentinels.ts`
   加一条（`file` + 稳定的字面量 `symbol` + `why`），并在同一个提交里放行为测试。
   先例：`/delete` 现在要求显式 `yes`（上游是无参即删）、选择器删除只从
   `Ctrl+Enter`/Delete 经确认弹窗发起、重命名复用 `/rename` 的
   `setSessionNameAtPath`、选择器只列主代理。任何一条被合并抹掉，
   `check-zeta-sentinels` 直接红，不依赖"有人想起来"。
   优先级：能放进 Zeta 独有文件（上游没有的新模块）的就别改上游文件；必须改时，
   改动保持最小，行为判定集中在少数字面量上，哨兵只钉这些字面量。
3. **整文件取 theirs 的已知盲区**：stage-3 是 v14 全文件，会抹掉 ours 侧
   **冲突块之外**的 Zeta 独有内容。哨兵检查（`check-zeta-sentinels.ts`）兜住符号级
   丢失；符号之外还要防 **身份行丢失**（APP_NAME、ZETA_PROFILE、KEY_NAME、
   本仓库专属 disable 注释、i18n key）。用"Zeta 行计数对比"扫描
   （main 与工作树逐文件比 `/zeta|Zeta|linxiraos/` 行数差 >5 即嫌疑）收口。
4. **版本线三件套每次 merge 后必跑**：`set-version.ts` → `package.json` catalog
   13 键对齐 main → `bun install` → `check-version-consistency.ts`。changelog
   上游 section 重键（`## [18.x.y]` → `## [1.1.10-omp18.x.y]`）要全前缀匹配
   （`1[5-8].`），只重键当次版本会漏历史段。
5. **工具链是 Zeta 资产**：每次 merge 都会被上游 oxlint/oxfmt scripts 覆盖
   （根 + 12 个 per-package `check`/`lint`/`fmt`/`fix`）。逐文件从 main 恢复
   `check:tools` 等脚本与 `.oxlintrc.json`/`.oxfmtrc.json`；上游新代码里的
   disable 注释按同一套 oxlint 规则核对（noThenable→noThenProperty、
   no-eval→noGlobalEval、no-template-curly-in-string→noTemplateCurlyInString、
   no-unused-private-class-members→noUnusedPrivateClassMembers）。
6. **上游功能性 delta 必须手工移植**，整文件恢复 main 后逐 hunk 补：
   v14 的 IPC worker 父进程 watchdog（cli.ts +67 行，win32 ppid≤0 分支 +
   natives Process 探活 + 1s setInterval 兜底）和 idle-compaction async-wake
   守卫（agent-session.ts runIdleCompaction 首行 `#hasPendingAsyncWake()`）。
7. **测试契约随实现走，也随我们改过的实现走**：上游测试断言上游 shipped
   CHANGELOG 的版本号（如 18.1.12 uncategorized bullet），我们 rekey 后地址不可达
   ——契约不变，改测试的 fixture 寻址方式（读 shipped section body 过 summarize）
   而不是删断言。
8. **收口顺序固定**：scope 重写 → set-version/catalog/lockfile → 哨兵 → brand
   归零 → oxlint 归零 → `check:ts` → 行为测试（逐个 triage，区分 Windows-local
   已知噪声：natives 5s 加载超时、ENAMETOOLONG、symlink EPERM）。

### v18.3.2 → v18.3.4 实测：双 tag 步长的第二个数据点（2026-09-29）

在 `dev/main` 按规程串联两步：v18.3.3（454 文件/31k 行）135 冲突 →
v18.3.4（143 文件）15 冲突。干跑与实跑逐个相符，谱系检查两步均过。

- **结论 3（冲突量由"上游是否动了我们重写的面"决定）**：v18.3.3 的 135 个
  冲突 90% 落在 tui overlays/setup 与 coding-agent modes/controllers——上游
  该轮 autocomplete/@-mention/预测文本大改恰好砸在我们品牌化+mode API 最密
  的层；v18.3.4 只碰 session/ai 层，15 个纯机械。步长判据依旧看目录级
  独立性，但**冲突预算应按"上游改动 × 我们改动"的交集预估**，不看增量行数。
- **结论 4（批量 stage-3 + 类 4 恢复的作业顺序）**：先批 stage-3，再按
  `check-zeta-sentinels` + `check:ts` 报出的缺失面逐文件从 HEAD 重三方
  （merge-file），比逐 hunk 手解 135 个快一个量级；身份行扫描兜底。恢复
  后必须重跑品牌 overlay（PI_LOGO/icon.omp 这类不在哨兵里的面）。
- **结论 5（root bun test 不是本地门禁）**：root `bun test` 会扫进
  web-ui 的自有套件（vitest API 不兼容）与 Windows 符号链接族噪声；
  本地裁决用「worktree 基线差集法」（同测试在 HEAD 上跑对照）+ WSL Linux
  复核，CI 才是最终裁决。bunfig pathIgnorePatterns 已修剪 vendored 树
  （editor 退场后剩 termide + web-ui）。
- **新损伤类预警（候选第 11 类）**：vendored 树无 rustfmt.toml 时，cargo
  会向上发现 Zeta 根配置并按 hard_tabs 重排整个快照，fmt --check 门必挂；
  修法 = vendored 树放空 rustfmt.toml 阻断发现链（termide/VENDOR.md 层 3）；
  Go 树（editor）已随 vendored 载荷于 2026-10-16 退场，不再有此面。

### v18.2.6 → v18.2.11 实测：步长、失效边界与全树收口

在 `dev/main`（用户指定的实验分支）上按本规程合并，实测三步。冲突数与
`git merge-tree --write-tree HEAD <tag>` 的干跑预测**逐个相符**（171/171、175/175），
所以步长决策可以纯靠干跑做，不用来回试。

| 步 | 跨度 | 增量 | 冲突 | 类型 |
|---|---|---|---|---|
| v18.2.5→v18.2.6 | 1 tag | 32 文件 | 7 | 纯机械 |
| v18.2.7 轮 | 1 tag | 629 文件 | 171 | 含 Zeta 扩展模块 |
| v18.2.7→v18.2.11 | **3 tag** | 830 文件 / 798 commits | 175 | 机械为主 |
| （对照）→v18.3.0 | 4 tag | 1906 文件 / 997 commits | 325 | **含架构重构** |

**结论 1（步长由改动独立性决定，不由冲突量决定）**：跨 3 个 tag 与逐 tag 合的
冲突面几乎相同（175 vs 15+113+17=145），但步数少 3 次。反过来，一次跨到
v18.3.0 的冲突面只多 15%（325 vs 266），**却多出 227 个类型错误**——全部来自
v18.2.11→v18.3.0 的 hub 单体拆解（`src/tools/hub/*` → `tools/wait.ts` +
`irc/bus` + `registry/agent-registry` + `async/job-manager`）。判据是
`git diff <prev> <tag> -- <Zeta 扩展所依附的目录>`：目录级新增/删除即架构变更，
应单独成步；纯文件内改动可以攒着合。

**结论 2（scope 反写必须覆盖全树，不能只改冲突块）**：git 对无冲突文件做的是
auto-merge，那些文件里的 `@linxiraos/` import 不会进冲突列表。只重写冲突块会
留下数百处（v18.2.7 轮实测 600 处）。正确做法：merge 落地后按
`git diff --name-only HEAD $(git rev-parse MERGE_HEAD)` 取全部触及文件做重写。
`.zeta` → `.zeta` 同理，且 `.omp-plugin` 是品牌面注册表里的保留项，不得改。

**结论 3（Zeta 扩展模块用三方合并，base 取上一个已集成 tag）**：整文件取 ours
会丢上游功能（v18.2.11 轮的 `reset-usage-selector.ts`：ours 缺上游新增的
`providerLabel` / `redeemableCount` / `expiresAt`），整文件取 theirs 会删 Zeta
自有定义（`image-gen.ts` 的 provider 类型、`agent-session.ts` 的 mode API）。
对这两类文件跑
`git merge-file -L ours -L base -L theirs <ours> <base=v上一tag> <theirs+scope反写>`，
冲突块多为**纯增量 import**，取并集即可。

**结论 4（一个 re-export 能清掉上百个错误）**：`AgentSessionEvent` 在上游被移到
`session/agent-session-events.ts` 且不再从 `session/agent-session.ts` re-export，
而约 83 处 Zeta 调用点从后者导入。补回
`export type { AgentSessionEvent, AgentSessionEventListener } from "./agent-session-events";`
把 333 个错误降到 227，再降一轮。合并后 `TS2724` 计数最高的导出名就是首要线索。

**结论 5（收口扫描要跑在已提交树上）**：批量脚本按 Windows 路径回车处理 `grep`
输出时会静默漏文件，冲突标记能一路进到 commit。收口后必须
`git grep -lE "^<<<<<<< " HEAD`，不能只扫工作树。

**结论 6（merge 引入新依赖后必须刷新 lockfile）**：CI 的 bun-install 走 frozen，
merge 带来的新 devDependency（v18.2.11 轮是 oxlint 1.85.0 及其平台 binding）
不落进 `bun.lock` 就会让 install 步骤直接失败。合并收口的最后一步固定跑
`bun install` + `bunx bun2nix`。

**结论 7（"改成宿主注册"的重构要保留种子默认值）**：v18.2.8–.11 把
`tui/prompt/magic-keywords` 从"直接 import 三个内置高亮器"改成
`setMagicKeywords(specs)` + 空 registry。宿主（coding-agent
`modes/startup-composer`）启动时注册，所以 TUI 照常工作——**但裸用 pi-tui 的
消费方（本包自己的测试）什么都不高亮**，且该文件在本包全量跑时红 9 个、
单跑绿 0 个，表现为"跨文件污染"而非直接失败。凡是把内置表外置成注册表的
上游重构，合并时要给空 registry 播种内置默认值（`DEFAULT_*` 导出，形态与
注册函数入参一致），宿主仍可覆盖；并检查其它测试里 `setX([])` 之类的清空
调用是否会把同进程后续套件清空。

**结论 8（基线对照不要用 workspace 内的 worktree）**：为了做 merge 前后对照
建的 `.git/xxx` worktree 里，`node_modules/@linxiraos/*` 是指向**主树当前
代码**的符号链接，于是"在基线 worktree 跑测试"实际跑的是合并后的实现，对照
结论全错（本轮据此误判过两次）。可靠做法只有两种：在主树
`git checkout origin/main -- packages/` 再 `git checkout HEAD -- packages/`
还原，或新建 worktree 后**重装依赖**。验证基线时先确认
`readlink <worktree>/node_modules/@linxiraos/<pkg>` 指向自身。

**结论 9（CI 判定必须等 fan-out 阶段）**：CI 的 7 个前置 job（lint / rust /
native / web build）跑完后才扇出 10+ 个测试桶。只看前置阶段的 job 列表就下
"0 失败"会漏掉全部测试桶——本轮据此漏报过一次 v18.2.7 的失败。判定标准是
`gh run view <id> --json jobs` 里 **completed** 状态的 run，或至少等到
测试桶出现在列表里。

**结论 10（注入类全局必须两侧一起 sweep）**：类别 9 的 sweep 不能只做一半。
v18.2.8–.11 把 `eval/js/shared/runtime.ts` 的 `__zeta_import__` 改成
`__omp_import__`、`eval/py/runner.py` 的 8 个 `__zeta_*` 改成 `__omp_*`，而
消费侧 `rewrite-imports.ts` / `prelude.py` 仍发/调 `__zeta_*` —— 两半对不上，
每个含 import 的 JS cell 和 Python completion/judge_batch 桥直接
ReferenceError。判定方法固定：merge 后对每个注入符号在 **provider 与 consumer
两侧**各 grep 一次，两边名字必须一致；`__omp_tool_bridge__` /
`__omp_with_call_site__` 这类进程间协议名则两侧都保持上游名。

**结论 11（协议/设置面被上游体覆盖时，优先恢复我们的实现再逐项补上游增量）**：
两处同一形态——merge 用上游文件体覆盖了 Zeta 面：
`tui/prompt/magic-keywords.ts`（内置高亮器表 → 空 registry）与
`internal-urls/zeta-protocol.ts`（`zeta://` scheme → `omp://`）。两者在
main 上都有测试守着，症状是"本包全量跑红、单跑绿"（前者还会因
`setMagicKeywords([])` 污染同进程后续套件）。这类不要顺着上游测试改我们的
契约，而是恢复我们的实现，再把上游新增能力逐项并进来（`zeta-protocol` 的
上游版把 traversal 校验挪进了 URL grammar，我们的版本在 handler 里自己做了，
还多了 did-you-mean 建议，恢复即 superior）。

**结论 12（做基线对照前先确认 checkout 覆盖到了本次改动的路径）**：修完
`packages/` 下的文件后，用 `git checkout origin/main -- packages/` 做对照，
再用 `git checkout HEAD -- packages/` 还原。中间任何一次 `git stash pop`
或 `git reset` 都可能把刚修好的文件打回 HEAD 形态而无人察觉——本轮因此
把同一处修复重做了三次（umans cost、eval 符号、zeta-protocol）。**每次
基线对照结束后立刻 `git status` 确认工作树与预期一致。**

**结论 13（v18.3.0 实测：hub 拆解可与常规轮同等处理）**：v18.2.7→v18.3.0
单独成步，183 冲突（干跑 182，偏差 1），分桶收口后 `check:ts` **一次通过**。
此前"hub 拆解要额外几小时移植"的判断不成立——那 227 个错误来自 v18.2.7
轮遗留的断点，与 hub 无关；把上一轮 Zeta 扩展面（`agent-session.ts` 的
re-export 与 mode API、`image-gen.ts`、`zeta-protocol.ts`、`magic-keywords`
registry、eval 注入符号、`grep` 的 `zeta://` 分支）逐个修好后，hub 拆解本身
只增加了 16 个 modify-delete（全是 hub 文件删除，按上游删除即可）。**架构变更
仍然要单独成步**（它决定了这一步是否要重跑全部门禁），但工作量取决于断点是否
已在前一轮清干净，不取决于变更规模。

**结论 14（catalog 与 changelog 是每轮必清的静默面）**：v18.3.0 的 manifest
带入一份上游 catalog（12 键 @ 18.3.0），与我们自己的 13 键 @ 1.1.21 在同一
个 `package.json` 里并存。JSON 允许重复键、后者生效，所以 `bun install` 不报错、
workspace 解析也正常，只有 `check-version-consistency` 的重复键告警会指出来；
而 bun 在安装时会对每个重复键打一次 warn，容易被日志淹没。同时上游 changelog
段（`## [18.x]`）会随每次 merge 累积（本次清了 281 段），两者都要在收口时按
脚本清，不靠肉眼。

### v18.3.1 实测：注册表重构、扩展设置接线与新增 crate

**结论 15（注册表重构后，先查"旧面是否还有读者"再谈移植规模）**：v18.3.1 把单体
`SETTINGS_SCHEMA` 换成分布式 `register()` 注册表，字符串路径 API（`settings.get("x.y")`）
整体消失，改为类型化 handle（`cfgFoo.get(settings)`）。收口时若只把我们的键留在旧
schema 里，它们会**静默变成死设置**：`settings.ts` 不再 import 旧 schema，所有读取
路径拿不到值，全部回落到 `?? true` / 默认值——`check:ts` 零错误，功能表面正常。
判断标准是"谁还在读"而不是"有多少调用点"：本轮 12 个 Zeta 键里，5 个（`magicKeywords.*`、
`stt.enabled/language/submitTrigger`、`tts.localVoice`）已被上游的 `register()` 覆盖，
只有 `editor.*` 2 个真的没注册。1047 条 zh overlay **不需要重写**——它本来就是
id → 翻译的纯映射，而 handle 同时带 `id` 和 `definition.ui`，键天然对得上。

**结论 16（扩展读设置的正确形态是 handle，不是字符串路径）**：`ExtensionContext`
从来没有 `settings` 字段，`ExtensionRunner` 内部持有 `Settings`（`runner.ts:623`）
但没放进 context。官方扩展读法是 `cfgXxx.get(this.settings)`。要开放给扩展，正确
做法是把 `Settings` 加进 `ExtensionContext` 并在 `createContext()` 里填 `this.settings`，
再让扩展 import 对应的 `cfgXxx`——而不是传字符串路径的 `get()`，那在重构后已不存在。
本轮 `/editor` 的 `editor.autoInstall` / `editor.handoffSession` 一直靠 `?? true` 兜底，
接线后两个开关才真正生效。

**结论 17（新增 crate 必须同时核 Cargo.lock 与 BUILD.bazel）**：v18.3.1 引入
`crates/pi-vfs`。两类门禁各红一次且都发生在编译前：`Cargo.lock` 的 workspace 条目
被写成 `18.3.1`，CI 用 `--locked` 直接拒绝（本地 `cargo metadata --locked` 可复现）；
`crates/pi-walker/BUILD.bazel` 的 `deps = all_crate_deps(normal = True) + ["//crates/pi-vfs"]`
在收口时丢了，只留 Rust 侧的 `use pi_vfs::`，bazel 编译报 `unresolved import`。
Cargo 依赖与 bazel 依赖是两套声明，新增 crate 后两套都要对账。

**结论 18（陈旧 `.node` 会把整棵下游包挡在类型检查之外）**：本机 natives addon 是
9 月的旧构建，缺 v18.3.1 新增的 21 个导出。`check:ts` 按包顺序跑，第一个失败的
是 `packages/ai`（找不到 `appleFmAvailability`），**后面的 `coding-agent` 根本没被
检查**。也就是说"check:ts 绿"在本地是假信号：真正积压的 346 个错误全部在
`coding-agent`，而门禁只报了 6 个 `packages/ai` 的。收口这类"类型全红"的合并时，
先临时给缺失导出加 shim 让检查穿透到底，跑完立即还原（shim 不能入库）。这也是
`verify-bindings` 存在的意义：它把这件事从"类型检查被静默截断"变成"构建期硬失败"。

**结论 19（重构后先确认"消费者还在不在"，再决定移植量）**：注册表重构的实际
移植面远小于按字符串调用点估算的规模。`settings-zh.ts` 那 1047 条本地化一条都不用
改——它本来就是 id → 翻译的纯映射，而 `Setting` handle 同时带 `id` 与
`definition.ui`，键天然对得上。真正要动的只有"谁还在读这个面"：12 个 Zeta 键里
7 个上游已用 `register()` 覆盖，只有 `editor.*` 2 个真的没注册。判断顺序应是
「grep 消费者」→「看是否已迁移」→「才动手」，不是「数调用点」。

**结论 20（Zeta 扩展被 merge 整体覆盖时，从弃用前的最后一个 commit 取回）**：
本轮有三处 Zeta 扩展在冲突收口里被整体删掉，且它们的依赖（`hub/jobs.ts`、
`IrcBus.inbox`、`IrcAwaitTargetStopped`、`send({expectsReply})`、自适应等待阶梯）
也一起消失，只剩调用点悬空。`git log -S "<符号>"` 能定位引入它的 commit；
若该 commit 之后上游曾删除这块功能，就取**删除前最后一个**（`f89a6db15e9~1`）
而不是 HEAD。注意该 commit 的 `job-manager.ts` 与当前差 280 行（上游已演进），
只取需要的符号、不要整文件还原。

**结论 21（稳定步长 = 一个架构变更边界，不是固定 tag 数）**：本实验在 `dev/main`
上连合四个 tag（v18.2.6 / v18.2.11 / v18.3.0 / v18.3.1），冲突数依次 7 / 175 /
183 / 236，干跑预测与实际**四轮全对**（171/171、175/175、182 vs 183 差 1、236/236）。
冲突量与步长没有相关性：跨三个 tag 一次合（175）反而比逐 tag 合（145）只多 15%，
而含目录级增删的 v18.3.0（settings-schema 删除 + registry 新增 + internal-urls
集中化）单独成步时冲突只有 183。所以判据是**改动独立性**，不是 tag 数量或冲突数：

1. **常规轮**（无目录级增删）：可跨 2–3 个 tag 一次合，工作量按冲突面线性增长。
2. **架构变更轮**（目录级新增/删除、单体模块拆分为注册表一类）：**必须单独成步**。
   v18.3.0 的 hub 拆解和 v18.3.1 的 settings 注册表重构都属于这一类；把它们并进
   常规轮会让"上一轮遗留断点"与"本轮架构变更的破坏面"混在一起，无法归因——v18.3.0
   那次正是如此，多花的 227 个类型错误其实是上一轮遗留的。
3. 每轮之间保持 `check:ts` + 全部门禁绿，不要带断点进下一轮。

本实验的谱系已闭合：四个 tag 全部是 `dev/main` 的祖先（`git merge-base --is-ancestor`
逐个验证通过），每轮都是真实 non-squash merge commit。

**结论 22（上游测试携带原样契约，merge 收口必须逐个对照品牌面）**：v18.3.1 merge
后测试桶全红，根因不是逻辑回归而是测试里硬编码了上游的 `omp.` 品牌：
`utils/test/dirs.test.ts`、`utils/test/fixtures/local-day-probe.ts` 断言
`omp.2026-05-31.123.log`，而实现（经 `APP_NAME`）写的是 `zeta.`；
`coding-agent/test/debug/report-bundle-logs.test.ts` 整个 fixture 用 `omp.` 命名
却同时引用 `zeta.`。这类断言 `check:ts` 抓不到（字符串字面量两侧都是 `string`），
`brand-check` 也抓不到（`OH_MY_PI_ALLOW_FILES` 只覆盖了显式登记的文件）。
**收口时把"上游测试文件"与"品牌面注册表"做一次交叉比对**，比逐个跑测试便宜得多。
**注意**：`APP_URL`（`packages/utils/src/dirs.ts`）现在是我们自己的站点
`https://linxira-os.github.io/zeta/`——inference gateway 的归因头用它，**不要再跟
上游改回 `omp.sh`**（原文误称它是「注册表里刻意保留的共享基础设施」，2026-10-14
按现实修正；`brand-check` 没有钉住这一行，别指望守卫兜住）。

**结论 23（共享工具函数的 null 语义要读实现，不要凭名字推断）**：
`extractLiteralAndChainSegments` 的用途是审批 `a && b` 链，末行有
`segments.length < 2 → return null`，所以它对**单条命令**返回 `null` 而不是
`[{...}]`。调用方若写成 `if (parsed) return parsed.segments` 就静默拿到空数组，
新加的检测逻辑"看起来接上了、实测一条都不命中"。它还返回
`LiteralShellCommandSegment[] | null`（数组本身，不是 `{segments}`）。
**给这类函数写单测时先用 `-t` 单跑**，整文件跑会被相邻用例的耗时掩盖
（本次整文件 13.5s、单跑 183ms 的差异就是这么定位的）。


### v18.3.2 实测：品牌 sweep 的自伤面与 worker 哨兵门（2026-09-28 归纳）

merge commit `5390f63e490`（tag `7853b4e4999`，merge-base 验证通过）。本轮修复链
（manifest 重复键、selector 设置副作用大表、channel gate、rewind/zh overlay 等）
见 commit 历史；此处只录**可复用的结构性教训**。

**结论 24（内部 URL scheme 是品牌面，alias 不是长期方案）**：v18.3.2 把上游
`omp://` 文档协议带进树后，一度注册 OmpDocsAliasHandler 兼容上游测试字面量；
结论是 alias 只是把死面留着——正确形态是**全树 sweep 到 `zeta://` 并删 alias**
（src 代码、prompts 提示文档、docs/ 语料、crates 测试 fixture、tmp 前缀），
`brand-check` MUST_NOT_CONTAIN 禁 `omp://`，上游测试字面量随每次 merge sweep。
注册表加行「内部文档 URL scheme = zeta://」。

**结论 25（品牌 sweep 会自伤"必须点名上游"的代码，MUST_CONTAIN 是解药）**：
`scripts/merge-package-json.ts` 的 `OMP_SCOPE` 被机械 sweep 从 `@linxiraos/`
改成 `@linxiraos/`，`zetaKeyFor()` 变 no-op：上游依赖键走"第三方"分支原样
泄漏（每轮合并"重复键"损伤的真根因之一）。driver 测试 fixture 被同一遍
sweep 同化后对打坏免疫，只剩 2 个红测试是信号。修复：常量恢复 + fixture
还原 + **MUST_CONTAIN 断言 driver/测试必须携带 `@linxiraos/` 字面量**。
同理修掉 AGENTS.md/playbook/账本里被 sweep 搞成同义反复的 prose
（"上游 `@linxiraos/*`"应为"上游 `@linxiraos/*`"）。

**结论 26（worker 哨兵是"前缀门 + 常量"两侧结构，partial sweep 断家族）**：
`isWorkerHostSelector`（pi-utils）按 `__zeta_worker_` 前缀门禁，v18.3.x sweep
改了门和多数常量，却漏了 `__zeta_worker_daemon_broker`/`__zeta_worker_ida_host`
两个——daemon broker 子进程 argv 不过门、落回普通 CLI 命令图、socket 永不
绑定，**runtime/session 的 stale/cold-lease、CLI smoke、browser-relay 全家
同根因**，而 stderr 被 `ignore` 吞掉只剩泛化 ENOENT。修复：哨兵/环境变量
（`ZETA_DAEMON_*`、`ZETA_NATIVE_LIBRARY_PATH` 含 nix wrapper）全树归 zeta；
broker spawn 把子进程 stderr tee 进 `<runtime>/broker.err.log`，失败错误带
日志尾部——下一个静默启动失败会自己说话。

**结论 27（"旧实现 + 新测试"是契约撕裂，与 v18.2.11 镜像）**：v18.3.2 上游把
`resolveCodexSearchTransport` 改为直读 `params.model.baseUrl`（配置模型的
代理 endpoint 是一等来源），合并 resolve 保留了我们 registry 查找版实现、
却带入了适配后的测试 → 自定义 endpoint 分支永远进不去，4 个
web-search-codex 测试报"无凭证"。判定与修法同结论 11：**测试即契约**，
按上游语义改实现（`params.model.baseUrl` 优先、provider/registry 回退），
22/22 绿。另一处同形态：ACP `agentInfo` 被上游测试适配断言 `name: "zeta"`，
代码侧仍是 oh-my-pi 且挂在 brand-check allow list 上——allow list 条目与
测试契约冲突时，以测试为准并删条目。

**附带机械面**：测试树 tmpdir 前缀 `omp-*` → `zeta-*`（551 行）、
`'omp <命令>'` 提示串/注释（105 文件）、孤儿 `prompts/internal-urls/omp.md`
删除。native/unit 余项（edit-blackbox/read-plan-limit/read-guidance/
prelude-agent）本地被陈旧 1.1.7 natives 挡住（缺 `EditStore`，损伤类别 5），
CI bazel 现场构建裁决。


## v18.2.4 squash-sync 首轮 CI 失败分类与分诊（2026-09-17/18）

squash 树（backup 基座 + 2 提交）首次 CI：5 个 test 桶红。逐桶分诊结论与
新增教训——**每类先在"旧 main 基线 worktree"跑同一测试分清三态：Windows
本地噪声 / 确定性内容回归 / 程序性步骤缺失**，不要对着 CI 日志盲修：

### 新损伤类别 #10：manifest 重复 JSON 键 → 子进程 stderr 污染

- **指纹**：子进程 spawn 型测试成批失败（logger 字节契约、DailyRotateFile、
  ptree stderr、stderr guard、任何断言 `stderr === ""` 的测试），断言 diff
  里出现 `warn: Duplicate key "@linxiraos/xxx" in package.json:N`。
- **根因**：合并 driver union 把上游 `@linxiraos/*` 依赖与 Zeta
  `@linxiraos/*` 同名键并存的 manifest，再经 scope sweep 字符串改名后
  同一对象内出现重复键。bun 每次进程启动都向 stderr 打警告。
- **修复**：`object_pairs_hook` 计数去重全部 `packages/*/package.json`；
  预防：scope sweep 之后必须跑"重复键扫描"，合并 driver 改为按
  scope-mapped 名合并而非字符串 union。
- 本次规模：11 个 manifest / 48 个重复键。

### 程序性步骤缺失（非损伤）

- `committed rules.json matches a fresh compile` → 跑 `bun run gen:compat`。
- CHANGELOG `## [18.x]` 段随每个新 tag 合并重新出现 → 重跑折叠脚本。
- catalog/Astra、Codex discovery 96 连挂（本地）→ 大头是**本地陈旧
  natives `.node`**（类 5：`Failed to load pi_natives native addon for
  win32-x64`），本地 `packages/natives` 重建即消；CI bazel 现场构建无此问题。

### 全局符号 sweep 不能按扩展名白名单（v18.2.4 教训之二）

- `__omp_*` → `__zeta_*` 的 sweep 用 `--include="*.ts"` 执行，漏掉了
  `src/eval/js/shared/prelude.txt`（16 处桥调用改了 15 处，judge() 的
  `__zeta_call_tool__` 残留，本地绿、CI 红——vm 注入的字符串源码 ts 扫描
  天生看不见）与 `src/eval/py/prelude.py` 的符号对。
- 规则：全局符号改名的收口扫描一律 `git grep -n "__omp_<name>" -- .`
  （无后缀过滤），资源文件（.txt/.py/.js/.json/.kdl）逐命中判定。

### bun 1.4.0 bytecode 与上游 bun@>=1.4 的分歧（v18.2.4 教训之三）

- 上游 `compile-binary.ts` 新增 `bytecode: true`，上游 CI 按
  `packageManager: bun@>=1.4` 拉最新 bun 编译，正常；Zeta pin
  `bun@1.4.0`，该版本 bytecode 编译产物启动即崩
  （`SyntaxError: import.meta is only valid inside modules`，全平台，
  `--version` 就炸）——desktop smoke ×4 与 install-method smoke 同源。
- 修复：`bytecode: false` + 代码内注释记录分歧；bun pin 升级时回归验证。

### CI 日志判读：`::error::` 回显不是错误（v18.2.4 教训之四）

- GitHub Actions 会整段回显 `run: |` 脚本文本；`echo "::error::..."`
  出现在回显里不代表触发。定位真失败只认 `##[error]` 注解 +
  `Process completed with exit code`，再向上找具体 step 输出
  （packageManager、native addon target 两次误判都是回显坑）。

### 冲突标记扫描必须覆盖全部文本类型（v18.2.4 教训）

- 收口扫描的路径清单漏了 `nix/`（和任何非 packages/crates/scripts/docs 的
  目录）+ 非 ts/json/md 后缀（`.nix`/`.toml`/`.lock`/`.yml`）——
  `nix/bun.nix` 带着三处冲突标记进了两个提交，直到 Nix flake 评估红才暴露。
- 规则：标记扫描改为 `git grep -lE "^(<<<<<<<|>>>>>>>) " -- .`（全树、全
  文本类型，仅排除二进制），任何新目录加入仓库都要重新过一遍清单。
- bun.lock 变更后的配套动作再次确认：`bunx bun2nix -l bun.lock -c ../ -o
  nix/bun.nix`（bun2nix 2.1.2），lockfile 重复键去重后 bun install 不会
  自动重写 lock 文本，bun.nix 必须手动重生成。

### 分段快进推送的必然产物

- squash 分支是"重建的树"，**不继承完整合并分支已通过的任何清扫**——
  每个 tag 合并带进来的 CHANGELOG 段/scope/`.zeta` 残留在 squash 树上要
  **全部重扫一遍**（本次 CHANGELOG 311 段、scope 14 文件）。
- browser-launch 的 CfT buildId 适配：不能拍脑袋 pin 版本号，必须从
  启动器同源读取（browsers.ts 内部的 revision 常量/导出），否则
  `chrome/linux-151.0.7666.0` vs 实际 `150.0.7871.24` 的路径断言红。
- `[skip ci]` 在**多提交 push 事件里会抑制整次推送的 CI**（不只 HEAD）：
  "首提交 skip + 次提交触发"的计划落空——改用 workflow_dispatch 手动
  触发（`gh workflow run ci.yml --ref main`）。

### 待修复清单（按本分诊，修复 PR 内容）

1. manifest 去重（48 键）→ 消灭 logger/ptree/stderr 全家。
2. `bun run gen:compat` → rules.json 对齐。
3. browser-launch.test buildId 从启动器同源读取。
4. tui terminal-capabilities Warp/Paseo 6 连挂（CI Linux 确定性红）→
   对照 v18.2.3/v18.2.4 上游实现逐 hunk 核对 CorePkgs 的手工合并。
5. sdk-mcp-instructions（xd:// inventory 空）/ rules-reload ×3 /
   main-interactive-input：旧 main 本地同样红 = Windows 噪声；但 CI
   Linux 上红的部分需在 Linux 语境复核（rules-reload 的 `.zeta/rules`
   fixture 路径与 discovery 顺序是首要嫌疑）。

### 测试契约迭代的流程教训（v18.6.0 轮实测）

### v18.9.1 轮实测：sweep 的判据不能复用 sweep 自己的模式（2026-10-12 归纳）

**结论 28（替换的正则带 lookbehind 时，"复查"必须换一种办法）**：把补全脚本里
的 shell 函数名从上游 `_omp*` 归到 `_zeta*` 时，替换与复查都用了
`(?<![_\w])_omp_`。而 JS 字符串里的 `\n\t\t\t_omp_comma` 是**字面反斜杠 + 字母
`t`**——`_omp_` 前面是单词字符，lookbehind 一律拦下：生成器 1 处、测试 3 处
（`_omp_cmd_`/`_omp_comma`/`_omp_call`）漏扫；复查复用同一模式自然报 0，
**自证通过**，直到 hosted CI 在 `completions.test.ts:69` 报错才暴露。

规则三条：①替换后换一种判据验收——裸子串计数（`grep -c "_omp"`）不共享同一盲点；
②**守卫规则同样不能复用坏判据**，否则它对同一盲点失明：把守卫去盲点
（去掉 lookbehind，用 `_omp_(comma|root|call|cmd_|tools|models_list)\b` 精确点名）后
**先跑一次确认它抓到已知残留（4 处）**，再清理——"守卫抓到已知现场"才算验证过，
不是"跑出 0"；③凡是"前/后不是单词字符"式的边界，遇到 `\t`/`\n` 这类转义序列一律
失效，涉及字符串字面量的 sweep 一律用**纯子串**做判据。

1. **子代理在飞时禁止 `git add -A`**：会把子代理的半成品（dump-*.txt、中途形态测试）扫进提交——CI 把 scratch 测试当真测试跑（v18.6.0 第三轮 hfp-debug.test.ts 事故）。stage 显式列文件，或等子代理完成后 gate。
2. **TUI 锚点保持的正确机制**：transient 行（autocomplete 建议帧等）造成增长时，头部裁剪（head-clip）在持续 provider 增长（jump list）下错误——写入时无法区分 transient/persistent 增长。正确机制：增长照常滚动 + 未提交推挤记账 + 收缩时 CSI Ps +T 回拉锚点。
3. **fixture 字面量漂移是品牌守卫盲区**：测试契约 resolve 的类型几乎全是类 11/22 字面量漂移（ZETA_PROFILE、omp. 日志名、zeta/task/ 前缀、omp fixtures/URL/shim 名）——它们活在测试 fixture 的上游形字面量里，brand-rules 跨面 token 守卫不覆盖。合并时对上游触碰的测试目录跑 fixture 字面量专项 grep。
