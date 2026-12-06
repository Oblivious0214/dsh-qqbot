/** 用户点击“查看教程”后，作为新标准会话的普通用户消息发送；不注册为 QQbot 系统提示词。 */
export type ImageGuideRoute = 'hamubox' | 'novelai' | 'openai-images' | 'comfyui';
/** 只接受路由枚举，不接收密钥、角色名或私有地址，避免把私密信息拼进标准对话。 */
export declare function imageGuidePrompt(route?: ImageGuideRoute): string;
