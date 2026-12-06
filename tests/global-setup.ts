import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestProject } from 'vitest/node'

declare module 'vitest' {
  interface ProvidedContext {
    qqbotTestTemp: string
  }
}

export default function setup(project: TestProject) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-qqbot-test-'))
  project.provide('qqbotTestTemp', root)
  // 全部跳过的测试文件不会运行 afterAll，由本轮测试的主进程收尾。
  return () => rmSync(root, { recursive: true, force: true, maxRetries: 3 })
}
