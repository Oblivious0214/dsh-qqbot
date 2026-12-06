import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import { imageGuidePrompt, type ImageGuideRoute } from '../image-guide.ts'
import { StandardGuide, type StandardGuideHost } from './standard-guide.ts'

export class ImageGuide extends StandardGuide<ImageGuideRoute> {
  constructor(host: StandardGuideHost) { super(host, 'qqbotImageGuide', imageGuidePrompt) }
}

export function createImageGuide(ctx: Context, closeEditor: () => void): ImageGuide | undefined {
  const navigation = ctx.get('uiWorkspace')
  if (navigation === undefined) return undefined
  return new ImageGuide({ sessions: ctx.sessions, open: id => navigation.openSession(id), closeEditor })
}
