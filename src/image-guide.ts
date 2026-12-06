/** 用户点击“查看教程”后，作为新标准会话的普通用户消息发送；不注册为 QQbot 系统提示词。 */
export type ImageGuideRoute = 'hamubox' | 'novelai' | 'openai-images' | 'comfyui'

const ROUTES: Record<ImageGuideRoute, string> = {
  hamubox: `【首选路线：HamuBox】
先问我第一个问题：之前有 HamuBox 账号和 API Key 吗？
1. 没有账号：打开 https://api.hamubox.com/sign-up?aff=x7Tc 注册并登录。
2. 获取密钥：打开 https://api.hamubox.com/keys ，或在控制台左侧点“API 密钥” → 右上角“创建 API 密钥”。名称随便填（例如填 dsh），分组选择 default（1x 倍率），保存更改后复制类似 sk-... 的密钥。
3. 填入设置：DSH 设置 → QQ Bot → 画图 → 打开“启用画图” → “服务与参数” → 把密钥粘到“HamuBox API Key”并失焦保存。
4. 模型、比例与底模：在“服务与参数”里默认用 Anima（也可按喜好切到光辉 Illustrious、NoobAI 或 NAI5）和 2:3 图片比例；在“角色与 LoRA”右侧“底模与画风”里可选择内置推荐底模，或点“搜站内底模”浏览、搜索 HamuBox 收录的底模。
5. 角色外观与角色 LoRA：在“角色与 LoRA”页签选中角色，在左侧“外观描述”点“从角色设定提取”或手动写清发色、发型、瞳色、服饰和显著特征（没填外观不会出图）。Anima / 光辉 / NoobAI 下可在左侧“角色 LoRA”点“搜索并绑定 LoRA”，打开后会先列出站内可用 LoRA，也可输入英文关键词，或在 Civitai 找到后把模型名或链接直接粘进搜索框搜索；绑好后用强度滑块微调（常见 0.6～1.0）。
6. 画风、进阶与排错：在右侧“底模与画风”可按需点“搜站内画风 LoRA”绑定画风 LoRA、填写画风标签（Anima 的画师名前要加 @），并点“套用到全部角色”一键同步底模与画风；也可在各 LoRA 卡片里调整触发词和 CLIP 强度，或在“服务与参数”调整分辨率、采样参数与切换服务。回到 QQ Bot 会话让角色画一张图测试；若提示优先档无权限，在“服务与参数”把执行档位改为普通档；若提示底模或 LoRA 不可用就更换或停用；连不上时在“服务与参数”展开“高级：采样覆盖与网络”检查网络代理。`,
  novelai: `【当前选择：NovelAI 官网】
先问我第一个问题：已经拿到 NovelAI 的 Persistent API Token 了吗？
1. 获取令牌：在 NovelAI 账户设置生成 Persistent API Token。
2. 填入设置：DSH 设置 → QQ Bot → 画图 → 打开“启用画图” → “服务与参数” → 画图服务选“NovelAI 官网”，填入 Persistent API Token，选择 NovelAI 模型和图片比例（尺寸按比例换算，单张不超过 1024×1024 像素，采样 28 步）。
3. 补齐外观：切到“角色与 LoRA”页签，选中角色并填写或提取外观描述（NovelAI 不支持 HamuBox 站内 LoRA）。
4. 使用方式与排错：NovelAI 规定每张图都要由真人手动确认，发送画图请求后需要在对话气泡里点“提交到 NovelAI”才会开始生成；连不上时在“服务与参数”调整“网络”代理。`,
  'openai-images': `【当前选择：中转站（OpenAI 图片接口）】
先问我第一个问题：已经有中转站的接口地址、API Key 和要用的图片模型名称了吗？
1. 填入连接：DSH 设置 → QQ Bot → 画图 → 打开“启用画图” → “服务与参数” → 画图服务选“中转站（OpenAI 图片接口）”。
2. 依次填写接口地址（通常到 /v1）、中转站 API Key、模型名称，按需要选“服务默认”或自定义图片宽高（256～4096 像素整数）。
3. 外链域名与代理：如果中转站返回的图片链接落在其他 CDN 域名上，展开“网络与图片下载域名”填好下载域名，需要代理也在这里配置。
4. 补齐外观：切到“角色与 LoRA”页签，为当前角色填写或提取外观描述，然后回到 QQ Bot 会话测试画图。`,
  comfyui: `【当前选择：ComfyUI】
先用工具帮我查一下本机有没有正在运行的 ComfyUI 服务（常见 http://127.0.0.1:8188 ），再问我第一个问题：ComfyUI 跑在本机还是局域网／远程电脑上？
1. 导出工作流：在 ComfyUI 网页里用“Export (API)”导出 API 格式的 JSON（不要用普通的“Export”界面格式）。
2. 导入并绑定节点：DSH 设置 → QQ Bot → 画图 → 打开“启用画图” → “服务与参数” → 画图服务选“ComfyUI”，填好服务地址并导入刚导出的 JSON，再选出“正面提示词节点”（可选填“负面提示词节点”）。如果工作流里自带 LoRA 节点，可按需调模型/CLIP 强度和开关，以及“每次随机种子”。
3. 补齐外观：切到“角色与 LoRA”页签，为当前角色填写或提取外观描述，然后回到 QQ Bot 会话测试画图（模型、尺寸与采样参数均由工作流决定）。`,
}

const ROUTE_TITLES: Record<ImageGuideRoute, string> = {
  hamubox: 'HamuBox',
  novelai: 'NovelAI 官网',
  'openai-images': '中转站（OpenAI 图片接口）',
  comfyui: 'ComfyUI',
}

/** 只接受路由枚举，不接收密钥、角色名或私有地址，避免把私密信息拼进标准对话。 */
export function imageGuidePrompt(route: ImageGuideRoute = 'hamubox'): string {
  const fallback = route === 'hamubox'
    ? ''
    : `\n如果用户还没搭好当前服务、想先用最省事的方式出图，再引导切回默认推荐：\n${ROUTES.hamubox}`
  return `帮我在 DSH 的 dsh-qqbot 插件里配置“${ROUTE_TITLES[route]}”画图，让我的角色能在 QQ 会话里画图。用中文，一步一步带我做，每次只问一个问题，能用工具查的直接查。
${ROUTES[route]}${fallback}`
}
