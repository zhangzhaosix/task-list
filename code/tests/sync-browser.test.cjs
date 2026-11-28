const assert = require('node:assert/strict');
const fs = require('node:fs');
const { start } = require('./browser-fixture.cjs');
fs.mkdirSync('temp', { recursive: true });

(async () => {
  const { page, browser, server, errors } = await start({ deferServer: true });
  const checks = [];
  const check = (name, value) => { assert(value, name); checks.push(name); };
  const saved = () => page.locator('#syncStatus').filter({ hasText: /^已保存/ }).waitFor();
  try {
    await page.locator('#syncStatus').filter({ hasText: '只读' }).waitFor();
    check('首次空缓存时编辑控件禁用', await page.locator('#taskInput').isDisabled() && await page.locator('#planText').isDisabled());
    check('首次空缓存没有初始化写入', await page.evaluate(() => sessionStorage.getItem('qa-data') === null));
    await page.locator('#mindsetPanelBtn').click();
    check('只读时仍能查看辅助面板', await page.locator('#mindsetPanel').isVisible());
    await page.evaluate(() => window.__syncTest.emitServer());
    await page.locator('#taskInput').waitFor({ state: 'visible' });
    check('服务端确认后才开放编辑', await page.locator('#taskInput').isEnabled());
    const taskCount = await page.locator('.task-item').count();
    const originalPlan = await page.locator('#planText').inputValue();

    await page.context().setOffline(true);
    await page.evaluate(() => window.__syncTest.cacheMissing());
    check('断网后任务没有消失', await page.locator('.task-item').count() === taskCount);
    check('断网后长期规划没有消失', await page.locator('#planText').inputValue() === originalPlan);
    check('断网后编辑与整理控件禁用', await page.locator('#addBtn').isDisabled() && await page.locator('#clearBtn').isDisabled());
    await page.evaluate(() => { document.getElementById('taskInput').value = '不应写入'; quickAddTask(); });
    check('绕过禁用控件调用处理器也不会写入', await page.locator('.task-item').count() === taskCount && await page.evaluate(() => sessionStorage.getItem('qa-data') === null));
    await page.setViewportSize({ width: 390, height: 844 });
    check('手机端离线提示不溢出', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: 'temp/sync-offline-390.png', fullPage: true });

    await page.context().setOffline(false);
    check('系统报告联网后仍等待云端确认', await page.locator('#taskInput').isDisabled());
    await page.evaluate(() => window.__syncTest.emitServer());
    await page.locator('#taskInput').fill('网络修复后新增'); await page.locator('#addBtn').click(); await saved();
    check('重连后新增保存成功', await page.locator('.task-item').count() === taskCount + 1);
    check('云端备份保留写入前规划', await page.evaluate(plan => JSON.parse(sessionStorage.getItem('qa-data')).backup.plan === plan, originalPlan));

    const downloadEvent = page.waitForEvent('download'); await page.locator('#exportBackupBtn').click();
    const download = await downloadEvent;
    await download.saveAs('temp/sync-export-test.json');
    const exported = JSON.parse(fs.readFileSync('temp/sync-export-test.json', 'utf8'));
    check('导出的独立 JSON 包含当前任务、规划和历史', JSON.parse(exported.current.tasks).length === taskCount + 1 && exported.current.plan === originalPlan && exported.history.length > 0);

    await page.locator('#restoreBackupBtn').click();
    check('恢复选项有明确的可访问标签', await page.getByLabel('选择要恢复的版本', {exact:true}).isVisible());
    await page.keyboard.press('Escape');
    check('取消恢复不改变内容', await page.locator('.task-item').count() === taskCount + 1);
    await page.locator('#restoreBackupBtn').click(); await page.locator('#recoveryVersion').selectOption('0');
    await page.locator('#confirmOkBtn').click();
    await page.locator('#syncStatus').filter({ hasText: '已恢复所选备份' }).waitFor();
    check('所选历史版本确实恢复', await page.locator('.task-item').count() === taskCount);
    await page.locator('#restoreBackupBtn').click();
    check('恢复前的版本也能再次选择', await page.locator('#recoveryVersion option').allTextContents().then(values => values.some(value => value.includes((taskCount + 1) + ' 项任务'))));
    await page.keyboard.press('Escape');

    await page.evaluate(() => window.__syncTest.failWrites(true));
    await page.locator('#taskInput').fill('断网未保存草稿'); await page.locator('#addBtn').click();
    await page.locator('#syncStatus').filter({ hasText: '保存未确认' }).waitFor();
    check('失败后保留本地草稿并等待安全重试', await page.locator('#taskInput').isDisabled() && await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('tasklist_recovery_local-qa')).drafts).some(data => data.tasks.includes('断网未保存草稿'))));
    await page.reload();
    await page.locator('#syncStatus').filter({hasText:'只读'}).waitFor();
    check('刷新后等待云端时仍显示已保存内容',await page.locator('.task-item').count()===taskCount);
    await page.evaluate(() => window.__syncTest.emitServer()); await saved();
    check('刷新后无冲突的草稿自动补交',await page.locator('.task-item').filter({hasText:'断网未保存草稿'}).count()===1);
    check('自动补交后未同步草稿已清除',await page.evaluate(()=>Object.keys(JSON.parse(localStorage.getItem('tasklist_recovery_local-qa')).drafts).length===0));

    await page.evaluate(()=>window.__syncTest.holdNextWrite());
    await page.locator('#taskInput').fill('请求超时后恢复的任务');await page.locator('#addBtn').click();
    await page.locator('#syncStatus').filter({hasText:'保存未确认'}).waitFor({timeout:20000});
    check('请求超时后内容留在页面且没有误报已保存',await page.locator('.task-item').filter({hasText:'请求超时后恢复的任务'}).count()===1 && await page.locator('#taskInput').isDisabled());
    await page.evaluate(()=>window.__syncTest.emitServer());await saved();
    await page.evaluate(()=>window.__syncTest.releaseWrite());
    check('超时重试只保留一份任务',await page.locator('.task-item').filter({hasText:'请求超时后恢复的任务'}).count()===1);
    const recoveredCount=await page.locator('.task-item').count();

    await page.evaluate(() => window.__syncTest.remote({ tasks: '{}' }));
    await page.locator('#syncStatus').filter({ hasText: '格式异常' }).waitFor();
    check('云端损坏时保留可见任务并停止编辑', await page.locator('.task-item').count() === recoveredCount && await page.locator('#taskInput').isDisabled());
    check('确认过的损坏数据允许显式恢复', await page.locator('#restoreBackupBtn').isEnabled());
    await page.locator('#restoreBackupBtn').click();
    const options = await page.locator('#recoveryVersion option').allTextContents();
    const safeIndex = options.findIndex(text => !text.includes('草稿'));
    await page.locator('#recoveryVersion').selectOption(String(safeIndex)); await page.locator('#confirmOkBtn').click();
    await page.locator('#syncStatus').filter({ hasText: '已恢复所选备份' }).waitFor();
    check('损坏记录恢复后重新开放编辑', await page.locator('#taskInput').isEnabled());

    const beforeImport=await page.locator('.task-item').count();
    fs.writeFileSync('temp/sync-invalid-backup.json',JSON.stringify({current:{tasks:'[]'}}));
    await page.locator('#backupFileInput').setInputFiles('temp/sync-invalid-backup.json');
    await page.locator('#syncStatus').filter({hasText:'备份文件格式不正确'}).waitFor();
    check('无效备份文件不会清空现有内容',await page.locator('.task-item').count()===beforeImport);
    await page.locator('#backupFileInput').setInputFiles('temp/sync-export-test.json');
    await page.locator('#confirmCancelBtn').click();
    check('取消导入不会修改内容',await page.locator('.task-item').count()===beforeImport);
    await page.locator('#backupFileInput').setInputFiles('temp/sync-export-test.json');
    await page.locator('#confirmOkBtn').click();
    await page.locator('#syncStatus').filter({hasText:'已恢复所选备份'}).waitFor();
    check('导出的独立 JSON 可以重新导入恢复',await page.locator('.task-item').count()===JSON.parse(exported.current.tasks).length);
    await page.setViewportSize({width:390,height:844});
    check('导入导出和恢复入口在手机端不溢出',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));

    await page.locator('#planPanelBtn').click();
    await page.locator('#planText').fill('重连时保留的中文规划');
    await page.locator('#planText').dispatchEvent('compositionstart');
    await page.evaluate(()=>window.__syncTest.cacheMissing());
    await page.evaluate(()=>window.__syncTest.emitServer());
    check('重连期间不覆盖中文输入或提前保存',await page.locator('#planText').inputValue()==='重连时保留的中文规划' && await page.evaluate(()=>JSON.parse(sessionStorage.getItem('qa-data')).plan)!=='重连时保留的中文规划');
    await page.locator('#planText').dispatchEvent('compositionend');await saved();
    check('中文输入确认后自动安全保存',await page.evaluate(()=>JSON.parse(sessionStorage.getItem('qa-data')).plan)==='重连时保留的中文规划');

    const task = { id: 'task"\\1', text: '导入的任务', type: 'daily', done: false };
    const mindset = { id: 'mindset"\\1', text: '导入的思维模式' };
    const backup = { tasks: JSON.stringify([task]), plan: '', mindsets: JSON.stringify([mindset]) };
    await page.locator('#backupFileInput').setInputFiles({
      name: 'special-ids.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ current: backup }))
    });
    await page.locator('#confirmOkBtn').click();
    await page.locator('#syncStatus').filter({ hasText: '已恢复所选备份' }).waitFor();
    await page.getByText(task.text, { exact: true }).click();
    const taskInput = page.locator('#dailyList .inline-edit-input');
    await taskInput.fill('原位修改后的任务'); await taskInput.press('Enter'); await saved();
    await page.locator('#mindsetPanelBtn').click();
    await page.getByText(mindset.text, { exact: true }).click();
    const mindsetInput = page.locator('#mindsetList .inline-edit-input');
    await mindsetInput.fill('原位修改后的思维模式'); await mindsetInput.press('Enter'); await saved();
    const edited = await page.evaluate(() => JSON.parse(sessionStorage.getItem('qa-data')));
    check('含引号与反斜杠 ID 的导入记录可原位编辑并保留原 ID',
      edited.tasks === JSON.stringify([{ ...task, text: '原位修改后的任务' }]) &&
      edited.mindsets === JSON.stringify([{ ...mindset, text: '原位修改后的思维模式' }]));

    await page.evaluate(() => window.__syncTest.failReads());
    check('订阅读取失败后保留任务', await page.locator('.task-item').count() > 0 && await page.locator('#taskInput').isDisabled());
    check('整个测试无页面或 Console 错误', errors.length === 0);
    console.log(JSON.stringify({ passed: checks.length, checks, errors }, null, 2));
  } catch(error) {
    console.error('Status at failure:', await page.locator('#syncStatus').textContent());
    await page.screenshot({path:'temp/sync-browser-failure.png',fullPage:true});
    throw error;
  } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
