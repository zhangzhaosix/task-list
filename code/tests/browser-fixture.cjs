// Local-only Firebase fixture: all non-local requests are fulfilled without network access.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const http = require('http');
const seed = {tasks: JSON.stringify([
{id:'a',text:'阅读 20 分钟，记录一个有用的想法',type:'daily',done:false,note:'专注读完一个章节'},
{id:'b',text:'整理今天的工作重点',type:'daily',done:false,url:'https://example.com/notes'},
{id:'c',text:'散步或运动 30 分钟',type:'daily',done:false},
{id:'d',text:'回复合作方的方案反馈',type:'temporary',done:false,note:'确认下周的交付时间'},
{id:'e',text:'预约周末的体检',type:'temporary',done:false},
{id:'f',text:'喝一杯水',type:'daily',done:true}]),mindsets:JSON.stringify([{id:'m',text:'先完成，再完善'},{id:'n',text:'把注意力放在可以改变的事情上'}]),plan:'这个月\n坚持阅读与运动，留出思考的时间。\n\n下一步\n每周日回顾一次，把大目标拆成小行动。'};
const stub = `(() => {
let data=JSON.parse(sessionStorage.getItem('qa-data')||${JSON.stringify(JSON.stringify(seed))});
let listener, errorListener;
const deferServer = false;
let failWrite=false,nextWriteGate=null,releaseWrite=null;
const snap=()=>({exists:true,metadata:{fromCache:false,hasPendingWrites:false},data:()=>structuredClone(data)});
const emitServer=()=>listener?.(snap());
const ref={onSnapshot(options,cb,onError){listener=cb;errorListener=onError;setTimeout(()=>{cb({exists:false,metadata:{fromCache:true,hasPendingWrites:false}});if(!deferServer)emitServer();},0);return ()=>{};}};
const db={settings(){},collection:()=>({doc:()=>ref}),async runTransaction(cb){
 if(failWrite)throw Object.assign(new Error('simulated-offline'),{code:'unavailable'});
 const gate=nextWriteGate;nextWriteGate=null;
 for(let attempt=0;attempt<3;attempt++){
  const observed=JSON.stringify(data),writes=[];
  await cb({get:async()=>snap(),set:(r,p)=>writes.push(p)});
  if(gate)await gate;
  if(observed!==JSON.stringify(data))continue;
  for(const p of writes)Object.assign(data,p);
  sessionStorage.setItem('qa-data',JSON.stringify(data));setTimeout(emitServer,0);return;
 }
 throw Object.assign(new Error('transaction-retry'),{code:'aborted'});
}};
window.__syncTest={
 emitServer,
 holdNextWrite(){nextWriteGate=new Promise(resolve=>{releaseWrite=resolve;});},
 releaseWrite(){releaseWrite?.();},
 failReads(){errorListener?.(Object.assign(new Error('simulated-read-error'),{code:'unavailable'}));},
 cacheMissing(){listener?.({exists:false,metadata:{fromCache:true,hasPendingWrites:false}});},
 offline(){window.dispatchEvent(new Event('offline'));this.cacheMissing();},
 online(){window.dispatchEvent(new Event('online'));},
 failWrites(value){failWrite=value;},
 remote(p){Object.assign(data,p);sessionStorage.setItem('qa-data',JSON.stringify(data));emitServer();}
};
const auth={onAuthStateChanged(cb){setTimeout(()=>cb({uid:'local-qa',email:'local@example.test'}),0);},signOut:async()=>{}};
window.firebase={initializeApp(){},auth:()=>auth,firestore:Object.assign(()=>db,{FieldValue:{serverTimestamp:()=>0}})};
})();`;
async function start(options={}){
const server=http.createServer((req,res)=>{if(req.url==='/assets/fonts/SourceHanSansSC-VF.woff2'){res.setHeader('Content-Type','font/woff2');res.end(fs.readFileSync(path.join(__dirname,'../assets/fonts/SourceHanSansSC-VF.woff2')));return;}res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fs.readFileSync(path.join(__dirname,'../index.html')));});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
try { browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? {executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE} : {})}); } catch(error) { server.close();throw error; }
const page=await browser.newPage({viewport:{width:1440,height:1000}});
const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
await page.route('**/*',route=>{const url=route.request().url();if(url.includes('firebase-app-compat'))return route.fulfill({contentType:'text/javascript',body:stub.replace('const deferServer = false;', 'const deferServer = '+Boolean(options.deferServer)+';')});if(!url.startsWith('http://127.0.0.1'))return route.fulfill({body:''});return route.continue();});
await page.goto('http://127.0.0.1:'+server.address().port);if(!options.deferServer)await page.locator('#dailyList .task-item').first().waitFor();
await page.evaluate(() => document.fonts.ready);
return {page,browser,server,errors};
}
module.exports={start,stub};
