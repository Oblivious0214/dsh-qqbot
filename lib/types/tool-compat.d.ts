import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { AssembleContext } from '@deepseek-ai/dsh-system-prompt';
import type { ToolDefinition } from '@deepseek-ai/dsh-tools';
/** 仅由 rc.5 的 QQ 预设调用。自动电脑操作注册在 Agent 自身，restrict 只能挡住继承项。 */
export declare function isolateComputerUse(ctx: Context): void;
export declare function registerScoped(agent: Agent, tool: ToolDefinition): () => void;
export declare function stepTool(input: AssembleContext, name: string): ToolDefinition | undefined;
export declare function hasTool(ctx: Context, input: AssembleContext, name: string): boolean;
export declare function memeProvider(ctx: Context): boolean;
/** 模式判断也用于下一轮预览，不代替实际请求中的工具准入检查。 */
export declare function ptcMode(ctx: Context, input: AssembleContext): boolean;
export declare function ptcTool(ctx: Context, input: AssembleContext, name: string): boolean;
