const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(process.env.SYNC_TEST_HTML || path.join(__dirname, '..', 'index.html'), 'utf8');
const start = html.indexOf('  // ===== Firestore');
const source = html.slice(start, html.indexOf('  function render() {', start));
const sample = () => ({ tasks: JSON.stringify([{ id: 'old', text: '原有任务', type: 'daily', done: false }]), plan: '原有长期规划', mindsets: JSON.stringify([{ id: 'm', text: '原有思维模式' }]) });
const clone = value => JSON.parse(JSON.stringify(value));
const tick = () => new Promise(resolve => setImmediate(resolve));
const storage = () => { const map = new Map(); return { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, String(value)), removeItem: key => map.delete(key) }; };

function fakeClock() {
  let now = 0, sequence = 0; const timers = new Map();
  return {
    setTimeout(callback, delay) { const id = ++sequence; timers.set(id, { callback, at: now + delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    async advance(ms) {
      const end = now + ms;
      for (let count = 0; count < 100; count++) {
        const next = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        now = next[1].at; timers.delete(next[0]); next[1].callback(); await tick();
      }
      now = end;
    }
  };
}

function harness({ shared = { data: sample(), writes: [], fail: false }, local = storage(), client = 'client-a' } = {}) {
  const elements = new Map(), events = {}, clock = fakeClock();
  const element = id => {
    if (!elements.has(id)) elements.set(id, { value: '', textContent: '', style: {}, disabled: false });
    return elements.get(id);
  };
  let listener, errorListener;
  const snap = (data, metadata = { fromCache: false, hasPendingWrites: false }) => ({ exists: data !== null, metadata, data: () => clone(data) });
  const ref = {
    onSnapshot(options, callback, onError) { listener = typeof options === 'function' ? options : callback; errorListener = typeof options === 'function' ? callback : onError; return () => {}; },
    async set(payload) { shared.writes.push(clone(payload)); shared.data = Object.assign(shared.data || {}, clone(payload)); }
  };
  const ctx = vm.createContext({
    console, TextEncoder, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, Blob, URL,
    localStorage: local, sessionStorage: { getItem: () => client, setItem() {} },
    window: { addEventListener: (name, callback) => { events[name] = callback; } },
    document: { getElementById: element, querySelectorAll: () => [], activeElement: null },
    firebase: { firestore: { FieldValue: { serverTimestamp: () => 123 } } },
    db: {
      collection: () => ({ doc: () => ref }),
      async runTransaction(callback) {
        if (shared.fail) throw Object.assign(new Error('offline'), {code:'unavailable'});
        const gate = shared.nextGate || shared.gate; delete shared.nextGate;
        for (let attempt = 0; attempt < 3; attempt++) {
          const observed = JSON.stringify(shared.data), writes = [];
          await callback({ get: async () => snap(shared.data), set: (reference, payload) => writes.push(clone(payload)) });
          if (gate) await gate;
          if (observed !== JSON.stringify(shared.data)) continue;
          for (const payload of writes) { shared.writes.push(payload); shared.data = Object.assign(shared.data || {}, payload); }
          return;
        }
        throw Object.assign(new Error('transaction-retry'), {code:'aborted'});
      }
    },
    escapeHtml: text => String(text).replace(/[<>&"]/g, '_'),
    autoResize() {}, updatePlanWordCount() {},
    showConfirmDialog: async () => false
  });
  vm.runInContext("let user={uid:'owner',email:'owner@example.test'},syncSession=1,firestoreReady=false,firestoreSaveQueue=Promise.resolve(),latestBackup=null,unsubFirestore=null,tasks=[],mindsets=[],planText=document.getElementById('planText'),planHint=document.getElementById('planHint'),isPlanComposing=false; function render(){} function renderMindsets(){}", ctx);
  vm.runInContext(source, ctx);
  const evaluate = code => vm.runInContext(code, ctx);
  ctx.subscribeFirestore();
  return {
    ctx, shared, local, elements, events, evaluate, advance: clock.advance,
    emit: (data = shared.data, metadata) => listener(snap(data, metadata)),
    captureListener: () => listener,
    error: (code = 'permission-denied') => errorListener(Object.assign(new Error(code), {code})),
    set: data => { ctx.desired = clone(data); evaluate('tasks=JSON.parse(desired.tasks);mindsets=JSON.parse(desired.mindsets);planText.value=desired.plan;'); },
    state: () => JSON.parse(evaluate('JSON.stringify({tasks,mindsets,plan:planText.value,ready:firestoreReady})')),
    save: fields => ctx.saveToFirestore(fields),
    status: () => element('syncStatus').textContent
  };
}

async function main() {
  let passed = 0;
  const test = async (name, action) => { await action(); passed++; console.log('PASS ' + name); };

  await test('空缓存不会创建空文档，随后服务端原文仍完整', async () => {
    const h = harness(); h.emit(null, { fromCache: true, hasPendingWrites: false }); await tick(); await tick();
    assert.equal(h.shared.writes.length, 0); assert.equal(h.state().ready, false);
    h.emit(); assert.equal(h.state().tasks.length, 1); assert.equal(h.state().plan, sample().plan);
  });
  await test('确认不存在的云端文档也不会自动初始化或迁移', async () => {
    const h = harness({ shared: { data: null, writes: [] } });
    h.local.setItem('daily_tasks', sample().tasks); h.emit(); await tick();
    assert.equal(h.shared.writes.length, 0); assert.equal(h.local.getItem('daily_tasks'), sample().tasks);
    assert(h.ctx.recoveryChoices().some(choice => choice.label === '旧版本地数据'));
    h.set({ tasks: sample().tasks, plan: '', mindsets: '[]' }); assert.equal(await h.save(['tasks']), true);
    assert.equal(h.shared.data.plan, ''); assert.equal(h.shared.data.mindsets, '[]');
  });
  await test('断网空缓存不改变已有内容且阻止写入，重连后只读取服务端', async () => {
    const h = harness(); h.emit(); const before = h.state();
    h.emit(null, { fromCache: true, hasPendingWrites: false });
    assert.deepEqual(h.state().tasks, before.tasks); assert.equal(h.state().plan, before.plan);
    assert.equal(await h.save(), false); assert.equal(h.shared.writes.length, 0);
    h.events.online(); assert.equal(h.state().ready, false); h.emit(); assert.equal(h.state().ready, true);
    assert.equal(h.shared.writes.length, 0);
  });
  await test('读取失败或格式异常保留内容，并关闭写入', async () => {
    const h = harness(); h.emit(); h.error(); assert.equal(h.state().plan, sample().plan);
    assert.equal(await h.save(), false); h.emit({ ...sample(), tasks: '{}' });
    assert.equal(h.state().tasks.length, 1); assert.equal(await h.save(), false); assert.equal(h.shared.writes.length, 0);
  });
  await test('聚焦但未编辑的规划仍正确接收首次云端内容', async () => {
    const h = harness(); h.ctx.document.activeElement = h.elements.get('planText'); h.emit();
    assert.equal(h.state().plan, sample().plan); assert.equal(h.shared.writes.length, 0);
  });
  await test('每次覆盖先保留旧版本，清空后新增也找得到原数据', async () => {
    const h = harness(); h.emit(); const original = sample();
    h.set({ tasks: '[]', plan: '', mindsets: '[]' }); assert.equal(await h.save(), true);
    assert.equal(h.shared.data.backup.plan, original.plan);
    const newData = { tasks: JSON.stringify([{ id: 'new', text: '新任务', type: 'daily', done: false }]), plan: '', mindsets: '[]' };
    h.set(newData); assert.equal(await h.save(['tasks']), true);
    assert(h.shared.data.recoveryHistory.some(item => item.plan === original.plan));
    assert(h.ctx.recoveryChoices().some(choice => choice.data.plan === original.plan));
  });
  await test('快速连续保存与中途旧快照不会丢掉后一次修改', async () => {
    const h = harness(); h.emit(); let unlock;
    h.shared.gate = new Promise(resolve => { unlock = resolve; });
    const one = sample(); one.tasks = JSON.stringify([...JSON.parse(one.tasks), { id: 'a', text: '新增甲', type: 'daily', done: false }]);
    h.set(one); const first = h.save(['tasks']);
    const two = clone(one); two.tasks = JSON.stringify([...JSON.parse(two.tasks), { id: 'b', text: '新增乙', type: 'daily', done: false }]);
    h.set(two); const second = h.save(['tasks']); h.emit(sample()); assert.equal(h.state().tasks.length, 3);
    unlock(); assert.deepEqual(await Promise.all([first, second]), [true, true]);
    assert.equal(JSON.parse(h.shared.data.tasks).length, 3);
  });
  await test('两个页面同时编辑时旧页面拒绝覆盖新页面，草稿仍在', async () => {
    const shared = { data: sample(), writes: [] }, local = storage();
    const a = harness({ shared, local, client: 'a' }), b = harness({ shared, local, client: 'b' }); a.emit(); b.emit();
    const nextA = sample(); nextA.tasks = JSON.stringify([{ id: 'a', text: '页面甲', type: 'daily', done: false }]);
    a.set(nextA); assert.equal(await a.save(['tasks']), true);
    const nextB = sample(); nextB.tasks = JSON.stringify([{ id: 'b', text: '页面乙', type: 'daily', done: false }]);
    b.set(nextB); assert.equal(await b.save(['tasks']), false); assert.equal(shared.data.tasks, nextA.tasks);
    assert.match(b.status(), /停止覆盖/); assert(b.ctx.recoveryChoices().some(choice => choice.data.tasks === nextB.tasks));
  });
  await test('规划编辑期间的远程更新不会覆盖本地输入，也不会被旧输入反盖', async () => {
    const h = harness(); h.emit(); h.evaluate('planDirty=true;planBase=serverData.plan;planText.value="本地输入";');
    h.shared.data.plan = '另一页面的新规划'; h.emit(); assert.equal(h.state().plan, '本地输入');
    assert.equal(await h.save(['plan']), false); assert.equal(h.shared.data.plan, '另一页面的新规划');
  });
  await test('本地当前快照会记录合法空状态，历史中仍保留删除前内容', async () => {
    const h=harness();h.emit();h.set({tasks:'[]',plan:'',mindsets:'[]'});await h.save();
    assert.deepEqual(JSON.parse(JSON.stringify(h.ctx.localSnapshot())),{tasks:'[]',plan:'',mindsets:'[]'});
    assert(h.ctx.recoveryChoices().some(choice=>choice.data.plan===sample().plan));
  });
  await test('普通实时更新不会把尚在编辑的规划当成重连草稿自动提交', async () => {
    const h=harness();h.emit();const desired=sample();desired.plan='仍在输入，不应提前提交';h.set(desired);
    h.evaluate('planDirty=true;planBase=serverData.plan;');h.ctx.rememberDraft(desired,['plan']);
    h.shared.data.tasks=JSON.stringify([{id:'remote',text:'另一页面任务',type:'daily',done:false}]);h.emit();await tick();
    assert.equal(h.shared.writes.length,0);assert.equal(h.state().plan,desired.plan);
  });
  await test('浏览器仍报告在线时，Firestore 失联也会保留并自动补交规划草稿', async () => {
    const h=harness();h.emit();const desired=sample();desired.plan='等待重连的规划';h.set(desired);
    h.evaluate('planDirty=true;planBase=serverData.plan;');h.ctx.rememberDraft(desired,['plan']);
    h.emit(null,{fromCache:true,hasPendingWrites:false});assert.equal(await h.save(['plan']),false);
    h.emit();await tick();assert.equal(h.shared.data.plan,desired.plan);
  });
  await test('重连时不打断中文组合输入，输入确认后再安全补交', async () => {
    const h=harness();h.emit();const desired=sample();desired.plan='中文编辑中';h.set(desired);
    h.evaluate('planDirty=true;planBase=serverData.plan;isPlanComposing=true;');h.ctx.rememberDraft(desired,['plan']);
    h.emit(null,{fromCache:true,hasPendingWrites:false});h.emit();await tick();assert.equal(h.shared.writes.length,0);
    assert.equal(h.state().plan,desired.plan);h.evaluate('isPlanComposing=false;');h.ctx.resumePendingDraft();await tick();
    assert.equal(h.shared.data.plan,desired.plan);
  });
  await test('已建立连接再次失联也有读取超时与重试，不只保护首次加载', async () => {
    const h=harness();h.emit();h.emit(null,{fromCache:true,hasPendingWrites:false});await h.advance(10000);
    assert.match(h.status(),/请求超时/);assert.equal(h.state().tasks.length,1);assert.equal(h.shared.writes.length,0);
    await h.advance(1000);h.emit();assert.equal(h.state().ready,true);
  });
  await test('网络恢复后只对未变化的服务端版本自动补交草稿', async () => {
    const h = harness(); h.emit(); const desired = sample(); desired.plan = '尚未同步的新规划'; h.set(desired); h.shared.fail = true;
    assert.equal(await h.save(['plan']), false); assert.equal(h.shared.writes.length, 0);
    h.shared.fail = false; h.emit(); await tick();
    assert.equal(h.shared.data.plan, desired.plan); assert.match(h.status(), /已保存/);
    assert(!h.ctx.recoveryChoices().some(choice => choice.label === '本地未同步草稿'));
  });
  await test('失败后刷新，同一页面仍能自动恢复安全的待同步修改', async () => {
    const h = harness(); h.emit(); const desired = sample(); desired.plan = '刷新前草稿'; h.set(desired); h.shared.fail = true;
    assert.equal(await h.save(['plan']), false);
    h.shared.fail = false;
    const reload = harness({ shared: h.shared, local: h.local }); reload.emit(); await tick();
    assert.equal(h.shared.data.plan, desired.plan); assert.match(reload.status(), /已保存/);
  });
  await test('自动恢复遇到其他页面新数据时不写入，保留双方版本', async () => {
    const h = harness(); h.emit(); const desired = sample(); desired.plan = '我的未同步规划'; h.set(desired); h.shared.fail = true;
    await h.save(['plan']); h.shared.fail = false; h.shared.data.plan = '另一页面新规划'; h.emit(); await tick();
    assert.equal(h.shared.writes.length, 0); assert.equal(h.shared.data.plan, '另一页面新规划');
    assert(h.ctx.recoveryChoices().some(choice => choice.data.plan === desired.plan));
    assert.match(h.status(), /云端已有新版本/); assert.equal(h.ctx.localSnapshot().plan,'另一页面新规划');
  });
  await test('请求超时后旧请求失效，重试不会静默覆盖新版本', async () => {
    const h = harness(); h.emit(); let unlock;
    h.shared.gate = new Promise(resolve => { unlock = resolve; });
    const desired = sample(); desired.plan = '超时前规划'; h.set(desired);
    const saving = h.save(['plan']); await tick(); await h.advance(12000); assert.equal(await saving, false);
    assert.match(h.status(), /自动重试/);
    // The old request was already sent. Let it finish; its late result must not unlock or change the UI.
    unlock(); await tick(); delete h.shared.gate;
    h.emit(); await tick();
    assert.equal(h.shared.data.plan, desired.plan); assert.equal(h.shared.writes.length, 1);
    assert.match(h.status(), /已保存/);
  });
  await test('旧超时请求晚于新重试返回，也不能盖掉最新连续输入', async () => {
    const h = harness(); h.emit(); let release;
    h.shared.nextGate = new Promise(resolve => { release = resolve; });
    const first = sample(); first.plan = '第一次输入'; h.set(first); const a=h.save(['plan']); await tick();
    const last = sample(); last.plan = '后一次输入'; h.set(last); const b=h.save(['plan']);
    await h.advance(12000); await Promise.all([a,b]);
    h.emit(); await tick(); assert.equal(h.shared.data.plan, last.plan);
    release(); await tick(); assert.equal(h.shared.data.plan, last.plan); assert.equal(h.shared.writes.length, 1);
  });
  await test('读取超时会重新订阅，成功读取前不写入或清空', async () => {
    const h = harness(); h.set(sample());
    h.emit(null, {fromCache:true,hasPendingWrites:false}); await h.advance(10000);
    assert.match(h.status(), /请求超时/); await h.advance(1000);
    assert.equal(h.state().tasks.length, 1); assert.equal(h.shared.writes.length, 0);
    h.emit(); assert.equal(h.state().ready, true); assert.equal(h.state().plan, sample().plan);
  });
  await test('旧订阅迟到的空结果不能覆盖新连接已确认的数据', async () => {
    const h=harness();h.emit();const oldListener=h.captureListener();h.ctx.subscribeFirestore();h.emit();
    oldListener({exists:false,metadata:{fromCache:false,hasPendingWrites:false}});
    assert.equal(h.state().tasks.length,1);assert.equal(h.state().ready,true);assert.equal(h.shared.writes.length,0);
  });
  await test('损坏的本地备份元数据不会阻断正常数据读取', async () => {
    const h=harness();h.local.setItem('tasklist_recovery_owner',JSON.stringify({history:[null],drafts:{bad:null}}));
    h.shared.data.backup={...sample(),backedUpAt:{toMillis:'invalid'}};h.emit();
    assert.equal(h.state().ready,true);assert.equal(h.state().tasks.length,1);assert(h.ctx.recoveryChoices().length>0);
  });
  await test('恢复跳过空白与损坏版本，保留仅有长期规划的备份', async () => {
    const h = harness();
    const empty = { tasks: ' [ ] ', plan: '  ', mindsets: '[]' };
    const planOnly = { ...empty, plan: '仅有长期规划', backedUpAt: 123 };
    h.local.setItem('tasklist_recovery_owner', JSON.stringify({
      history: [empty, { ...planOnly, tasks: '{}' }, planOnly, { ...planOnly, backedUpAt: 456 }]
    }));
    h.emit(null);
    const choices = h.ctx.recoveryChoices();
    assert.equal(choices.length, 1);
    assert.equal(choices[0].data.backedUpAt, 123);
    assert.equal(h.state().plan, planOnly.plan);
    assert.equal(h.ctx.canEditData(), false);
    assert.equal(h.shared.writes.length, 0);
  });
  await test('暂时性订阅错误自动重试，权限拒绝不无限重试', async () => {
    const h = harness(); h.emit(); h.error('unavailable'); await h.advance(1000); h.emit();
    assert.equal(h.state().ready, true); h.error('permission-denied'); await h.advance(60000);
    assert.equal(h.state().ready, false); assert.match(h.status(), /读取被拒绝/);
  });
  await test('补交仅修改草稿涉及的部分，其他页面更新的任务保持完整', async () => {
    const h = harness(); h.emit(); const desired = sample(); desired.plan = '我的规划'; h.set(desired); h.shared.fail=true;
    await h.save(['plan']); h.shared.fail=false;
    h.shared.data.tasks = JSON.stringify([{id:'remote',text:'远程新增任务',type:'daily',done:false}]); h.emit(); await tick();
    assert.equal(h.shared.data.plan, desired.plan); assert.equal(JSON.parse(h.shared.data.tasks)[0].id, 'remote');
  });
  await test('没有可信编辑基线的旧草稿只能手动恢复，不能自动覆盖', async () => {
    const h = harness(); const localKey='tasklist_recovery_owner';
    h.local.setItem(localKey, JSON.stringify({history:[],drafts:{'client-a':{...sample(),plan:'没有基线的旧草稿',backedUpAt:1}}}));
    h.emit(); await tick(); assert.equal(h.shared.writes.length, 0); assert.equal(h.shared.data.plan, sample().plan);
  });
  await test('切换账号后取消旧队列，不向新账号写入旧账号数据', async () => {
    const h = harness(); h.emit(); h.set(sample()); const pending = h.save(['tasks']);
    h.evaluate("user={uid:'someone-else'};syncSession++;"); assert.equal(await pending, false); assert.equal(h.shared.writes.length, 0);
    assert(!h.ctx.recoveryChoices().some(choice => choice.label === '本地未同步草稿'));
    const before = h.state(); h.emit(); assert.deepEqual(h.state(), before);
  });
  await test('待确认的本地写入快照不能替代服务端结果', async () => {
    const h = harness(); h.emit(); h.emit({ tasks: '[]', plan: '', mindsets: '[]' }, { fromCache: false, hasPendingWrites: true });
    assert.equal(h.state().tasks.length, 1); assert.equal(h.state().plan, sample().plan);
  });
  await test('恢复需要确认，确认后保留恢复前版本以便再次找回', async () => {
    const h = harness(); h.emit(); const original = sample(); h.set({ ...original, plan: '后来版本' }); assert.equal(await h.save(['plan']), true);
    const before = h.shared.writes.length; await h.ctx.restoreLatestBackup(); assert.equal(h.shared.writes.length, before);
    h.ctx.showConfirmDialog = async () => true; h.elements.get('recoveryVersion') || h.ctx.document.getElementById('recoveryVersion');
    h.ctx.document.getElementById('recoveryVersion').value = '0'; await h.ctx.restoreLatestBackup();
    assert.equal(h.shared.data.plan, original.plan); assert(h.shared.data.recoveryHistory.some(version => version.plan === '后来版本'));
  });
  await test('显式恢复之后的新修改使用新基线，旧草稿仍留在历史中', async () => {
    const h=harness();h.shared.data.backup={...sample(),plan:'更早版本'};h.emit();
    const pending=sample();pending.plan='旧未同步输入';h.set(pending);h.shared.fail=true;await h.save(['plan']);
    h.shared.fail=false;h.ctx.showConfirmDialog=async()=>true;h.ctx.document.getElementById('recoveryVersion').value='1';
    await h.ctx.restoreLatestBackup();assert.equal(h.shared.data.plan,'更早版本');
    assert(h.ctx.recoveryChoices().some(choice=>choice.data.plan===pending.plan));
    const next=sample();next.plan='恢复后的新修改';h.set(next);h.shared.fail=true;await h.save(['plan']);
    h.shared.fail=false;h.emit();await tick();assert.equal(h.shared.data.plan,next.plan);
  });
  await test('恢复请求断网失败后只重试最新选择，不重放先前草稿', async () => {
    const h=harness();h.shared.data.backup={...sample(),plan:'我选择恢复的版本'};h.emit();
    const earlier=sample();earlier.plan='不再采用的旧草稿';h.set(earlier);h.shared.fail=true;await h.save(['plan']);
    h.ctx.showConfirmDialog=async()=>true;h.ctx.document.getElementById('recoveryVersion').value='1';
    await h.ctx.restoreLatestBackup();assert.equal(h.shared.data.plan,sample().plan);
    h.shared.fail=false;h.emit();await tick();assert.equal(h.shared.data.plan,'我选择恢复的版本');
    assert(h.ctx.recoveryChoices().some(choice=>choice.data.plan===earlier.plan));
  });
  await test('损坏的云端记录只能显式恢复，恢复前不会清空已有内容', async () => {
    const h = harness(); h.emit();
    h.shared.data = { ...sample(), tasks: '{}', backup: sample() }; h.emit();
    assert.equal(await h.save(), false); assert.equal(h.state().tasks.length, 1);
    h.ctx.showConfirmDialog = async () => true; h.ctx.document.getElementById('recoveryVersion').value = '0';
    await h.ctx.restoreLatestBackup(); assert.equal(h.shared.data.tasks, sample().tasks);
    assert.equal(h.state().tasks.length, 1);
  });
  await test('备份按版本去重并限制条数与字节，不无限增长', async () => {
    const h = harness(); const items = Array.from({ length: 100 }, (_, i) => ({ ...sample(), plan: '版本' + i }));
    const versions = h.ctx.historyVersions([...items, ...items], 240000); assert.equal(versions.length, 20);
    assert.equal(h.ctx.historyVersions([{ ...sample(), plan: '长'.repeat(90000) }], 240000).length, 0);
  });
  await test('本地配额耗尽仍保留内存中的草稿，网络恢复后可安全补交', async () => {
    const local=storage(); local.setItem=()=>{throw new Error('quota');};
    const h=harness({local}); h.emit(); const desired=sample(); desired.plan='内存中保留的新规划';
    h.shared.fail=true; h.set(desired); await h.save(['plan']);
    assert(h.ctx.recoveryChoices().some(choice=>choice.data.plan===desired.plan));
    h.shared.fail=false; h.emit(); await tick(); assert.equal(h.shared.data.plan,desired.plan);
  });
  await test('本地存储不可用时明确提示，不误报草稿已备份', async () => {
    const local = storage(); local.setItem = () => { throw new Error('quota'); };
    const h = harness({ local }); h.emit(); assert.match(h.status(), /本地备份失败/);
    h.shared.fail = true; h.set(sample()); assert.equal(await h.save(), false); assert.match(h.status(), /本地备份失败/);
  });
  console.log('Sync regression: ' + passed + ' scenarios passed. No real network or account access.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
