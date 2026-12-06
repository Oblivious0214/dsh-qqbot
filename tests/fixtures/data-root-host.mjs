import { Context } from '@deepseek-ai/cordis'
import { readFileSync, writeFileSync } from 'node:fs'
import * as plugin from '../../src/index.ts'
import { UPDATE_PATH } from '../../src/update-types.ts'
import { MAINTENANCE_PATH } from '../../src/maintenance-types.ts'

globalThis.fetch = async () => new Response(null, { status: 404 })
const ctx = new Context()
const routes = new Map()
ctx.provide('connection', { fetch: { register(route) {
  routes.set(route.path, route)
  return () => routes.delete(route.path)
} } })
const fiber = await ctx.plugin(plugin)
const service = ctx.get('qqbot')
if (!service) {
  const response = await routes.get(MAINTENANCE_PATH).fetch()
  process.send({ ...(await response.json()), routes: [...routes.keys()] })
  await fiber.dispose()
  process.disconnect()
} else {
  const roles = service.content.roles
  const file = roles.fileFor(roles.list()[0].id)
  if (process.argv[2] === 'hold') {
    // Quiesce the owning host's own startup write before taking the comparison snapshot.
    const check = await routes.get(UPDATE_PATH).fetch(new Request('http://localhost' + UPDATE_PATH))
    if (!check.ok) throw Error(await check.text())
    const before = readFileSync(file, 'utf8')
    const tx = service.content.roles.fileTransactions.prepare([file], {})
    writeFileSync(file, before + '\nafter')
    process.send({ state: 'prepared', before })
    process.on('message', async command => {
      if (command === 'commit') tx.commit()
      await fiber.dispose()
      process.send(readFileSync(file, 'utf8'))
      process.disconnect()
    })
  } else if (process.argv[2] === 'clear') {
    await service.maintenance.clear('all')
    process.send('cleared')
    process.once('message', async () => { await fiber.dispose(); process.disconnect() })
  } else {
    await fiber.dispose()
    process.send(readFileSync(file, 'utf8'))
    process.disconnect()
  }
}
