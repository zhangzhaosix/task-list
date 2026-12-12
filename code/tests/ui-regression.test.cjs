const assert = require('node:assert/strict');
require('node:fs').mkdirSync('temp',{recursive:true});
const {start} = require('./browser-fixture.cjs');
(async()=>{
 const {page,browser,server,errors}=await start();
 const results=[];
 const check=(name,value)=>{assert(value,name);results.push(name);};
 try {
  check('Auxiliary panels hidden by default',!await page.locator('#supportPanel').isVisible());
  check('Source Han Sans font is loaded',await page.evaluate(()=>document.fonts.check('500 14px "Source Han Sans SC"','每日任务') && Array.from(document.fonts).some(f=>f.family==='Source Han Sans SC' && f.status==='loaded')));
  check('Neutral charcoal primary color',await page.locator('#addBtn').evaluate(e=>getComputedStyle(e).backgroundColor)==='rgb(41, 41, 41)');

  await page.locator('#taskInput').fill('尚未提交的顶部草稿');
  await page.locator('[data-new-task="temporary"]').click();
  check('Column add opens correct category',await page.locator('#modalType').inputValue()==='temporary');
  check('Column add starts independently from draft',await page.locator('#modalInput1').inputValue()==='');
  await page.locator('#modalInput1').fill('列内新增验证');await page.locator('#modalInput3').fill('分类调整保留备注');await page.locator('#modalSubmit').click();
  check('Column add preserves main draft',await page.locator('#taskInput').inputValue()==='尚未提交的顶部草稿');
  let columnRow=page.locator('#tempList .task-item').filter({hasText:'列内新增验证'});
  await columnRow.locator('.edit-btn').click();await page.locator('#modalType').selectOption('daily');await page.locator('#modalSubmit').click();
  columnRow=page.locator('#dailyList .task-item').filter({hasText:'列内新增验证'});
  check('Edit can move task without losing its note',await columnRow.locator('.task-section-note').innerText()==='分类调整保留备注');
  await columnRow.locator('input').click();await page.locator('#undoBtn').click();
  check('Accidental completion can be undone directly',await columnRow.count()===1);
  await columnRow.locator('input').click();await page.locator('#dailyCompletedSection .completed-toggle').click();
  const finished=page.locator('#dailyCompletedList .task-item').filter({hasText:'列内新增验证'});
  await finished.locator('.edit-btn').click();await page.locator('#modalType').selectOption('temporary');await page.locator('#modalSubmit').click();
  check('Moving a completed task preserves completion',await page.locator('#tempCompletedList .task-item').filter({hasText:'列内新增验证'}).locator('input').isChecked());
  check('Moving into collapsed group keeps a usable focus',await page.locator('#detailsBtn').evaluate(e=>e===document.activeElement));

  await page.locator('#taskInput').fill('检查今日优先事项');
  await page.locator('#taskInput').press('Enter');
  check('Enter directly adds task',await page.locator('#dailyList .task-text').allTextContents().then(a=>a.includes('检查今日优先事项')));
  check('Quick add preserves focus',await page.locator('#taskInput').evaluate(e=>e===document.activeElement));
  const count=await page.locator('.task-item').count();
  await page.locator('#taskInput').press('Enter');
  check('Empty title does not add',await page.locator('.task-item').count()===count);
  await page.locator('#taskInput').fill('中文输入');
  await page.locator('#taskInput').dispatchEvent('keydown',{key:'Enter',isComposing:true});
  check('IME confirmation does not submit',await page.locator('.task-item').count()===count);
  await page.locator('.type-btn[data-type="temporary"]').click();
  await page.locator('#taskInput').fill('临时验证事项');
  await page.locator('#addBtn').click();
  check('Selected category used',await page.locator('#tempList .task-text').allTextContents().then(a=>a.includes('临时验证事项')));
  await page.locator('#detailsBtn').click();
  await page.locator('#modalInput1').fill('保留我填写的标题');
  await page.locator('#modalInput2').fill('javascript:alert(1)');
  await page.locator('#modalSubmit').click();
  check('Unsafe URL rejected',await page.locator('#modalError').innerText().then(t=>t.includes('https://')));
  await page.locator('#modalInput2').fill('https://example.com/my-notes');
  await page.locator('#modalInput3').fill('这是一条备注');
  await page.locator('#modalSubmit').click();
  let row=page.locator('.task-item').filter({hasText:'保留我填写的标题'});
  check('Details and original title retained',await row.locator('a').getAttribute('href')==='https://example.com/my-notes');
  await row.locator('.edit-btn').click();
  await page.locator('#modalInput1').fill('已编辑的任务');
  await page.locator('#modalInput1').press('Control+Enter');
  check('Ctrl+Enter inserts one newline',await page.locator('#modalInput1').inputValue()==='已编辑的任务\n');
  await page.locator('#modalInput1').fill('已编辑的任务');
  await page.locator('#modalSubmit').click();
  row=page.locator('.task-item').filter({hasText:'已编辑的任务'});
  check('Edit restores focus',await row.locator('.edit-btn').evaluate(e=>e===document.activeElement));
  await row.locator('input').click();
  await page.locator('#tempCompletedSection .completed-toggle').click();
  row=page.locator('#tempCompletedList .task-item').filter({hasText:'已编辑的任务'});
  check('Completed group accessible',await row.isVisible());
  await row.locator('input').click();
  row=page.locator('#tempList .task-item').filter({hasText:'已编辑的任务'});
  await row.locator('.delete-btn').click();
  check('Delete removes task',await row.count()===0);
  await page.locator('#undoBtn').click();
  check('Undo restores task with details',await row.locator('.task-section-note').innerText()==='这是一条备注');
  await page.locator('#mindsetPanelBtn').click();
  await page.locator('#mindsetInput').fill('少一些打断，多一些专注');
  await page.locator('#mindsetInput').press('Enter');
  const mindset=page.locator('.mindset-item').filter({hasText:'少一些打断'});
  await mindset.locator('.mindset-del').click();
  await page.locator('#undoBtn').click();
  check('Mindset delete supports undo',await mindset.count()===1);
  const mindsetRows=page.locator('.mindset-item');
  const mindsetOrder=()=>mindsetRows.evaluateAll(rows=>rows.map(row=>row.dataset.mid).join(','));
  const lastMindsetId=await mindset.getAttribute('data-mid');
  const beforeMove=await mindsetOrder();
  await mindset.locator('.move-up').click();
  check('Mindset moves up one position',await mindsetRows.nth(1).getAttribute('data-mid')===lastMindsetId);
  await mindset.locator('.move-down').click();
  check('Mindset moves back down one position',await mindsetOrder()===beforeMove);
  await mindset.dragTo(mindsetRows.first());
  check('Mindset drag inserts before the target',await mindsetRows.first().getAttribute('data-mid')===lastMindsetId);
  const reorderedMindsets=await mindsetOrder();
  await page.locator('#planPanelBtn').click();
  check('Only selected auxiliary panel shows',!await page.locator('#mindsetPanel').isVisible() && await page.locator('#planPanel').isVisible());
  await page.locator('#planText').fill('长期目标：保持阅读\n下一步：每天一章');
  await page.locator('#planPanelBtn').click();
  check('Plan can collapse without losing input',!await page.locator('#supportPanel').isVisible());
  await page.waitForFunction(()=>JSON.parse(sessionStorage.getItem('qa-data')).plan.includes('每天一章'));
  await page.reload();
  await page.locator('#tempList .task-item').first().waitFor();
  check('Reload retains tasks',await page.locator('#tempList .task-text').allTextContents().then(a=>a.includes('已编辑的任务')));
  check('Reload keeps auxiliary panels hidden',!await page.locator('#supportPanel').isVisible());
  check('Reload retains plan',await page.locator('#planText').inputValue().then(t=>t.includes('每天一章')));
  check('Reload retains mindset order',await mindsetOrder()===reorderedMindsets);
  await page.locator('#clearBtn').click();
  await page.locator('#confirmCancelBtn').press('Escape');
  check('Confirmation cancels with Escape',!await page.locator('#confirmOverlay').isVisible());
  // Native drag-and-drop still reorders within the same category.
  const daily=page.locator('#dailyList .task-item');
  const first=await daily.first().getAttribute('data-id');
  await daily.nth(1).dragTo(daily.first());
  check('Drag reorders tasks',await daily.first().getAttribute('data-id')!==first);
  const [movedId,nextId,targetId]=await daily.evaluateAll(rows=>rows.map(row=>row.dataset.id));
  await daily.first().dragTo(daily.nth(2));
  const taskOrder=()=>daily.evaluateAll(rows=>rows.map(row=>row.dataset.id).join(','));
  const reorderedTasks=await taskOrder();
  check('Downward drag inserts immediately before the target',reorderedTasks.split(',').slice(0,3).join(',')===[nextId,movedId,targetId].join(','));
  await daily.first().dragTo(page.locator('#tempList .task-item').first());
  check('Dragging across categories leaves task order intact',await taskOrder()===reorderedTasks);
  // Modal keyboard cycle and close.
  await page.locator('#detailsBtn').click();
  await page.locator('#modalSubmit').focus();await page.keyboard.press('Tab');
  check('Modal focus stays inside',await page.locator('#modalCloseBtn').evaluate(e=>e===document.activeElement));
  await page.keyboard.press('Escape');
  // Finish every pending task, without a blocking celebration.
  while(await page.locator('#dailyList input,#tempList input').count())await page.locator('#dailyList input,#tempList input').first().click();
  check('Completion feedback is non-blocking',(await page.locator('#overviewTitle').innerText()).includes('都完成'));
  await page.locator('#clearBtn').click();await page.locator('#confirmOkBtn').click();
  check('Reset restores daily and clears completed temporary',await page.locator('#dailyList .task-item').count()>0 && await page.locator('#tempList .task-item').count()===0);
  // Long titles, notes and unbroken URLs must fit all tested widths.
  await page.locator('#taskInput').fill('超长任务内容'.repeat(25));await page.locator('#addBtn').click();
  for(const width of [1440,1024,768,390,320]){
    await page.setViewportSize({width,height:900});
    check('No horizontal overflow at '+width,await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  await page.emulateMedia({reducedMotion:'reduce'});
  check('Reduced motion respected',await page.locator('.fill').evaluate(e=>getComputedStyle(e).transitionDuration)==='0s');
  // Exercise the phone layout, including a long title and modal actions.
  await page.setViewportSize({width:390,height:844});
  await page.locator('#taskInput').fill('手机端新增任务');await page.locator('#addBtn').click();
  await page.locator('#planPanelBtn').click();
  check('Phone plan opens on demand',await page.locator('#planPanel').isVisible());
  await page.locator('#planPanelBtn').click();
  const phoneRow=page.locator('.task-item').filter({hasText:'手机端新增任务'});
  await phoneRow.locator('.edit-btn').click();await page.locator('#modalInput3').fill('手机端备注');await page.locator('#modalSubmit').click();
  check('Phone create and edit',await phoneRow.locator('.task-section-note').innerText()==='手机端备注');
  await phoneRow.locator('.delete-btn').click();await page.locator('#undoBtn').click();
  check('Phone undo',await phoneRow.count()===1);
  await page.locator('[data-new-task="temporary"]').click();
  check('Phone column add is reachable',await page.locator('#modalType').inputValue()==='temporary');
  await page.locator('#modalCancel').click();
  await page.evaluate(()=>sessionStorage.setItem('qa-data',JSON.stringify({tasks:'[]',mindsets:'[]',plan:''})));
  await page.reload();await page.locator('#dailyList .empty-state').waitFor();
  check('Empty document renders useful state',await page.locator('#clearBtn').isDisabled());
  await page.locator('[data-add-type="temporary"]').click();await page.locator('#taskInput').fill('从空状态添加');await page.keyboard.press('Enter');
  check('Empty-state action selects category',await page.locator('#tempList .task-item').count()===1);
  // Existing login layout, with no authentication requests.
  await page.evaluate(()=>showLogin());
  check('Login shields app keyboard targets',await page.locator('.container').evaluate(e=>e.inert));
  await page.screenshot({path:'temp/login-phone.png'});
  await page.evaluate(()=>hideLogin());
  check('No page or console errors',errors.length===0);
  // Clean showcase fixture for screenshots, isolated to this test context.
  await page.evaluate(()=>sessionStorage.removeItem('qa-data'));await page.reload();
  await page.locator('#dailyList .task-item').first().waitFor();
  await page.setViewportSize({width:1440,height:900});
  await page.emulateMedia({reducedMotion:'no-preference'});
  const completion = await page.evaluate(() => {
    const row=document.querySelector('#dailyList [data-id="a"]');
    const checkbox=row.querySelector('input');
    const original=row.getBoundingClientRect();
    const matches=(a,b)=>['left','top','width','height'].every(key=>Math.abs(a[key]-b[key])<1);
    const seek=(card,time)=>{
      const animation=card.getAnimations().find(item=>item.effect.getTiming().fill==='both');
      animation.pause();
      animation.currentTime=time;
      return animation;
    };
    checkbox.click();
    const layer=document.querySelector('.task-flight-layer');
    const completed=document.querySelector('#dailyCompletedList [data-id="a"]');
    const focused=document.activeElement.getAttribute('data-toggle');
    const duration=seek(row,0).effect.getTiming().duration;
    const startsAtOriginal=matches(row.getBoundingClientRect(),original);
    seek(row,duration/4);
    const halfway=row.getBoundingClientRect();
    const folded=completed.getClientRects().length===0 && !completed.closest('ul').previousElementSibling.matches('[aria-expanded="true"]');
    document.querySelector('#undoBtn').click();
    seek(row,0);
    const resumesFromCurrentFrame=matches(row.getBoundingClientRect(),halfway);
    const restored=document.querySelector('#dailyList [data-id="a"]');
    seek(row,duration);
    const landsAtRealRow=matches(row.getBoundingClientRect(),restored.getBoundingClientRect());
    seek(restored,duration);
    const singleCardAtHandoff=getComputedStyle(row).visibility==='hidden' && getComputedStyle(restored).opacity==='1';
    document.querySelectorAll('.task-flight-layer .task-card').forEach(card=>card.getAnimations().forEach(animation=>animation.finish()));
    return {startsAtOriginal,folded,resumesFromCurrentFrame,landsAtRealRow,singleCardAtHandoff,focused,duration,inert:layer.inert};
  });
  check('Completion reuses the source card while the completed group stays folded',completion.startsAtOriginal && completion.folded && completion.inert);
  check('Keyboard completion preserves next-row focus and uses the shorter duration',completion.focused==='b' && completion.duration===175);
  check('Undo during completion picks up the current frame and lands at the restored row',completion.resumesFromCurrentFrame && completion.landsAtRealRow);
  check('The animation hands off to a single visible card on its final frame',completion.singleCardAtHandoff);
  await page.waitForFunction(()=>!document.querySelector('.task-flight-layer'));
  check('After animation the restored controls paint normally',await page.locator('#dailyList [data-id="a"]').evaluate(row=>getComputedStyle(row).opacity==='1'));

  const rapid=await page.evaluate(() => {
    const first=document.querySelector('#dailyList [data-id="a"]');
    const second=document.querySelector('#dailyList [data-id="b"]');
    first.querySelector('input').click();
    const next=document.querySelector('#dailyList [data-id="b"] input');
    const box=next.getBoundingClientRect();
    const hitTarget=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)===next;
    next.click();
    const firstContinues=first.isConnected && first.closest('.task-flight-layer')!==null;
    document.querySelector('#dailyCompletedSection .completed-toggle').click();
    const carriesIntoOpenList=first.isConnected && first.closest('.task-flight-layer')!==null;
    const ids=[...document.querySelectorAll('#dailyCompletedList .task-item')].map(row=>row.dataset.id).join(',');
    return {hitTarget,firstContinues,carriesIntoOpenList,ids,secondReused:second.closest('.task-flight-layer')!==null};
  });
  check('Rapid completion keeps native hit targets and carries both tasks into the right list',rapid.hitTarget && rapid.firstContinues && rapid.carriesIntoOpenList && rapid.ids==='a,b,f' && rapid.secondReused);
  await page.waitForFunction(()=>!document.querySelector('.task-flight-layer'));
  await page.locator('#dailyCompletedList [data-id="a"] input').press('Space');
  await page.setViewportSize({width:390,height:844});
  await page.waitForFunction(()=>!document.querySelector('.task-flight-layer'));
  check('Resizing settles the list without animating the responsive change',await page.locator('.task-flight-layer').count()===0 && await page.locator('#dailyList [data-id="a"]').count()===1);
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});
  check('Reduced-motion completion only animates opacity for 150ms',await page.evaluate(() => {
    document.querySelector('#dailyList [data-id="a"] input').click();
    const animations=document.querySelector('.task-flight-layer .task-card')?.getAnimations() || [];
    return animations.some(({effect})=>effect.getTiming().duration===150 && effect.getKeyframes().every(frame=>!frame.transform));
  }));
  await page.waitForFunction(()=>!document.querySelector('.task-flight-layer'));
  check('Completion animation introduces no page or console errors',errors.length===0);

  await page.setViewportSize({width:1440,height:1200});
  await page.emulateMedia({colorScheme:'light',reducedMotion:'no-preference'});
  const mutations = await page.evaluate(() => {
    const title = '连续动画回归任务';
    const input = document.querySelector('#taskInput');
    const visual = () => [...document.querySelectorAll('.task-flight-layer .task-card')].find(card=>card.textContent.includes(title));
    const row = () => [...document.querySelectorAll('#dailyList .task-item')].find(card=>card.textContent.includes(title));
    input.value = title;
    document.querySelector('#addBtn').click();
    const entering = visual();
    const added = Boolean(row()) && Boolean(entering?.getAnimations().length);
    row().querySelector('.delete-btn').click();
    const exits = !row() && visual() === entering;
    document.querySelector('#undoBtn').click();
    return {added, exits, restored: Boolean(row()) && visual() === entering};
  });
  check('Add, immediate delete and undo share the moving card without losing the task',mutations.added && mutations.exits && mutations.restored);
  await page.waitForFunction(()=>!document.querySelector('.task-flight-layer'));
  const completedToggle=page.locator('#dailyCompletedSection .completed-toggle');
  await completedToggle.scrollIntoViewIfNeeded();
  if (await completedToggle.getAttribute('aria-expanded')==='true') await completedToggle.click();
  await page.waitForFunction(()=>!document.querySelector('.task-flight-layer'));
  check('The completed region reverses an in-flight disclosure without changing its ARIA state incorrectly',await page.evaluate(() => {
    const toggle=document.querySelector('#dailyCompletedSection .completed-toggle');
    toggle.click();
    const expanded=toggle.getAttribute('aria-expanded')==='true' && Boolean(document.querySelector('.task-flight-layer'));
    toggle.click();
    return expanded && toggle.getAttribute('aria-expanded')==='false' && !document.querySelector('#dailyCompletedList').getClientRects().length;
  }));

  check('A single stretch marker follows rapid category changes',await page.evaluate(() => {
    const [daily,temp]=document.querySelectorAll('.type-btn');
    temp.click();
    const marker=document.querySelector('.selection-marker');
    const animation=marker?.getAnimations()[0];
    if (!animation) return false;
    animation.pause();
    animation.currentTime=animation.effect.getTiming().duration/2;
    const stretches=marker.getBoundingClientRect().width>temp.getBoundingClientRect().width;
    daily.click();
    return stretches && document.querySelectorAll('.selection-marker').length===1 && daily.getAttribute('aria-pressed')==='true';
  }));
  check('Auxiliary panel switching moves focus and preserves the previous draft',await page.evaluate(() => {
    document.querySelector('#planPanelBtn').click();
    const plan=document.querySelector('#planText');
    const draft=plan.value;
    document.querySelector('#mindsetPanelBtn').click();
    const focused=document.activeElement.closest('#mindsetPanel')!==null;
    document.querySelector('#planPanelBtn').click();
    return focused && !document.querySelector('#planPanel').hidden && plan.value===draft;
  }));
  await page.click('#planPanelBtn');
  await page.waitForFunction(()=>!document.querySelector('.section-motion-copy'));

  check('Edit reverses immediately and releases focus even while its visual shell exits',await page.evaluate(() => {
    const edit=document.querySelector('#dailyList .edit-btn');
    edit.click();
    const focused=document.activeElement.id==='modalInput1';
    document.querySelector('#modalCloseBtn').click();
    const exits=document.querySelector('#addTaskModal').style.display==='none' && document.activeElement===edit && document.querySelector('.dialog-motion-copy')?.inert;
    edit.click();
    const reopened=document.querySelector('#addTaskModal .modal-box').getAnimations().length>0;
    document.querySelector('#modalCloseBtn').click();
    return focused && exits && reopened && document.querySelectorAll('#modalInput1').length===1;
  }));
  check('Confirmation can be cancelled immediately and restores the triggering button',await page.evaluate(() => {
    const trigger=document.querySelector('#clearBtn');
    trigger.click();
    const opened=document.activeElement.id==='confirmCancelBtn' && document.querySelector('#confirmOverlay .confirm-box').getAnimations().length>0;
    document.querySelector('#confirmCancelBtn').click();
    return opened && document.activeElement===trigger && document.querySelector('#confirmOverlay').style.display==='none';
  }));
  check('Continuity interactions introduce no page or console errors',errors.length===0);

  await page.evaluate(()=>sessionStorage.removeItem('qa-data'));await page.reload();
  await page.locator('#dailyList .task-item').first().waitFor();
  for(const width of [1440,768,390]){
    await page.setViewportSize({width,height:1000});await page.screenshot({path:'temp/after-'+width+'.png',fullPage:true});
  }
  console.log(JSON.stringify({passed:results.length,checks:results,errors},null,2));
 } finally {await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
