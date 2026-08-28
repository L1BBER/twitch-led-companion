const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');
const http = require('node:http');
const { isTrustedRequest, renderNextItem } = require('../public/safe-ui');
const { WebSocket } = require('ws');
let child, base;
before(async () => {
  child = spawn(process.execPath, ['scripts/demo.cjs'], {
    cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: '0' }, stdio: ['ignore','pipe','pipe'],
  });
  base = await new Promise((resolve,reject) => {
    const timeout=setTimeout(()=>reject(new Error('Server startup timed out')),10000);
    child.once('exit',code=>{clearTimeout(timeout);reject(new Error(`Server exited ${code}`));});
    child.stdout.on('data',data=>{const match=String(data).match(/http:\/\/127\.0\.0\.1:\d+/);if(match){clearTimeout(timeout);resolve(match[0]);}});
  });
});
after(async()=>{if(child && child.exitCode===null){child.kill();await once(child,'exit');}});
async function post(route, body={}) { return (await fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})).json(); }
async function state(){return (await (await fetch(base+'/api/state')).json()).state;}
test('challenge moderation lifecycle and invalid transitions',async()=>{
  await post('/api/demo/message',{user:'viewer_a',message:'!challenge play one round'});
  let s=await state();assert.equal(s.pending.length,1);assert.equal(s.pending[0].status,'PENDING');
  assert.ok(Number.isFinite(Date.parse(s.pending[0].createdAt)));
  await post('/api/approveNextPending');s=await state();assert.equal(s.pending.length,0);assert.equal(s.queue.length,1);
  await post('/api/startNext');s=await state();assert.equal(s.current.user,'viewer_a');assert.equal(s.queue.length,0);
  assert.equal((await post('/api/startNext')).error,'current_active');
  await post('/api/done');assert.equal((await state()).current,null);
  assert.equal((await post('/api/done')).error,'no_current');
});
test('links, long text and repeated submissions do not enter pending',async()=>{
  await post('/api/demo/message',{user:'viewer_b',message:'!challenge https://example.com'});
  await post('/api/demo/message',{user:'viewer_c',message:'!challenge '+ 'x'.repeat(51)});
  await post('/api/demo/message',{user:'viewer_a',message:'!challenge try another round'});
  assert.equal((await state()).pending.length,0);
});
test('reject clears cooldown and allows corrected resubmission',async()=>{
  await post('/api/demo/message',{user:'viewer_d',message:'!challenge play one round'});
  await post('/api/rejectNextPending');
  await post('/api/demo/message',{user:'viewer_d',message:'!challenge play two rounds'});
  assert.equal((await state()).pending[0].user,'viewer_d');
  await post('/api/rejectNextPending');
});
test('donation animation has priority over chat in the simulated serial path',async()=>{
  await post('/api/demo/donation');
  await post('/api/demo/message',{user:'viewer_e',message:'hi'});
  const data=await (await fetch(base+'/api/demo')).json();
  assert.equal(data.led.at(-1).command,'ALERT');
  assert.ok(data.led.every(x=>['CHAT','MOD','REJECT','ALERT','OFF'].includes(x.command)));
});
test('HTTP rejects external origins, unknown Host, non-JSON and invalid demo input',async()=>{
  assert.equal((await fetch(base+'/api/state',{headers:{Origin:'https://example.com'}})).status,403);
  const badHostStatus=await new Promise((resolve,reject)=>{
    http.get(base+'/api/state',{headers:{Host:'attacker.example'}},res=>{res.resume();resolve(res.statusCode);}).on('error',reject);
  });
  assert.equal(badHostStatus,403);
  assert.equal((await fetch(base+'/api/done',{method:'POST',body:'x'})).status,415);
  assert.equal((await fetch(base+'/api/demo/message',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"user":{},"message":"hi"}'})).status,400);
});
test('WebSocket sends initial state to a same-origin client',async()=>{
  const ws=new WebSocket(base.replace('http:','ws:'),{origin:base});
  try{const [payload]=await once(ws,'message');assert.equal(JSON.parse(payload).type,'state');}finally{ws.close();}
});
test('WebSocket refuses a foreign origin',async()=>{
  const ws=new WebSocket(base.replace('http:','ws:'),{origin:'https://example.com'});
  await new Promise((resolve,reject)=>{ws.once('open',()=>{ws.close();reject(new Error('Unexpected connection'));});ws.once('error',err=>{assert.match(err.message,/401/);resolve();});});
});
test('overlay treats viewer-supplied markup as text',()=>{
  const document={createElement:tag=>({tag})};const row={children:[],append(...nodes){this.children.push(...nodes);}};
  const payload='<img src=x onerror=alert(1)>';
  renderNextItem(document,row,{user:payload,text:payload});
  assert.equal(row.children[0].textContent,'@'+payload);
  assert.equal(row.children[1].textContent,payload);
  assert.ok(row.children.every(x=>!Object.hasOwn(x,'innerHTML')));
});
test('trusted request rule rejects cross-port origins and accepts CLI controls',()=>{
  assert.equal(isTrustedRequest({headers:{host:'localhost:3199'}},3199),true);
  assert.equal(isTrustedRequest({headers:{host:'localhost:3199',origin:'http://localhost:3200'}},3199),false);
});
