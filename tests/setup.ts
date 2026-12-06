import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, inject, vi } from 'vitest'

// 每个测试文件独享一个根目录，直接调用 tmpdir() 的用例也随它一起清理。
const root = mkdtempSync(join(inject('qqbotTestTemp'), 'suite-'))
const home = join(root, 'home')
vi.stubEnv('DSH_HOME', home)
for (const name of ['TEMP', 'TMP', 'TMPDIR']) vi.stubEnv(name, root)
// 回归用例沿用已有空角色库；首次使用的内置配置由 defaults.spec.ts 单独覆盖。
mkdirSync(join(home, 'qqbot', 'roles'), { recursive: true })

afterAll(() => {
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true, maxRetries: 3 })
})
