import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

export async function verifyImageConfigurationPackage({ page, api, screenshot, until }) {
  const settingsPath = '/api/qqbot/image-settings'
  const image = { prompts: { optimizer: 'Describe the cat and the window light.' }, settings: { ratio: '16:9' } }
  const pure = { format: 'dsh-qqbot-config', version: 1, image }
  const upload = async config => {
    await page.getByRole('button', { name: '导入配置', exact: true }).click()
    const dialog = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: '选择配置文件' }) })
    const chooser = page.waitForEvent('filechooser')
    await dialog.getByRole('button', { name: '选择配置文件' }).click()
    await (await chooser).setFiles({ name: 'image-config.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(config)) })
    await dialog.getByText('将应用全局画图配置', { exact: true }).waitFor()
    return dialog
  }
  const confirm = dialog => dialog.getByRole('button', { name: '确认导入' })
  let dialog = await upload(pure)
  const checkbox = dialog.getByRole('checkbox', { name: '覆盖全局画图提示词与设置' })
  assert.equal(await checkbox.isChecked(), true)
  await checkbox.focus()
  await page.keyboard.press('Space')
  await dialog.getByText('跳过全局画图配置', { exact: true }).waitFor()
  assert.equal(await confirm(dialog).isDisabled(), true)
  await checkbox.click()
  await dialog.getByText('将应用全局画图配置', { exact: true }).waitFor()
  await screenshot('01-image-import.png')
  await confirm(dialog).click()
  await dialog.waitFor({ state: 'hidden' })
  const saved = (await api(settingsPath)).data
  assert.equal(Object.hasOwn(saved, 'mode'), false)
  assert.equal(saved.enabled, false)
  assert.equal(saved.ratio, '16:9')
  assert.equal(saved.prompts.optimizer, image.prompts.optimizer)

  const list = async () => (await api('/api/qqbot/library')).data.roles
  const chosen = (await list()).find(role => role.name === '小Gem')
  assert.ok(chosen)
  const model = 'anima-flex-v1'
  const override = 'miaomiao_3d_harem'
  const role = { name: chosen.name, persona: '安静的插画师',
    image: { appearance: '紫色头发，蓝眼睛', hamubox: { recipes: { [model]: { baseModel: override, styleTags: 'soft window light' } } } } }
  dialog = await upload({ ...pure, roles: [role] })
  await dialog.getByRole('combobox').first().focus()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await dialog.getByText('覆盖更新', { exact: true }).waitFor()
  await page.setViewportSize({ width: 580, height: 850 })
  await screenshot('02-role-overwrite-narrow.png')
  await confirm(dialog).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal((await list()).find(item => item.id === chosen.id).persona, role.persona)
  const downloadEvent = page.waitForEvent('download')
  await page.getByRole('button', { name: '合并导出配置' }).click()
  const exported = JSON.parse(await readFile(await (await downloadEvent).path(), 'utf8'))
  assert.deepEqual(exported.roles.find(item => item.name === chosen.name).image, role.image)
  assert.equal(exported.image.prompts.optimizer, image.prompts.optimizer)
  for (const key of ['enabled', 'proxy', 'key', 'token']) assert.equal(key in exported.image.settings, false)

  await page.setViewportSize({ width: 1280, height: 850 })
  await page.getByRole('button', { name: '画图', exact: true }).click()
  const root = page.locator('[data-qqbot-image-settings]')
  await root.getByRole('switch', { name: '启用画图' }).click()
  await until(async () => (await api(settingsPath)).data.enabled, 'image enabled in isolated profile')
  await root.getByRole('tab', { name: '角色与 LoRA', exact: true }).click()
  await root.getByRole('group', { name: '选择角色' }).getByText(chosen.name, { exact: true }).click()
  const base = root.getByRole('combobox', { name: '角色底模' })
  assert.equal(await base.inputValue(), override)
  await base.scrollIntoViewIfNeeded()
  await screenshot('03-role-base-model.png')
  await base.focus()
  await page.keyboard.press('Home')
  await page.keyboard.press('Enter')
  await until(async () => !(await api(settingsPath)).data.hamubox.roleRecipes?.[chosen.id]?.[model]?.baseModel, 'role base fallback')
  assert.equal(await base.inputValue(), '')
}

export async function measureSettingsHead(page, tab, { screenshot, verifyTutorial } = {}) {
  const panel = page.locator('.dsh-qqbot-library')
  await panel.getByRole('button', { name: tab, exact: true }).click()
  const scroll = panel.locator('.ql-settings-scroll')
  const toggle = scroll.getByRole('switch', { name: '启用' + tab, exact: true })
  const tutorial = scroll.getByRole('button', { name: '查看教程', exact: true })
  await tutorial.waitFor()
  assert.equal(await scroll.getByRole('heading', { name: tab, exact: true }).count(), 0)
  assert.equal(await tutorial.isEnabled(), true)
  const row = tutorial.locator('..')
  assert.equal(await row.getByRole('switch', { name: '启用' + tab, exact: true }).count(), 1)
  const layout = await scroll.evaluate(node => {
    const box = element => {
      const { x, y, width, height } = element.getBoundingClientRect()
      return { x, y, width, height }
    }
    const row = node.querySelector('.qq-settings-row')
    return {
      main: box(node), row: box(row), toggle: box(row.querySelector('[role="switch"]')),
      tutorial: box(row.querySelector('button:not([role])')),
      overflow: node.scrollWidth - node.clientWidth,
      flexWrap: getComputedStyle(row).flexWrap,
    }
  })
  assert.ok(Math.abs(layout.row.y - layout.main.y) <= 4, 'settings row starts at the top')
  assert.ok(layout.overflow <= 1, 'settings layout has no horizontal overflow')
  assert.equal(layout.flexWrap, 'wrap')
  const { row: bounds, toggle: control, tutorial: help } = layout
  assert.ok(help.x >= bounds.x && help.x + help.width <= bounds.x + bounds.width + 1)
  if (help.y < control.y + control.height) {
    assert.ok(help.x >= control.x + control.width)
    assert.ok(Math.abs(help.y + help.height / 2 - control.y - control.height / 2) <= 1)
  } else {
    assert.ok(page.viewportSize().width <= 580, 'only narrow layouts may wrap')
  }
  await screenshot?.()
  if (verifyTutorial) {
    assert.equal(await toggle.getAttribute('aria-checked'), 'false')
    await verifyTutorial(() => tutorial.click())
  }
  return layout
}

async function assertCatalogHasNoScope(dialog) {
  for (const name of ['仅画风', '全部 LoRA', '切到全部 LoRA']) {
    assert.equal(await dialog.getByRole('button', { name, exact: true }).count(), 0)
  }
}

export async function verifyRoleRecipeSync({ page, root, api, until, sourceId, targetId, screenshot }) {
  const model = 'anima-flex-v1'
  const recipes = async () => (await api('/api/qqbot/image-settings')).data.hamubox.roleRecipes
  const roles = root.getByRole('group', { name: '选择角色' })
  const appearance = root.getByLabel('外观描述')
  await roles.getByText('大肥鱼', { exact: true }).click()
  const sourceAppearance = await appearance.inputValue()
  const before = await recipes()
  const area = root.locator('.qq-role-image')
  const base = area.getByRole('combobox', { name: '角色底模' })
  assert.match(await base.locator('option').first().textContent(), /anima-base-v1\.0/)
  await base.focus()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  const baseModel = 'miaomiao_3d_harem'
  await until(async () => (await recipes())[sourceId][model].baseModel === baseModel, 'role base save')
  const style = area.getByRole('group', { name: '画风 LoRA' })
  await style.getByRole('button', { name: '添加画风 LoRA' }).click()
  const dialog = page.getByRole('dialog', { name: '搜索画风 LoRA · Anima' })
  await dialog.getByText('水彩猫耳', { exact: true }).waitFor()
  await assertCatalogHasNoScope(dialog)
  const choose = dialog.locator('.qq-lora-candidate-row').filter({ hasText: '水彩猫耳' })
  await choose.getByRole('button', { name: '添加', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  const tags = area.getByLabel('画风标签', { exact: true })
  const tagValue = '@watercolor, soft light'
  await tags.fill(tagValue)
  await tags.press('Enter')
  await until(async () => (await recipes())[sourceId][model].styleTags === tagValue, 'role style tag save')
  const applyAll = area.getByRole('button', { name: '套用到全部角色', exact: true })
  await applyAll.click()
  await area.getByRole('status').filter({ hasText: '已套用到全部角色' }).waitFor()
  assert.equal(await appearance.inputValue(), sourceAppearance)
  const after = await recipes()
  const { roleLora, ...shared } = after[sourceId][model]
  assert.equal(shared.styleLoras[0].name, '水彩猫耳')
  assert.deepEqual(roleLora, before[sourceId][model].roleLora)
  assert.deepEqual(after[targetId][model], { ...shared, roleLora: before[targetId][model].roleLora })
  assert.deepEqual(after[targetId]['illustrious-flex-v1'], before[targetId]['illustrious-flex-v1'])
  await screenshot(area)
  await roles.getByText('小Gem', { exact: true }).click()
  assert.equal(await appearance.inputValue(), '紫色头发，蓝眼睛')
  assert.equal(await base.inputValue(), baseModel)
  assert.equal(await tags.inputValue(), tagValue)
  assert.equal(await style.getByText('水彩猫耳', { exact: true }).count(), 1)
  return { ...shared, roleLora }
}

// The isolated catalog fixture supplies a working, broken, and absent thumbnail.
export async function verifyStyleLora({ page, root, api, screenshot }) {
  const model = 'anima-flex-v1'
  const fileId = 'mf_a000000000000001'
  const settingsPath = '/api/qqbot/image-settings'
  const post = (action, check) => page.waitForResponse(response => {
    const request = response.request()
    if (!response.url().endsWith(settingsPath) || request.method() !== 'POST') return false
    const body = request.postDataJSON()
    return body.action === action && check(body)
  })
  const saveRecipe = check => post('save-role-image', body => body.recipe?.model === model && check(body.recipe))
  const labels = root.getByLabel('画风标签', { exact: true })
  const roleCard = root.getByRole('group', { name: '角色 LoRA' }).locator('.qq-lora-bound-card')
  const styleCard = root.locator('.qq-lora-bound-card').filter({ hasText: '精准水彩' })
  async function outlined(card) {
    for (const text of ['更换', '解绑']) {
      const button = card.getByRole('button', { name: text, exact: true })
      const shadow = await button.evaluate(node => getComputedStyle(node).boxShadow)
      assert.match(shadow, /inset/)
    }
    const unbind = card.getByRole('button', { name: '解绑', exact: true })
    const idle = await unbind.evaluate(node => getComputedStyle(node).backgroundColor)
    await unbind.hover()
    assert.notEqual(await unbind.evaluate(node => getComputedStyle(node).backgroundColor), idle)
  }

  await root.getByRole('tab', { name: '角色与 LoRA', exact: true }).click()
  await outlined(roleCard)
  await labels.fill('@watercolor')
  assert.ok((await Promise.all([saveRecipe(tune => tune.styleTags === '@watercolor'), labels.press('Enter')]))[0].ok())

  const dialog = page.locator('.qq-model-search-dialog')
  const open = root.getByRole('button', { name: '添加画风 LoRA', exact: true })
  const initial = await Promise.all([post('search-loras', body => body.q === ''), open.click()])
  await dialog.getByText('搜索画风 LoRA · Anima', { exact: true }).waitFor()
  assert.ok(initial[0].ok())
  assert.equal(Object.hasOwn(initial[0].request().postDataJSON(), 'tags'), false)
  await assertCatalogHasNoScope(dialog)
  const candidate = name => dialog.locator('.qq-lora-candidate-row').filter({ hasText: name })
  const thumbnail = candidate('水彩猫耳').locator('.qq-model-thumbnail img')
  await thumbnail.scrollIntoViewIfNeeded()
  await page.waitForFunction(() => [...document.querySelectorAll('.qq-model-thumbnail img')].some(image => image.naturalWidth > 0))
  assert.deepEqual(await thumbnail.locator('..').evaluate(node => [node.offsetWidth, node.offsetHeight]), [52, 52])
  for (const name of ['水彩鱼鳍', '水彩海蓝']) {
    const tile = candidate(name).locator('.qq-model-thumbnail')
    await tile.scrollIntoViewIfNeeded()
    await tile.locator('svg').waitFor()
    assert.equal(await tile.locator('img').count(), 0)
  }
  await screenshot('08-style-search-1280')
  const input = dialog.getByPlaceholder('搜名称、粘贴 C 站链接或 HamuBox 文件 ID')
  await input.fill('https://api.hamubox.com/v1/workflow/model-files/' + fileId)
  const [exact] = await Promise.all([post('search-loras', body => body.q.endsWith(fileId)), input.press('Enter')])
  assert.equal(Object.hasOwn(exact.request().postDataJSON(), 'tags'), false)
  assert.deepEqual((await exact.json()).items.map(({ id }) => id), [fileId])
  await dialog.getByText('精准水彩', { exact: true }).waitFor()
  assert.equal(await dialog.locator('.qq-lora-candidate-row').count(), 1)
  assert.ok((await Promise.all([saveRecipe(tune => tune.styleLoras?.[0]?.id === fileId),
    dialog.getByRole('button', { name: '添加', exact: true }).click()]))[0].ok())
  await dialog.waitFor({ state: 'detached' })
  await styleCard.waitFor()
  await outlined(styleCard)
  await styleCard.getByLabel('CLIP 强度', { exact: true }).waitFor()
  const triggers = styleCard.getByLabel('触发词', { exact: true })
  await triggers.fill('ink wash')
  assert.ok((await Promise.all([saveRecipe(tune => tune.styleLoras?.[0]?.triggers === 'ink wash'), triggers.press('Enter')]))[0].ok())
  assert.equal(await labels.inputValue(), '@watercolor')
  assert.ok(Object.values((await api()).hamubox.roleRecipes).some(recipes => recipes[model]?.styleLoras?.[0]?.triggers === 'ink wash'))
  await screenshot('style-lora-1280')
  const unbind = styleCard.getByRole('button', { name: '解绑', exact: true })
  assert.ok((await Promise.all([saveRecipe(tune => tune.styleLoras?.length === 0), unbind.click()]))[0].ok())
  await open.waitFor()
  assert.ok(Object.values((await api()).hamubox.roleRecipes).every(recipes => recipes[model]?.styleLoras?.[0]?.id !== fileId))
  assert.equal(await labels.inputValue(), '@watercolor')
}

export async function verifyHamuDirectorySearch({ page, root, catalog, screenshot }) {
  const dialog = page.locator('.qq-model-search-dialog')
  const input = dialog.getByPlaceholder('搜名称、粘贴 C 站链接或 HamuBox 文件 ID')
  const search = dialog.getByRole('button', { name: '搜索', exact: true })
  const response = action => Promise.all([page.waitForResponse(result => {
    const request = result.request()
    return result.url().endsWith('/api/qqbot/image-settings') && request.method() === 'POST'
      && request.postDataJSON()?.action === 'search-loras'
  }), action()]).then(([result]) => {
    assert.equal(Object.hasOwn(result.request().postDataJSON(), 'tags'), false)
    return result
  })
  const lastRequest = async () => (await catalog()).at(-1)
  const model = 'anima-flex-v1'

  await root.getByRole('tab', { name: '角色与 LoRA', exact: true }).click()
  for (const [label, type, styleSlot] of [
    ['搜索并绑定 LoRA', 'lora', false],
    ['添加画风 LoRA', 'lora', true],
    ['搜站内底模', 'diffusion_model', false],
  ]) {
    const open = root.getByRole('button', { name: label, exact: true })
    assert.ok((await response(() => open.click())).ok())
    assert.deepEqual(await lastRequest(), { phase: 'catalog', model, type, q: null, tag: null })
    const filename = 'dafeiyu_anima_v4.SAFETENSORS'
    if (styleSlot) {
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
      await page.evaluate(value => navigator.clipboard.writeText(value), filename)
      const count = (await catalog()).length
      await input.click()
      await page.keyboard.press('Control+V')
      assert.equal(await input.inputValue(), filename)
      assert.equal((await catalog()).length, count)
      await page.context().clearPermissions()
    } else {
      await input.fill('  ' + filename + '  ')
    }
    assert.ok((await response(() => styleSlot ? input.press('Enter') : search.click())).ok())
    assert.equal(await input.inputValue(), 'dafeiyu_anima_v4')
    assert.deepEqual(await lastRequest(), { phase: 'catalog', model, type, q: 'dafeiyu_anima_v4', tag: null })

    if (styleSlot) {
      await assertCatalogHasNoScope(dialog)
      const external = dialog.getByRole('link', { name: '去 Civitai 找同款 ↗', exact: true })
      assert.match(await external.getAttribute('href'), /^https:\/\/civitai\.com\/models\?types=LORA/)
      const more = dialog.getByRole('button', { name: '加载更多', exact: true })
      const next = await response(() => more.click())
      assert.ok(next.ok())
      assert.equal(next.request().postDataJSON().page, 2)
      assert.equal(next.request().postDataJSON().q, 'dafeiyu_anima_v4.SAFETENSORS')
      await input.fill('catalog unavailable')
      assert.equal((await response(() => input.press('Enter'))).status(), 400)
      await dialog.getByRole('alert').getByText(/HTTP 503 \/ catalog_unavailable/).waitFor()
      await assertCatalogHasNoScope(dialog)
      const retried = await response(() => dialog.getByRole('button', { name: '重试', exact: true }).click())
      assert.ok(retried.ok())
      assert.equal(retried.request().postDataJSON().q, 'catalog unavailable')
      assert.equal(retried.request().postDataJSON().page, 1)
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
      await page.evaluate(() => navigator.clipboard.writeText('https://civitai.com/models/123/water-cat'))
      await input.press('Control+A')
      assert.ok((await response(() => page.keyboard.press('Control+V'))).ok())
      assert.equal(await input.inputValue(), 'water cat')
      assert.equal((await lastRequest()).q, 'water cat')
      await page.context().clearPermissions()
      await screenshot('search-style')
      const fileId = 'mf_a000000000000001'
      await input.fill('https://api.hamubox.com/v1/workflow/model-files/' + fileId)
      const exact = await response(() => input.press('Enter'))
      assert.ok(exact.ok())
      assert.deepEqual((await exact.json()).items.map(({ id }) => id), [fileId])
      await dialog.getByText('精准水彩', { exact: true }).waitFor()
    } else if (type === 'diffusion_model') {
      await input.fill('catalog unavailable')
      assert.equal((await response(() => input.press('Enter'))).status(), 400)
      await dialog.getByRole('alert').getByText('HamuBox 模型目录暂不可用（HTTP 503 / catalog_unavailable），请稍后重试。', { exact: true }).waitFor()
      await input.fill('catalog bad status')
      assert.equal((await response(() => input.press('Enter'))).status(), 400)
      await dialog.getByRole('alert').getByText('暂时无法读取 HamuBox 底模列表（HTTP 502）。', { exact: true }).waitFor()
      await screenshot('search-base-error')
      await input.fill('.safetensors')
      assert.ok((await response(() => input.press('Enter'))).ok())
      assert.equal(await input.inputValue(), '')
      assert.equal((await lastRequest()).q, null)
    } else {
      await screenshot('search-role')
    }
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
  }
}

// Called with fresh Flex settings and a callback that reloads and reopens the settings tab.
export async function verifyFlexQueue({ page, root, api, reload, screenshot }) {
  const serviceTab = root.getByRole('tab', { name: '服务与参数', exact: true })
  if (await serviceTab.getAttribute('aria-selected') !== 'true') await serviceTab.click()
  const queue = root.getByRole('combobox', { name: /^执行档位/ })
  const model = root.getByLabel(/^模型/)
  const note = root.getByText('优先档需账号支持对应积分计费；若提示无权限，可切回普通档。', { exact: true })
  const path = '**/api/qqbot/image-settings'
  const saving = root.locator(':scope > fieldset > section:not(.qq-role-image)').getByText('保存中…', { exact: true })
  const savedBody = request => {
    if (!request.url().endsWith('/api/qqbot/image-settings') || request.method() !== 'POST') return
    const body = request.postDataJSON()
    if (body.action === 'save') return body
  }
  const choose = async key => {
    await queue.focus()
    await page.keyboard.press(key)
  }
  await note.waitFor()
  assert.equal(await queue.inputValue(), 'priority')
  assert.deepEqual(await queue.locator('option').allTextContents(), ['优先档（默认）', '普通档'])
  await screenshot('flex-priority', note)

  const releaseFirst = Promise.withResolvers()
  const releaseSecond = Promise.withResolvers()
  const writes = []
  await page.route(path, async route => {
    const body = savedBody(route.request())
    if (!body) return route.fallback()
    writes.push(body.hamubox.queue)
    if (writes.length === 1) await releaseFirst.promise
    else if (writes.length === 2) await releaseSecond.promise
    return route.fallback()
  })
  try {
    // Delay an unrelated save with the old queue so its response arrives after the edits.
    await Promise.all([
      page.waitForRequest(request => savedBody(request)?.ratio === '16:9'),
      root.getByLabel('图片比例').selectOption('16:9'),
    ])
    await choose('End')
    assert.equal(await queue.inputValue(), 'default')
    await choose('Home')
    assert.equal(await queue.inputValue(), 'priority')
    await choose('End')
    assert.equal(await queue.inputValue(), 'default')
    await note.waitFor({ state: 'hidden' })
    const second = page.waitForRequest(request => savedBody(request)?.hamubox.queue === 'default')
    releaseFirst.resolve()
    await second
    assert.equal(await queue.inputValue(), 'default')
    await note.waitFor({ state: 'hidden' })
    releaseSecond.resolve()
    await saving.waitFor({ state: 'hidden' })
    assert.deepEqual(writes, ['priority', 'default'])
    assert.equal((await api()).hamubox.queue, 'default')
    await screenshot('flex-default', queue)
  } finally {
    releaseFirst.resolve()
    releaseSecond.resolve()
    await page.unroute(path)
  }

  await reload()
  await queue.waitFor()
  assert.equal(await queue.inputValue(), 'default')
  await note.waitFor({ state: 'hidden' })
  const savedPriority = page.waitForResponse(response => savedBody(response.request())?.hamubox.queue === 'priority')
  await choose('Home')
  assert.ok((await savedPriority).ok())
  await note.waitFor()
  const savedModel = page.waitForResponse(response => savedBody(response.request())?.hamubox.model === 'nai-diffusion-5-full')
  await model.selectOption('nai-diffusion-5-full')
  assert.ok((await savedModel).ok())
  await queue.waitFor({ state: 'detached' })
  await note.waitFor({ state: 'detached' })
  assert.equal((await api()).hamubox.queue, 'priority')
  await screenshot('nai5', model)
}

// Called with a fresh isolated QQ Bot settings page and its settings endpoint.
export async function verifyAutosave({ page, root, api, screenshot }) {
  const enabled = root.getByRole('switch', { name: '启用画图' })
  const ratio = root.getByLabel('图片比例')
  const saving = root.locator(':scope > fieldset > section:not(.qq-role-image)').getByText('保存中…', { exact: true })
  const path = '**/api/qqbot/image-settings'
  const changed = (field, value) => page.waitForResponse(response => {
    const request = response.request()
    if (!response.url().endsWith('/api/qqbot/image-settings') || request.method() !== 'POST') return false
    const body = request.postDataJSON()
    return body.action === 'save' && body[field] === value
  })
  if (await enabled.getAttribute('aria-checked') !== 'true') await Promise.all([changed('enabled', true), enabled.click()])
  await saving.waitFor({ state: 'hidden' })
  const first = Promise.withResolvers()
  const release = Promise.withResolvers()
  let fail = false
  let count = 0
  await page.route(path, async route => {
    const request = route.request()
    if (request.method() !== 'POST' || request.postDataJSON().action !== 'save') return route.fallback()
    const body = request.postDataJSON()
    assert.ok(!Object.hasOwn(body, 'appearances'))
    assert.ok(!Object.hasOwn(body.hamubox, 'roleRecipes'))
    if (++count === 1) { first.resolve(); await release.promise }
    if (fail) {
      fail = false
      return route.fulfill({ status: 400, json: { message: '画图设置保存失败' } })
    }
    return route.fallback()
  })
  try {
    await ratio.selectOption('16:9')
    await first.promise
    await saving.waitFor()
    await screenshot('saving')
    await ratio.selectOption('3:2')
    await ratio.selectOption('4:3')
    const second = changed('ratio', '4:3')
    release.resolve()
    await second
    await saving.waitFor({ state: 'hidden' })
    assert.equal(count, 2)
    assert.equal((await api()).ratio, '4:3')
    assert.equal(await ratio.inputValue(), '4:3')
    fail = true
    await ratio.selectOption('3:2')
    const retry = root.getByRole('button', { name: '重试保存' })
    await retry.waitFor()
    await screenshot('failure')
    await retry.click()
    await retry.waitFor({ state: 'hidden' })
    await saving.waitFor({ state: 'hidden' })
    assert.equal((await api()).ratio, '3:2')
    assert.equal(await root.locator('.ql-savebar').count(), 0)
  } finally {
    release.resolve()
    await page.unroute(path)
  }

  const serviceTab = root.getByRole('tab', { name: '服务与参数', exact: true })
  await root.getByRole('tab', { name: '角色与 LoRA', exact: true }).click()
  const roleImage = root.locator('section.qq-role-image')
  const appearance = roleImage.getByLabel('外观描述')
  const roleSaving = roleImage.getByText('保存中…', { exact: true })
  const retry = roleImage.getByRole('button', { name: '重试保存' })
  await appearance.waitFor()
  const intercepted = Promise.withResolvers()
  const finishRoleWrite = Promise.withResolvers()
  let roleWrites = 0
  await page.route(path, async route => {
    if (route.request().method() !== 'POST' || route.request().postDataJSON().action !== 'save-role-image') return route.fallback()
    if (++roleWrites === 1) return route.fulfill({ status: 400, json: { message: '画图设置保存失败' } })
    const response = await route.fetch()
    intercepted.resolve({ response, roleId: route.request().postDataJSON().roleId })
    await finishRoleWrite.promise
    await route.fulfill({ response })
  })
  try {
    await appearance.click()
    await appearance.fill('')
    await page.keyboard.insertText('临时外观')
    await page.keyboard.press('Tab')
    await retry.waitFor()
    assert.equal(await appearance.inputValue(), '临时外观')
    await screenshot('role-failure')
    await retry.click()
    const { response, roleId } = await intercepted.promise
    assert.ok(response.ok())
    await roleSaving.waitFor()
    assert.equal(await serviceTab.isDisabled(), true)
    finishRoleWrite.resolve()
    await roleSaving.waitFor({ state: 'hidden' })
    await screenshot('role-autosave')
    await serviceTab.click()
    const savedRatio = changed('ratio', '4:3')
    await ratio.selectOption('4:3')
    assert.ok((await savedRatio).ok())
    await saving.waitFor({ state: 'hidden' })
    const current = await api()
    assert.equal(current.appearances[roleId], '临时外观')
    assert.equal(current.ratio, '4:3')
    assert.equal(roleWrites, 2)
  } finally {
    finishRoleWrite.resolve()
    await page.unroute(path)
  }

  // An incomplete proxy stays local during other saves.
  const fold = root.locator('details').filter({ hasText: '高级：采样覆盖与网络' })
  if (await fold.getAttribute('open') === null) await fold.locator('summary').click()
  const network = root.getByLabel('网络')
  const proxy = root.getByLabel('代理地址')
  await network.selectOption('proxy')
  assert.equal(await proxy.inputValue(), 'http://')
  await Promise.all([changed('ratio', '3:2'), ratio.selectOption('3:2')])
  await Promise.all([changed('ratio', '4:3'), ratio.selectOption('4:3')])
  await saving.waitFor({ state: 'hidden' })
  assert.equal(await proxy.inputValue(), 'http://')
  assert.equal((await api()).proxy, '')
  await network.selectOption('inherit')
  await proxy.waitFor({ state: 'detached' })
}

export async function verifyMultiStyleLoras({ page, root, api, until, screenshot }) {
  await root.getByRole('tab', { name: '角色与 LoRA', exact: true }).click()
  const group = root.getByRole('group', { name: '画风 LoRA', exact: true })
  const open = group.getByRole('button', { name: '添加画风 LoRA' })
  const dialog = page.locator('.qq-model-search-dialog')
  const card = name => group.locator('.qq-lora-bound-card').filter({ hasText: name })
  const candidate = name => dialog.locator('.qq-lora-candidate-row').filter({ hasText: name })
  const styles = async () => (await api()).hamubox.roleRecipes?.['da-fei-yu']?.['anima-flex-v1']?.styleLoras ?? []
  const openAll = async () => {
    await open.click()
    await candidate('水彩猫耳').waitFor()
    await assertCatalogHasNoScope(dialog)
  }
  await openAll()
  await candidate('水彩猫耳').getByRole('button', { name: '添加', exact: true }).click()
  await until(async () => (await styles()).length === 1, 'first style')
  await openAll()
  assert.equal(await candidate('水彩猫耳').getByRole('button', { name: '已添加' }).isDisabled(), true)
  await candidate('水彩鱼鳍').getByRole('button', { name: '添加', exact: true }).click()
  await until(async () => (await styles()).length === 2, 'second style')
  await card('水彩猫耳').getByRole('checkbox', { name: '启用 LoRA' }).click()
  await until(async () => (await styles())[0]?.enabled === false, 'disable style')
  await card('水彩猫耳').getByRole('checkbox', { name: '启用 LoRA' }).click()
  await until(async () => (await styles())[0]?.enabled === true, 'enable style')
  const labels = root.getByRole('textbox', { name: '画风标签' })
  await labels.click()
  await page.keyboard.insertText('@anmi, @wlop')
  await page.keyboard.press('Enter')
  await root.getByText('保存中…', { exact: true }).waitFor({ state: 'hidden' })
  await card('水彩猫耳').scrollIntoViewIfNeeded()
  await screenshot('multi-style-loras.png')
  await card('水彩猫耳').getByRole('button', { name: '解绑', exact: true }).click()
  await until(async () => (await styles()).length === 1 && (await styles())[0]?.name === '水彩鱼鳍', 'remove first style only')
  for (const name of ['水彩猫耳', '水彩海蓝', '水彩星饰', '水彩水花', '水彩鲸尾', '水彩晴空']) {
    const before = (await styles()).length
    await openAll()
    await candidate(name).getByRole('button', { name: '添加', exact: true }).click()
    await until(async () => (await styles()).length === before + 1, 'add ' + name)
  }
  await group.getByText('7/7 · 已达上限', { exact: true }).waitFor()
  assert.equal(await open.isDisabled(), true)
}
