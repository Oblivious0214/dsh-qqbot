# 给协助修改 QQ Bot 的 AI

修改前先读本文件、`README.md` 和 `docs/development.md`，按用户当前需求确定修改范围。用中文向用户说明结果。

## 本机项目入口

- 当前目录 `E:/ServeU/AIChat/qqbot/` 是唯一 QQ Bot 源码仓库，源码在 `src/`，设备代码在 `src/toy/`，构建命令在本目录执行。
- `adapters/` 保留共享本插件设备协议的适配实现；其他旧项目已清理。AstrBot／NapCat 独立实例保留在上级 `../astrbot-napcat/`，不自动启动或修改账号资料。
- 宿主开发依赖保存在 `.dev/dsh/`，默认只读；测试需要的 rc.5 快照在 `tests/fixtures/host-rc5/`。不再建立指向旧工作区的兼容联接。
- 交付包放 `output/`；临时材料和验证备份放 `codex-temp/`。工作结论放 `docs/<主题-日期>.md`，不要重建根目录 projects、work、reference 等多项目分类。

## 分清源码与运行资料

- 功能开发在插件源码副本中完成，设备代码在 `src/toy/`；先检查已有改动并保留他人成果。保留 LICENSE、NOTICE 和原作者版权声明。
- DSH profile（通常为 `~/.dsh/profiles/desktop/`）中的 `package.json` 是宿主启动清单，与本插件源码的 `package.json` 分开处理。先确认实际 profile 和插件位置。
- 阅读相关版本的宿主接口文档与源码后再使用接口；宿主源码和其他插件作为只读参考。
- 只新增和维护 `qqbot` 预设；提示词、工具、压缩、界面和 CSS 保持在 QQ Bot 范围内，保持标准预设、全局默认、权限与沙箱配置原样。停用插件后恢复标准 DSH 行为。
- 内置系统提示词、默认角色与模板、设备规则、记忆与压缩模板等，按用户明确要求修改；需要额外调整时，先说明具体段落、原因和前缀缓存影响并取得同意。提示词顺序统一在 `src/order.ts` 定义，动态状态放 runtime/context。

## 构建与验证

- 使用 Node.js 24 和项目匹配的 pnpm；源码开发依赖准备见 `docs/development.md`，安装到现有 profile 时使用该 profile 匹配的 pnpm（优先宿主自带版本）。
- 先备份并核对本插件 `lib/` 的实际绝对路径，再清理旧构建产物；执行类型检查、与改动相关的测试和构建，检查包内文件。
- 使用模拟会话和模拟设备验证。真实平台消息发送、实体设备连接及运行须有用户明确授权；保留程序暂停按钮及限速、限程、超时停止机制。
- 功能版本按 SemVer 递增；同版本 TGZ 保留原件，修订后使用新版本。GitHub 发布前取得用户同意，不发布 npm。
- 测试只保留必要的：每个功能保留一条正常路径和一到两条最关键的失败或安全边界。同一规则的多组非法输入合并为一个用例，不用 `it.each` 罗列大量变体。修改时只补与改动直接相关的测试，不为每个回归场景新增文件。

## 安装与 JSON 编码

- 向运行中的桌面端安装或升级插件时，只做到开发、隔离测试与打包，不直接改动 `~/.dsh/profiles/desktop` 或重启宿主；交付时提供一份可直接复制到外部 PowerShell 执行的完整脚本（在托盘彻底退出 DSH 后运行），脚本须依次完成：检查宿主进程已退出与 TGZ SHA-256 校验 → 备份 profile 的 `package.json`、`pnpm-lock.yaml`、`cordis.patch.yml`、`pnpm-workspace.yaml`、受影响插件目录及必要的数据配置 → 用宿主自带 CLI `plugin --profile desktop add "file:<tgz>" --offline --ignore-scripts` 离线覆盖安装 → 输出版本、来源、启用状态与备份路径供用户核对后自行重启。
- 离线安装不重建整套依赖，其他插件和用户资料保持原样。
- 直接改 JSON 时按根目录规则写 UTF-8 无 BOM，写后确认文件头没有 `EF BB BF` 且能 `JSON.parse`。启动弹窗报 `Unexpected token ... is not valid JSON` 时，多半是 BOM，按日志定位文件后去掉 BOM。
- 失败时恢复本轮备份并报告。需要重启时告诉用户，由用户重启。

## 交付记录

在本仓库 `docs/<主题-日期>.md` 记录结论、验证范围、备份位置和用户仍需操作的步骤。区分源码已修改、已打包、已安装、已加载和已发布的状态。
