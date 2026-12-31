# VENDOR — TermIDE 工作台快照账目(npm 分发副本)

本包是 **Zeta 仓库 vendored TermIDE 快照** 的 npm 分发入口。权威账目在仓库根
`termide/VENDOR.md`(本文件随 `@linxiraos/ide` 发布,故只保留出处与版本口径)。

| 项         | 值                                                                 |
| ---------- | ------------------------------------------------------------------ |
| 上游仓库   | https://github.com/termide/termide                                   |
| 来源 commit | tag `0.52.2` = `d5f95e163e4766ac9d57f6e72d40ebd51b012b8c`(2026-12-17) |
| 前一快照   | tag `0.51.0` = `3a176eadf408b7fbfd71fe61fc42918cb2cc1b0b`(2026-11-30) |
| 更早快照   | tag `0.49.0`(2026-11-12；SHA 见仓库根 `termide/VENDOR.md` 历史账目) |
| 引入方式   | `git archive <tag>`(无上游 git 历史;上游 `.github/` 不随树)      |
| 协议       | MIT(`LICENSE` 追加 Linxira-OS/Zeta 版权行)                       |
| 修改层     | 见仓库根 `termide/VENDOR.md` 的「修改层清单」;本包 `bin/` 下的二进制由该快照本地重编(`--version` 必须等于上表来源 tag) |

## bump 流程

1. `git -C temp/termide fetch origin --tags`,确认窗口;
2. `git archive <tag> | tar -x -C termide`(上游 `.github/` 需显式删除);
3. 逐行重放 `termide/VENDOR.md` 的修改层清单,重编 `bin/` 下两个平台二进制;
4. 更新本文件与根账目的来源 commit/版本;
5. 单 commit 提交(`vendor: bump termide to <sha>`)。
