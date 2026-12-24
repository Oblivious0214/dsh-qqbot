# QQ Bot for DeepSeek Harness

像 QQ 里一样和 AI 聊天：可配置人设、表情包、发语音、聊天画图。兼容 DSH 正常用途，不混淆工作区／界面。以前用 QQ 小号养鱼，动不动就被电鱼（封小号），搬到 DSH 上就不怕了。

DSH草鱼交流欢迎加群639395026  

<p align="center"><img src="docs/images/chat-preview-devices.png" alt="QQ Bot 电脑端与手机端聊天效果" width="900"></p>

## 有什么

**[候选版 0.62.0-rc.2](https://github.com/Oblivious0214/dsh-qqbot/blob/main/docs/release-0.62.0-rc.2.md) 新增对 DeepSeek Harness 0.3.0-rc.5 的支持。** 在 0.3.0-rc.1 和 0.3.0-rc.5 上，QQ 对话都按段更新系统提示词。旧对话切入至少 1,000 字的人设，或手动大幅修改当前生效的角色记忆时，会提示新建对话。可以直接继续聊，原对话保持不变。仍支持 0.2.2-rc.5 等原有版本。

本版保留 0.62.0-rc.1 新增的记忆迁移功能。到 QQ Bot 设置的数据页，先导出角色配置，再选择「导出记忆」，勾选范围并设置迁移密码。工具箱在「角色与记忆」中分别导入两份文件。角色配置仍可独立分享，请妥善保管记忆文件和密码。记忆只含已保存的跨会话笔记，不含聊天原文。

| 功能 | 说明 |
| --- | --- |
| QQ 界面 | 消息分段、一条条发来，头像、气泡、配色和背景都能调 |
| 跨对话角色记忆 | 每个角色有自己的记忆，新开对话也记得之前的事 |
| 省 token | 复用提示词缓存，配合 DSH 原生压缩，减少长聊开销 |
| 语音和表情包 | 能发语音和表情包，在设置里配置好就能用 |
| 可联动飞机杯 | 草鱼区，你赢了。飞机杯跟着对话动作，不用时可以关掉 |
| 聊天画图 | 聊天中让角色发场景画面或自拍，支持 HamuBox 等画图服务 |

自定义动作可在预设弹窗中导入或粘贴 funscript，按热力图截取，直接保存为循环或完整片段；保存成功后自动关闭导入弹窗。循环优先在两端前后各2秒内贴合原始节奏，找不到再补尾，折线图显示最终结果，长片段跨气泡续播。操作及单次播放说明见 [使用说明](docs/usage.md#自定义预设)。

从 [0.61.0-rc.3](docs/release-0.61.0-rc.3.md) 起，QQ Bot 会复用已结算且模型能看到的状态更新。

0.60.8 正式接入聊天画图（详见 [聊天画图说明](docs/image-generation.md)）、角色与配置包导入导出、动作重放与分段节奏设置，并优化设备状态长轮询单次超时静默重连。

角色页底部直接显示“删除角色”按钮，点击后确认删除。

0.41.0 修复角色表情串图：角色只使用自己勾选且全局启用的图库，选图和显示都限定范围。多个角色的图库可同时启用；未选图库的角色使用文字。旧“优先图库”的选择直接沿用，未选图库的旧角色需先选择图库。

角色支持按数值或条件切换动态设定，每个会话分别保存进度。角色页直接显示当前状态，新建自带简单模板，修改设定后随角色保存即可启用。编辑、状态修改和分享方式见 [动态设定说明](docs/role-dynamics.md)。

## 推荐：抚物联动杯

<table>
<tr>
<td>
<p>QQ Bot 由<strong>抚物工作室</strong>开发，推荐搭配我们自己的<strong>抚物联动杯</strong>。</p>
<p>支持 AI 对话、视频和游戏联动，电脑和手机都能用。</p>
<p><strong><a href="https://c.tb.cn/h.jU11PcxxOvQ1F3G?tk=IoorTANS3Nc">前往淘宝购买</a></strong>，或在淘宝搜索 <strong>「抚物工作室」</strong>。</p>
<p><a href="https://pages.tmall.com/wow/a/act/tmall/dailygroup/16355/16802/wupr?wh_pid=daily-465056&disableNav=YES&status_bar_transparent=true&sellerId=2453368311&activityId=31499f351df54820a938e4985c55f153&toolName=shopCoupon"><img src="docs/images/coupon-button.svg" alt="领取优惠券" width="152" height="38"></a></p>
<p>🍚 <strong>大肥鱼的白饭补给</strong>：下单前找客服报口令 <strong>「大肥鱼」</strong>，享购买优惠。</p>
</td>
<td width="160"><img src="docs/images/device-cutout.jpg" alt="抚物联动杯" width="150"></td>
</tr>
</table>

## 快速开始

**1. 安装 DSH 并配置 API key**

下载并安装 [DeepSeek Harness](https://www.deepseek.com/harness/)。

API key 在 DeepSeek 开放平台获取：登录 [platform.deepseek.com](https://platform.deepseek.com/)，在 [API keys](https://platform.deepseek.com/api_keys) 页面创建一个 key，复制后填进 DSH 的设置。

> 💰 新账号要先到 [充值页面](https://platform.deepseek.com/top_up) 充值才能用，**建议先小额充值体验**。

**2. 安装 QQ Bot**

打开 DSH 左侧的 **插件**，点右上角 **添加插件**，粘贴下面的仓库链接，点 **安装**：

```
https://github.com/Oblivious0214/dsh-qqbot
```

安装完成后，按 DSH 提示完整退出并重新打开。

已经装过旧版的用户，请先看下方的旧版升级说明。

**3. 新建对话，选择 QQ Bot 预设，开始聊天**

点击左侧 **新QQ会话**，直接以 **QQ Bot** 模式打开对话。也可以点 DSH 的 **新会话**，在模式下拉里选择 **QQ Bot**。默认角色就是内置的“大肥鱼”，发出第一条消息就可以开始了。

<p align="center"><img src="docs/images/select-preset.png" alt="选择 QQ Bot 预设" width="520"></p>

**4. 想联动飞机杯？**

购买抚物设备后，按随附教程连接。之后在 QQ Bot 设置的 **联动设备** 里完成首次联动授权，从输入栏打开右侧 **设备联动** 面板，连接设备并接入当前对话即可。输入栏有暂停按钮，随时可以停。

### 更多玩法

- **表情包**：另装 [dsh-meme](https://github.com/yyh-001/dsh-meme)，角色就会发表情包，频率和偏好可在设置里调。
- **语音**：插件内置语音功能，接上语音 API 即可使用，用法见 **QQ Bot 设置 → 语音**。
- **画图**：在 **QQ Bot 设置 → 画图** 开启并填入画图 API 密钥，聊天中让角色发照片或自拍即可出图，详见 [聊天画图说明](docs/image-generation.md)。
- **手机**：在 **QQ Bot 设置 → 手机** 选择局域网或远程，点击“查看教程”跟着配置。远程入口使用 Tailscale；电脑和 DSH 需要保持运行。安卓 Chrome／iOS Bluetooth Browser 的实体设备链路仍待真机验收。

其他功能欢迎二次开发，提交 PR。详细说明见 [使用说明](docs/usage.md)。

使用 DSH 或其他 AI 修改插件前，请先让它阅读 [AGENTS.md](AGENTS.md)，开发与安装步骤见 [开发说明](docs/development.md)。

## 更新插件

打开 **QQ Bot 设置 → 版本号 → 检查更新**，有新版时点 **一键升级**，完成后按提示重启 DSH。

如果旧版的一键升级失败，在 DSH 的 **插件** 页卸载 QQ Bot，再用上面的仓库链接重新添加。升级无需点“清理全部数据”。

## 旧版用户升级

新版已经把 QQ 聊天和设备联动合成一个插件。

1. 打开 DSH 的 **插件** 页，卸载旧的 **QQ Bot（dsh-qqbot）**。
2. 如果装过双插件版本，再卸载独立的 **设备联动（dsh-toy-buttplug）**。
3. 点击 **添加插件**，粘贴上面的仓库链接，安装新版。
4. 完整退出并重新打开 DSH，新建对话选择 **QQ Bot**。设备联动已在新版中，无需再装独立插件。

卸载插件不等于“清理全部数据”；升级不需要清理数据。旧独立皮肤／人格插件的私有数据不自动导入。

### 全局预设（0.42.0）

QQ Bot 设置新增独立“预设”页，排在“角色”之后。全部 QQ 会话共用一份使用中预设，角色操作不改变它。列表点击只编辑，明确设为使用中才切换，新建和复制先保存。v1 升级前备份原文件，以原全局默认作为使用中预设；原角色单独绑定不再生效。旧配置包仍可导入，预设只追加、不切换。详见 [使用说明](docs/usage.md#角色与预设编辑器)。标准会话保持原样。

## 安装图

[新用户安装图](docs/images/install-guide.png)

<p align="center"><img src="docs/images/install-guide.png" alt="QQ Bot 新用户安装教程" width="540"></p>

## 致谢与参考项目

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)：宿主，以及预设、提示词和压缩的原生机制
- [lispking/dsh-qq-skin](https://github.com/lispking/dsh-qq-skin)：QQ 聊天界面、分段显示和语音条
- [yupaoa/dsh-persona-switcher](https://github.com/yupaoa/dsh-persona-switcher)：角色库与人设切换
- [flizzywine/dsh-tavern](https://github.com/flizzywine/dsh-tavern)：独立预设与隔离压缩的写法参考
- [MaRi23333/dsh-fish-tts](https://github.com/MaRi23333/dsh-fish-tts)：Fish Audio 请求格式参考
- [yyh-001/dsh-meme](https://github.com/yyh-001/dsh-meme)：表情包
- [AstrBot](https://github.com/AstrBotDevs/AstrBot)：对话分段规则参考，也是早期 QQ 方案的基础
- [Buttplug](https://buttplug.io/)：设备连接协议

## 许可证

[MIT](LICENSE)。迁移代码、内置资源和第三方组件的来源与版权声明见 [NOTICE](NOTICE)。
