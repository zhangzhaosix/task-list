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
let listener;
const snap=()=>({exists:true,data:()=>structuredClone(data)});
const ref={onSnapshot(cb){listener=cb;setTimeout(()=>cb(snap()),0);return ()=>{};},async set(p){Object.assign(data,p);sessionStorage.setItem('qa-data',JSON.stringify(data));listener?.(snap());}};
const db={settings(){},collection:()=>({doc:()=>ref}),async runTransaction(cb){await cb({get:async()=>snap(),set:(r,p)=>{Object.assign(data,p);sessionStorage.setItem('qa-data',JSON.stringify(data));setTimeout(()=>listener?.(snap()),0);}});}};
const auth={onAuthStateChanged(cb){setTimeout(()=>cb({uid:'local-qa',email:'local@example.test'}),0);},signOut:async()=>{}};
window.firebase={initializeApp(){},auth:()=>auth,firestore:Object.assign(()=>db,{FieldValue:{serverTimestamp:()=>0}})};
})();`;
async function start(){
const server=http.createServer((req,res)=>{if(req.url==='/assets/fonts/SourceHanSansSC-VF.woff2'){res.setHeader('Content-Type','font/woff2');res.end(fs.readFileSync(path.join(__dirname,'../assets/fonts/SourceHanSansSC-VF.woff2')));return;}res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fs.readFileSync(path.join(__dirname,'../index.html')));});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? {executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE} : {})});
const page=await browser.newPage({viewport:{width:1440,height:1000}});
const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
await page.route('**/*',route=>{const url=route.request().url();if(url.includes('firebase-app-compat'))return route.fulfill({contentType:'text/javascript',body:stub});if(!url.startsWith('http://127.0.0.1'))return route.fulfill({body:''});return route.continue();});
await page.goto('http://127.0.0.1:'+server.address().port);await page.locator('#dailyList .task-item').first().waitFor();
await page.evaluate(() => document.fonts.ready);
return {page,browser,server,errors};
}
module.exports={start,stub};
