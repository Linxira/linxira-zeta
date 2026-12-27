<!-- 本文由 AGENTS.md 规整拆分而来（2026-09），随 merge-playbook/release 流程维护。 -->

# OMP Release Merge Playbook

OMP release 合并的操作手册。硬性边界（tag 规则、禁止项、品牌注册表、损伤类别
triage 表、推送门槛）在根 `AGENTS.md`，本文只放操作步骤与工具用法；CI/发布机制
见 `document/release.md`，编码约定见 `document/dev-conventions.md`。

## 六阶段管线

每次 OMP release 合并按以下六个阶段推进。AGENTS.md 保留的是一页摘要；这里是
每阶段的执行细节。

1. **完整 tag 合并。** 用户点名确切上游 tag（如 `v18.1.10`），用
   `git ls-remote --tags omp-upstream refs/tags/<tag>` 核实远端 tag 名与 peeled
   commit SHA，并把该不可变 SHA 记入 sync ledger（`document/upstream-sync.md`）。
   若本地已 fetch 的 tag 与远端不一致：停下上报，不许 force-update 或默默接受
   被移动的 release tag。从 `main` 切出短生命周期
   `sync/omp-release/<release>` 分支（优先在隔离 worktree 里），对核实过的 tag
   做真正的 non-squash merge；合并后 `git merge-base --is-ancestor <tag-commit>
   HEAD` 必须成功，证明完整上游 release 已在历史中。
2. **结构修复。** 处理损伤类别 1–3：`workspaces.catalog` 全部 13 个键（14 个发布
   包含不在 catalog 的 `@linxiraos/zeta-web`）对齐 Zeta
   键名与版本线；npm scope 按"上游包名 → Zeta 发布名"**映射改写**（`omptype` →
   `@linxiraos/zeta-schema`，不是机械 scope 替换）；Cargo workspace 版本 +
   committed bindings 用 `bun scripts/set-version.ts <当前 Zeta
   版本>` 整线对齐（natives 版本线由稳定机制符号 + 构建期值戳承载，无逐版本哨兵名可改），再 `bun install` 刷新 lockfile；逐项恢复冲突解决中静默丢失
   的 Zeta-only 代码（清单见 AGENTS.md 损伤表第 4 类）。**Gate：`bun scripts/
   check-version-consistency.ts` 零漂移 + `bun run check:ts` 零错误**，两关都过
   才进品牌阶段。
3. **品牌 overlay。** 跑 `bun scripts/brand/brand-overlay.ts`（脚本已入库，
   `--dry` 可先预览），在逐 bucket 测试 triage 之前执行——机械 token 先扫掉，
   剩余测试失败就全是判断题（见下文"品牌 overlay 与守卫使用"）。
4. **逐 bucket 测试契约 resolve。** 对合并触碰到的每个上游测试文件，对照它的
   `v<tag>` 版本逐文件 diff、逐文件 resolve；上游同一 commit 同时改实现和测试
   （或文档）时，成对整体接受。**Tests must be merged as contract, not as
   ours-vs-theirs text.**（`v17.2.11` 教训：`38b61ae342` 把 retry-after delay
   30s → 200ms 改到上游，合并却保留了我们的 `delayMs: 30_000` 旧断言，CI 红。）
   `.zeta` fixture 路径类损伤（AGENTS.md 损伤表第 6 类）在本阶段处理：只在
   Linux/XDG 分支生效的测试，Windows 本地全绿不代表合并适配完整。
5. **brand-check 归零 + 全测试绿。** `bun scripts/brand/brand-check.ts` 必须
   exit 0——判断题命中逐条手工 resolve（改代码或按依据扩 allow-list），不许为
   过检查而删断言。全测试套件绿，注意第 6 类损伤只在云端 Linux CI 显形。
6. **归纳回规则表/AGENTS。** 更新 `document/upstream-sync.md`（prior baseline、
   source tag、source SHA、Zeta starting commit、conflict decisions、checks、
   final merge commit）；出现新的 token 类别就扩 `scripts/brand/brand-rules.ts`
   规则表，出现新的损伤类别就补 AGENTS.md 损伤表；产品前门（README/logo/名称/
   主页/安装文档）在完整合并之后用单独的 branding-overlay commit 恢复 Zeta
   呈现。最后过 AGENTS.md"推送 sync 分支前的最低门槛"再 push。

## 合并操作要点

以下为各阶段的硬性操作规则（AGENTS.md 保留压缩版，此处为全文）：

- **只从官方 release tag 整合。** Never integrate raw upstream commits,
  `omp-upstream/main`, arbitrary SHAs, individual files, partial diffs,
  cherry-picks, rebases, or squash merges. Do not skip incoming files to make
  a release sync easier.
- **`sync/omp` 是上游镜像，不是产品分支。** It may only be fast-forwarded from
  upstream; it is not merged into `main`.
- **冲突在完整 tag 合并内解决。** Preserve intentional Zeta behavior through
  documented conflict decisions, then make any required Zeta brand, package,
  Bun, CI, or product adaptations in separate commits after the merge. Do not
  use later untagged upstream work to resolve conflicts.
- **无 `.omp` 兼容面。** Zeta's config dir is `.zeta` and `~/.zeta` only; we do
  not maintain legacy `.omp` path aliases — the compatibility cost outweighs
  the value. Upstream tests or docs that carry `.omp` paths must be adapted to
  `.zeta` during the merge and that decision recorded in the ledger
  (e.g. `acp-agent.test.ts` wrote `path.join(cwd, ".omp", "agents")`; zeta
  resolves `.zeta/agents`).
- **产品前门是 Zeta 资产。** Treat the root `README.md`, Zeta logo assets,
  product name, homepage, install instructions, and public examples as
  Zeta-owned product surfaces. A release merge must never skip their upstream
  history; instead, follow the complete merge with a separate, documented Zeta
  branding-overlay commit that restores the approved product presentation. Do
  not let upstream README text become the default Zeta front door.
- **每次 sync 更新 ledger。** Every release sync updates
  `document/upstream-sync.md` with the prior baseline, source tag, source SHA,
  Zeta starting commit, conflict decisions, checks, and final merge commit.
  A release sync reaches `main` only after its focused checks and required CI
  pass.
- **自动化必须保守。** Automation must require an explicit `--tag <tag>`
  argument, reject branch names and bare SHAs, verify the remote tag before
  merge, and produce a merge-tree/conflict report before changing a product
  branch.
- **Tag 逐文件契约 resolve 的对照基准是 `v<tag>` 版本**，不是 `omp-upstream/main`
  ——main 上可能有未进 tag 的中间态，拿它对照会把未经 release 的行为当契约。

## 冲突分级：内容性 vs 功能性（2026-10-18 立规）

**动手 resolve 之前，先把冲突按路径分级并报出表格（数量 + 文件清单）。** 顺序错的代价是
把"上游新增的特性描述"当成"我们的文档"留在旧版本，或者把功能性冲突用文案替换糊过去。

| 类别 | 判据 | 处理 |
|---|---|---|
| **内容性：文档/描述** | `docs/**`、上游 `*.md` | **取上游**（新增特性说明必须移过来），随后按品牌规则重放我们的命名/资产替换；**绝不**保留旧版本文档 |
| **内容性：测试契约** | `**/test/**`、`test/*.test.ts` | 整文件取上游（上游同时改了实现与测试，成对收），再按源码实际符号做 `.omp→.zeta` 与运行时全局名对账 |
| **功能性：代码** | `packages/**/src/**`、`crates/**` | 上游语义优先；随后从 `git show main:<path>` 重放 Zeta-only 增量（mode API、sdk sinks、IRC auto-reply、`__zeta_*`、`ZETA_*`、UA、CLI 提示等，producer+consumer 成对） |
| **根清单与锁文件** | `Cargo.toml`、`Cargo.lock`、`bun.lock`、`MODULE.bazel.lock` | 单一 owner 处理：版本线保留 Zeta（`1.2.x`），依赖面取上游后重生成；`Cargo.lock` 动过必须刷 `MODULE.bazel.lock` |

要点：

- **增量也要取上游。** "不冲突"不是唯一条件——冲突时上游新增的文档、资产、描述同样必须
  整体移入，再从 `main` 重放我们的改写；把上游文档整份丢回旧版属损伤。
- **分级表进账本。** `document/upstream-sync.md` 记录每轮的分类计数与特殊判定，下一轮直接对照。
- 分类完成后才算开始 resolve；任何"先解几个看看"的做法都禁止。

## 品牌 overlay 与守卫使用

品牌残留工作分两层：**机械规则进脚本**（`scripts/brand/brand-rules.ts` 是唯一
事实源），**散文只留判断**。AGENTS.md 品牌注册表逐行人工核对，脚本兜底防回归；
brand-check 已进 CI check job（"Brand residue guard" 步骤，类型检查之后）。

### brand-overlay.ts（apply / --dry）

```
bun scripts/brand/brand-overlay.ts --dry   # 预览将被改写的行
bun scripts/brand/brand-overlay.ts         # apply：直接改写工作树
```

- apply 模式基于 `git ls-files` 扫描受跟踪产品源码，把 brand-rules.ts 里
  **Zeta 规范形无歧义**的机械 token 批量改写：`USER_AGENT = \`omp/\${VERSION}\``
  → `zeta/`、`PREVIEW_TITLE`/`APP_NAME`/profile alias 的 `"omp"` → `"ζ"`/`"zeta"`、
  `name: "oh-my-pi"` → `"zeta"`、`.omp` 路径 fixture → `.zeta`（skills/agent/
  plugins/cache 等参数面）、mcp/theme schema URL 指向 Zeta 仓库 raw 地址、
  doc-comment 与 `$XDG_*/omp/` 文档路径、`.omp\` Windows 路径等。
- **幂等且刻意窄**：只改无歧义 token。语义面（测试契约、上游互操作面）留给
  人工逐文件 resolve；跑完 overlay 后用 brand-check 看还剩哪些需要动手。
- 执行时机：阶段 3——结构修复之后、逐 bucket 测试 triage 之前，让剩余测试
  失败全是判断题。

### brand-check.ts（CI gate）

```
bun scripts/brand/brand-check.ts          # gate 模式：有未解决命中 exit 1
bun scripts/brand/brand-check.ts --json   # 机器可读报告
```

扫描受跟踪产品源码里品牌注册表禁止的上游 OMP 标记（`PI_LOGO`、`@linxiraos/`
scope、越界 `.zeta` 路径、π 进入 ζ 品牌面文件、MUST_CONTAIN 断言缺失等），
任何未解决命中都 exit 1，合并不得静默回退 Zeta 产品面。判断题（语义分歧、
测试契约）不是它的职责——按本文"逐 bucket 测试契约 resolve"处理。

### brand-rules.ts 规则表与五级分类

`scripts/brand/brand-rules.ts` 的表按五类语义分组；每条规则带一行理由注释。
命中一条上游标记时，先判断它属于哪一级，再决定动作：

| 级别 | 含义 | 落在哪个表 | 动作 |
|---|---|---|---|
| **must-replace** | Zeta 规范形无歧义的机械上游 token | overlay 的 `REWRITES`；`MUST_NOT_CONTAIN` 全树禁令（`PI_LOGO`、`` USER_AGENT = `omp/` ``、`@linxiraos/` scope 等）+ `MUST_CONTAIN` 正向断言（`USER_AGENT = zeta/${VERSION}`、`CONFIG_DIR_NAME = ".zeta"`、`APP_NAME = "zeta"`、`ZETA_LOGO`、`icon.omp: "ζ"`、终端标题 `ζ`） | overlay 机械改写；check 兜底禁回归 |
| **allow-interop** | 必须继续读写 OMP 原生位置的互操作面（`.omp-plugin` 清单、discovery/zeta-plugins、`.ompshare`、browser-relay chrome key 等） | `OMP_PATH_ALLOW` | 保留；不得 sweep（`.omp-plugin` 是刻意保留面，见 AGENTS.md 注册表）。**主机名不在豁免面**：`omp.sh` 等上游 URL 由台账 + `scripts/check-shared-infra.ts` 管（2026-10-14 收窄，详见下文「共享基础设施台账」） |
| **allow-provenance** | 指向上游的出处引用（issue/URL） | `OH_MY_PI_ALLOW_PATTERNS`（`github.com/Linxira-OS/linxira-zeta`、`oh-my-pi#\d+`）+ `OH_MY_PI_ALLOW_FILES` 里的 provenance 条目 | 保留 |
| **internal-key** | 内部标识符/共享基础设施，改了会静默断功能 | `OMP_PATH_ALLOW` 的 `__omp`/`OMP_PROFILE`/`ompprurl` 等模式；注册表"Native Tokio 安装导出"行 | 保留；勿 sweep 成 `__zeta*`（v18.0.10 Tokio 静默不装教训） |
| **test-contract** | 测试 fixture/断言编码的上游兼容契约 | `OMP_PATH_ALLOW` 注释：test fixture 豁免（自洽临时路径）；CI 证明真分歧时逐 bucket resolve（skillful-toggle 教训） | 阶段 4 人工逐文件 resolve |

`SKIP_PREFIXES`（`web-ui/`、`temp/`、`document/`、`docs/`、`python/`、
`AGENTS.md`、`UPDATE-LOG.md`、vendored 代码、`plugins/` 等）永不扫描；
`PI_FREE_FILES` + `PI_FAMILY` 守护 ζ 品牌面文件（title-generator、welcome、
splash/outro、wizard-overlay）不得出现 π 族字符。出现新的标记类别：先扩
brand-rules.ts 规则表并注释理由，再让脚本吃掉它——不要靠散文记忆。

### 共享基础设施台账（商业面，与代码合并无关）

上游把一批共享/商业服务的域名硬编码在客户端里（中继 `my.omp.sh`、OIDC 登录
`auth.stencil.so`、模型发现源 `catalog.stencil.so`）。它们在台账
（`document/upstream-commercial-assets.md`）里逐项登记，机械守卫是
`bun scripts/check-shared-infra.ts`（CI `check` job）：出现未登记域名、或已知
域名出现在未登记的落点（测试文件豁免）即 exit 1；只改台账不改 `INVENTORY`
不会生效，只改代码不改台账会红。**品牌 sweep 自 2026-10-14 起不再把主机名当
豁免面**（`omp.sh` 曾有整体豁免，已收窄）；安装提示 `omp.sh/install` 是反面
例子——它被换成自家站点安装器并在 `INVENTORY` 中标为 `replaced`，复活即红。

（原「CI 上传通道 `build.stencil.so`」已于 2026-10-14 退役：本 fork 在该端点
永久 403，步骤与 `scripts/ci-build-upload.ts` 已删除，端点标为 `replaced`；
见 `document/upstream-commercial-assets.md` §3c 与 `document/release.md` 损伤类别 11。）

逐项现状、保留依据、待替代方案（`qa.omp.sh` → GitHub Issues、`skills.omp.sh`
→ `@linxiraos/linxira-skills`、`live.omp.sh`）与「明确不改」清单见
`document/upstream-commercial-assets.md`。**每次 release 合并后照表核对一次**，
顺序是：改台账 → 改 `INVENTORY` → 改代码。

### 预存 main 欠账清单

以下 `oh-my-pi` 残留**在 main 上即已存在**（与合并无关，`OMP_REPO` env 可覆盖
部分行为），已在 `brand-rules.ts` allow-list 注释里登记为 "Pre-existing main
debt"，留给后续 sweep，不属 merge-residue 修复范围：

- `packages/coding-agent/src/cli/update-cli.ts` — self-update 的 REPO/MISE 回退
  （update-cli REPO 回退）
- `scripts/fix-changelogs.ts`（+ 其测试）— `ARCHIVE_REPO` 默认
  `Linxira-OS/linxira-zeta`
- `scripts/ci-macos-upload-secrets.sh`
- `package.json` — `PI_IMAGE` docker tag 默认 `oh-my-pi/pi:dev` + robzeta scripts
- `CONTRIBUTING.md` — 标题仍是 "Contributing to oh-my-pi"（upstream-facing 文档）
- `scripts/rewrite-changelog.ts` — db path doc comment（`OMP_PATH_ALLOW` 注释）
- `scripts/install.sh` — 如有：当前无 `oh-my-pi`/`.zeta` 命中、也无 allow-list
  条目；合并若引入残留，先扩 allow-list 注释登记，再排期 sweep
- 其余 allow-list 条目为 fixture 级（gh/update-cli/git-hosting/oauth/otel
  probe/gallery-fixtures/telemetry 等测试与注释），同为欠账，见
  `OH_MY_PI_ALLOW_FILES` 逐条注释

## 推送前核对

按 AGENTS.md"推送 sync 分支前的最低门槛"逐项过：

1. `bun scripts/check-version-consistency.ts` 零漂移
2. `bun run check:ts` 零错误
3. 损伤表第 3 类 grep 扫描通过（每个 `@linxiraos/<name>` import 都能在
   `workspaces.catalog`/npm 找到）
4. `bun scripts/brand/brand-check.ts` 归零（exit 0）
5. 动过 `crates/` 时 `cargo fmt --all --check` 归零（品牌缩短会让 rustfmt 折叠决策翻转——v18.1.10 第 8 类损伤）

五关全绿才允许 push。 Feature Branch Workflow 的 merge-main-into-branch 前置
步骤照旧执行。

### sync 分支的 native addon：push 自动构建，dispatch 只做重跑

- **事实（2026-11-03 修正）**：`sync/omp-release/**` 与 `port/**` 已加入
  `ci.yml` 的 `on.push.branches`。push 走非 PR 路径，`native_addons` 会真构建
  source-matched addon，`rust_validate` 与 cross build 也会跑；`release_metadata`
  仍解析为 `is-release=false`（ref 不是 `refs/heads/main`，HEAD 也没有 release tag）。
- **历史教训**：v18.15.0 的 sync 分支从未跑过分支 CI，直接合入 `main`；本地
  `ci:check:full` 不做行为测试，LSP 的 split 撕裂只能在 main 的
  `test_coding_agent_native` 才暴露（CI-017）。旧文档因此要求手动
  `gh workflow run ci.yml --ref sync/omp-release/<release>`；现在保留 dispatch
  仅作为“自动 run 失败后重跑一次”的入口，不作为第一次验证。
- **仍要看的信号**：分支 run 必须 `success` 才能合入 `main`；push 只允许一次
  （一轮落地 ≤1 次 push），不要在每个修复后重复推。run 的 job 数要核对
  （`gh run view <id> --json jobs`），`cancelled` 没有信号。
- **环境红与真伤**：若分支 run 的 TS 桶大面积 `TypeError: ... is not a function`，
  先看 `native_addons` 是否成功、artifact 是否 source-matched；这是环境，不是合并伤。
  若 addon 已匹配，剩余红必须逐条定位，不能以“环境”放过。

### 共享测试契约的 role 字面量：TUI 角色命名空间

`packages/tui/src/**` 发出的语义 role 是 `zeta.*`，而上游测试断言 `omp.*`——两边
没有任何类型联系，`check:ts` 也不会报。v18.9.1 的 `omp.composer.*`、v18.10.0 的
`omp.btn`/`omp.ask.options` 是同一类损伤。合并后对上游**新增/改动**的测试文件跑一次
role 字面量专项 grep（`"omp\.[a-z]` 且属于我们拥有的命名空间），并把新命名空间补进
`brand-rules.ts` 那条 role 规则的 alternation——否则 brand-check 会静默放行。

## 上游增量合并规程（v18.2.5 起，唯一合并方式）

> 本节取代已废弃的压缩式 squash sync。核心原则一句话：**只合并上游原生
> tag 之间的差异；我们自己的差异永远不参与合并计算**。这一语义由 git 三方
> 合并自动保证，前提是 merge-base 恰为上一个已集成的上游 tag——所以本
> 规程的全部内容就是保住这个前提。

### 原理

- 三方合并：`git merge v18.2.6` 时，git 取 `merge-base(HEAD, v18.2.6)` 作为
  共同祖先，theirs 侧 = 祖先到 v18.2.6 的**净增量**。
- 上游树谱系连续（每个 release tag 都是我们上一轮 merge commit 的第二父）
  时，merge-base 恰为上一个 tag——增量合并天然成立，冲突只出现在「上游
  本轮改动的行 × 我们改过的行」的交集，量级为个位数到几十。
- **谱系断裂（squash 重写 / force-push / 跳 tag）会使 merge-base 退化为
  远古祖先**，theirs 侧膨胀为全量追赶窗口 diff。v18.2.1→v18.2.4 的
  1300+ 冲突、连续多轮 CI 损伤即此单一根源。

### 操作步骤（每步强制）

1. **fetch 回填**：`git fetch omp-upstream --no-filter tag v18.2.6`
   （partial clone 必须带 `--no-filter`，否则合并中途
   `remote unpack failed` 且整个 merge 回滚）。
2. **merge-base 验证（gate，不通过禁止合并）**：
   `git merge-base HEAD v18.2.6` 输出必须 == 上一个已集成 tag 的 peeled
   SHA（例：合 v18.2.6 时必须输出 `37273117021129e9...`（v18.2.5））。
   不等 → 谱系受损，停止，先修复谱系（联系维护者评估），禁止带病合并。
3. **增量预览**：`git diff --stat v18.2.5 v18.2.6` 一眼确认本轮增量规模；
   `git log --oneline v18.2.5..v18.2.6` 逐条过一遍提交主题。
4. **注册 manifest 合并 driver（合并前强制）**：`.gitattributes` 把 `package.json`
   与 `packages/*/package.json`（共 13 个 manifest）绑到 `merge=zeta-package`，
   而该 driver 的定义**只在本机 git config**（且带绝对路径）——fresh worktree、
   新 clone、CI runner 都不会继承。缺它时这 13 个 manifest 会退化成手工冲突。
   开始合并前先在工作 worktree 里注册：
   `git config merge.zeta-package.driver "bun <repo>/scripts/merge-package-json.ts %A %O %B"`
   （`<repo>` 为仓库绝对路径；`git config --get merge.zeta-package.driver`
   应回显该值。driver 定义见 `scripts/merge-package-json.ts` 头部注释）。
   - **语义（决定合并后要核对什么）**：driver 自 2026-10-15 起是**真三方合并**
     （`%A`=本分支 / `%O`=merge-base / `%B`=被并入侧），逐 leaf 决策：

     1. **Zeta-owned path**（`ZETA_OWNED_PATHS`：品牌/identity 字段、
        `packageManager`、`scripts.test:py`、`scripts.robzeta:install`）——
        恒取本分支值，被并入侧既不能覆盖也不能删除。
     2. **Zeta-only leaf**（本分支在 base 之上新增的 leaf）——归 Zeta。这一条
        是**结构性**的：Zeta-only 的 `check:*`/`gen:*` 脚本、`figlet` 这类
        Zeta-only 依赖、每个 `@linxiraos/*` pin 都自动受保护，**不再需要往
        keep-list 里逐条登记**（这正是 2026-10-14 事故的机制：漏登记一条就静默丢一条）。
     3. **其余 leaf**——普通 base→theirs delta：上游的改动/新增/删除生效，
        上游没动过的 leaf 保持本分支值（含本分支的删除）。两侧都改过的 leaf
        取上游值（与合并契约 upstream-wins 一致），driver 会把每个被拒绝的
        值打到 stderr，所以合并不再是"静默"的。

     两个嵌套路径按条目合并：`workspaces.catalog`（Zeta pin 表：`@linxiraos/*`
     走 Zeta 版本线；本分支动过的第三方 pin——精确 pin——保持 exact，未被
     Zeta pin 的键随上游 delta）与 `workspaces.packages`（保序并集，`plugins/*`
     必留、上游新增照收）。写文件前 driver 还会复核
     `erasureViolations()`：任何"本分支改过、被并入侧没动过"的 leaf 若没保住，
     driver **拒绝写入并 exit 1**（git 报冲突，不会带着擦除结果绿着过去）。
   - **事故参照**：2026-10-15 v18.10.0 同步合并（`6f89e908c67`，driver 重写前）
     一次静默擦除 17 个 leaf：`workspaces.packages[1]="plugins/*"`、六个
     Zeta-only 脚本、`devDependencies.figlet`、五个精确 catalog pin、
     `@typescript/native-preview`（`chore(toolchain)` 删掉的）被复活、
     `packageManager` 回退 `bun@>=1.4`、`test:py`/`robzeta:install` 指向不存在的
     `sdk/python/omp-rpc`，外加每个包的 `tsgo`→`tsc` 被回退；合并本身报
     "Merge made by the 'ort' strategy" 零冲突。driver 重写后：合并输出只剩
     上游真改动，`.gitattributes` 绑定的 manifest 与 `main` 完全不漂移。
   - **判据**：合并后 `git diff $(git merge-base <被并入侧> HEAD^1) HEAD -- package.json`
     应只有预期改动（含上游真改动）；或直接确认分支侧新增/改动的 leaf
     （`scripts.*`、`packageManager`、`workspaces.packages`、catalog pin）仍在。
     注意 driver 未注册时同一处改动会退化成可见的
     `CONFLICT (content): Merge conflict in package.json`（2026-10-14 实测），
     那是**好消息**——它说明 driver 没跑。
   - **修法**：按分支侧的值手工恢复，**并让它在 HEAD 上存在**（只留在
     merge commit 里、随后续提交被覆盖不算修复）；若 driver 报
     `REFUSED to write an erasing result`，先查 driver 规则与其测试，不要手工绕过。
   - **机械检查**：`bun scripts/check-package-json-merge.ts`
     （`--base <ref>` 指定基线；`--repo <dir>` 可指向另一个 checkout/事故复现仓库）
     扫描 `<base>..HEAD` 的 merge commit，报"第一父侧改过、merge 后仍缺/被回退/
     被复活"的 leaf（顶层键、`scripts.*`、`dependencies.*`、`workspaces.catalog.*`
     同粒度，dump 形如 `packageManager`、`scripts.check:nix-bun`、
     `workspaces.catalog.@types/bun`）；leaf 遍历与等值判定直接 import
     `scripts/merge-package-json.ts`（`manifestLeaves`/`sameJson`），不另抄一份。
     该 guard 覆盖全部 leaf（含 driver 自己合并的依赖段与 catalog），因此对
     2026-10-15 事故的 17 个 leaf 全部报红——见
     `scripts/__fixtures__/package-json-merge/`（事故真实 manifest + 旧 driver
     输出实录）与两个 test 文件。CI `check` job 与 `.gitea` 本地镜像都已接入
     （不新增热路径成本：同一 job 里 `check-merge-lineage.ts` 已经 unshallow）。
     **本地运行前提**：这个 clone（含 `temp/` 下的 worktree）是 shallow 的，guard 会先
     `git rev-parse --is-shallow-repository` 然后 fail loud
     （`package.json merge guard FAILED: shallow repository — run git fetch --unshallow first`），
     因为 shallow 会让"range 内 merge commit 与其父对比"退化成绿色空转。CI 里同一 job 的
     `check-merge-lineage.ts` 已经 unshallow，那边无需处理；本地要么 `git fetch --unshallow`，
     要么按 2026-10-15 两轮同步的实际做法加进程级覆盖：
     `GIT_SHALLOW_FILE=/nonexistent-shallow bun scripts/check-package-json-merge.ts`
     （只骗过 `--is-shallow-repository` 的判定；父对象在本 worktree 里其实是齐的——
     2026-10-15 实测 9 个 merge commit 逐一对得上，输出
     `OK: 9 merge commit(s) in origin/main..HEAD, no branch-side leaf dropped or reverted`）。
5. **合并**：`git merge v18.2.6 --no-edit`（双亲 merge commit，禁止 squash /
   rebase / cherry-pick 上游提交）。冲突按下方「大批量冲突的分级 resolve」
   + 共享契约处理：upstream-wins + Zeta surface 重应用（scope 映射、包名
   映射、.zeta 路径、ZETA_CODING_AGENT_DIR、`__zeta_*` 注入符号、品牌、
   Zeta-only 功能存活清单）。
   **合并后必须核对 manifest 没被 driver 吃掉或回退**（见步骤 4 的
   「语义」段）：`bun scripts/check-package-json-merge.ts`，或直接
   `git diff <merge-base> HEAD -- package.json`。分支侧新增/改动的 leaf
   ——Zeta-only 的 `check:*`/`gen:*` 脚本、`packageManager` 的精确 pin、
   `workspaces.packages`、精确 catalog pin——现在**按规则自动存活**（两侧都
   改过、以及 driver 有意让上游填充的 `@linxiraos/*` 段键除外），driver 也会
   在写盘前拒绝擦除结果；仍然要过一遍上面的机械检查，确认 driver 真的注册并
   跑了，而不是靠"合并没报冲突"。
6. **生成物新鲜度 gate**：合并落地后按需重跑并提交——
   `bun install`（bun.lock）→ `bunx bun2nix -l bun.lock -c ../ -o nix/bun.nix`
   → `bun run gen:compat`（**凡 rules/ 下 KDL 有变化必跑**，v18.2.5 教训：
   rules.json 留旧版导致 compat/conformance/tokenizer 套件全红）。
7. **收口扫描（无扩展名白名单）**：
   - 冲突标记：`git grep -nE "^(<<<<<<<|>>>>>>>) " -- .`
   - 上游符号/品牌：`git grep -nE "@linxiraos/|__omp_|ZETA_CODING_AGENT_DIR|PI_LOGO" -- .`
     （逐命中判定，豁免清单见 brand-rules.ts 与本 playbook 各教训节）
   - 覆盖全部文本类型（.txt/.py/.rs/.nix/.kdl/.toml/.lock 与无扩展文件都在
     扫描范围内——prelude.txt、tests.rs、bun.nix 三次踩坑）。
8. **门禁**：`bun scripts/check-version-consistency.ts` +
   `bun run check:ts` + `bun scripts/brand/brand-check.ts` +
   `bun scripts/check-zeta-sentinels.ts`（双守卫都要）+
   `bun scripts/check-package-json-merge.ts`（merge commit 是否吃掉或回退分支侧
   manifest leaf，见步骤 4/5）+ `bunx oxfmt --check <既有 glob>` +
   动过 crates/ 时 `cargo fmt --all --check`。
9. **本地全量测试（强制，不靠 CI 揭伤）**：workspace `bun test` 全量 +
   `bun run test:rs`；已知环境噪声按豁免清单排除（本地 .node 陈旧造成的
   natives 符号缺失属环境噪声，但必须先按 §natives 恢复再判定）。
10. **推送**：分段/staging 分支按「推送前核对」节；merge commit 含上游 tag
   对象，注意 pack 体积。

### squash sync【已废弃】

2026-09-17 授权的压缩式 squash sync（AGENTS.md 同名节）是为 v18.1.16..18.2.4
超大追赶窗口（>300 提交 / >50MB pack）做的**一次性抢救**。其代价——上游
谱系断裂、后续每次合并退化为全量冲突——已被 v18.2.5 起的真 merge 路线
取代。**禁止再次对 main 做上游 squash 重写**；本章仅作历史档案保留，
其"backup/omp/main 基座、main-old 保档、分段推送"等传输技巧仍可在
`git push` 网络受限时复用（见「分段快进推送的必然产物」节）。

## Historical merge rounds

Historical multi-tag merge measurements and incident post-mortems are archived in [`merge-playbook-archive.md`](./merge-playbook-archive.md). The current merge procedure above remains authoritative.
