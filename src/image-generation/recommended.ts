import type { FlexModel, HamuBaseModel } from './types.ts'

export const whaleAppearance = `比例与体型：正常二次元头身比，成年女性，身材娇小，体态柔软圆润，略带肉感
头部与五官：深蓝色渐变波浪长发，有刘海，头顶一根弯翘呆毛；头侧一对鲸鱼鳍状耳朵，戴蓝色发蝴蝶结和白色荷叶边女仆发箍；蓝色眼睛，神情柔和
常驻穿搭：深蓝配奶白女仆长裙，白色荷叶边围裙正中绣一只蓝色小鲸鱼，白色长筒袜，圆头女仆鞋
特殊特征：身后一条粗大柔软的蓝白鲸鱼尾巴，从腰后长出，是身体的一部分
配色：深蓝、奶白，点缀金色`

const animaBase = {
  "baseModel": "anima_base",
  "modelFile": {
    "id": "mf_Gnn6BvgT4UGVNa3O",
    "name": "anima_base",
    "version": "V1.0",
    "base": "Other",
    "selectable": true,
    "compatible": false
  }
}

export const recommendedBases: Record<FlexModel, HamuBaseModel> = {
  'anima-flex-v1': animaBase,
  'illustrious-flex-v1': { baseModel: 'illustrious_xl_v1_0' },
  'noobai-flex-v1': { baseModel: 'noobai_xl_v1_0' },
}

export const recommendedBaseNames: Record<FlexModel, string> = {
  'anima-flex-v1': 'anima-base-v1.0',
  'illustrious-flex-v1': 'illustrious_xl_v1_0',
  'noobai-flex-v1': 'noobai_xl_v1_0',
}

export const whaleLora = {
  "id": "mf_xZzRKnPOle1tbgUL",
  "name": "DeepSeek 小鲸鱼 （大肥鱼） | DeepSeek Whale Girl",
  "version": "V1.0",
  "base": "anima",
  "selectable": true,
  "compatible": true,
  "enabled": true,
  "strength": 0.8,
  "triggers": "deepseek_whale_girl, blue hair, very long hair, wavy hair, gradient blue hair, bangs, ahoge, blue eyes, whale fin ears, blue hair bows, white frilled maid headdress, deepseek_maid_outfit"
}
