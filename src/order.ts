/**
 * qqbot 预设内全部提示词段落和 context 的 order，只在这里定义。
 * 其他文件和插件不写数字；外部插件统一落在 EXT 位置，同位置按名称排序。
 * 布局和缓存影响见 docs/architecture.md 第 3 节。
 */

/**
 * RC1 按此顺序分别准入。旧宿主按同一顺序拼成 qqbot:prompt。
 */
export const SECTION_ORDER = {
  JB_HEAD: 100,
  PERSONA: 200,
  JB_MID: 300,
  FORMAT_SEGMENT: 400,
  FORMAT_MEME: 410,
  FORMAT_VOICE: 420,
  DYNAMICS_TOOL: 430,
  IMAGE_TOOL: 440,
  EXT: 500,
  ROLE_MEMORY: 800,
  JB_TAIL: 900,
} as const

/** 旧宿主 complete section 的诊断位置。 */
export const PROMPT_ORDER = 0

/** DSH 自带 context 在 100–210，qqbot:runtime 排在它们之后。 */
export const CONTEXT_ORDER = {
  RUNTIME: 1000,
  ROLE_DYNAMICS: 1010,
} as const

export const SECTION_NAME = {
  PROMPT: 'qqbot:prompt',
  JB_HEAD: 'qqbot:jb-head',
  PERSONA: 'qqbot:persona',
  JB_MID: 'qqbot:jb-mid',
  FORMAT_SEGMENT: 'qqbot:format-segment',
  FORMAT_MEME: 'qqbot:format-meme',
  FORMAT_VOICE: 'qqbot:format-voice',
  DYNAMICS_TOOL: 'qqbot:dynamics-tool',
  IMAGE_TOOL: 'qqbot:image-tool',
  JB_TAIL: 'qqbot:jb-tail',
  EXT_PREFIX: 'qqbot:ext:',
  ROLE_MEMORY: 'qqbot:role-memory',
} as const

export const CONTEXT_NAME = {
  RUNTIME: 'qqbot:runtime',
  ROLE_DYNAMICS: 'qqbot:role-dynamics',
} as const
