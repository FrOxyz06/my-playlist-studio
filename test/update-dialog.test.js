import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), __dirname = import.meta.dirname;
const {test}=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {createUpdateDialog}=require('../desktop/update-dialog.cjs');
function owner(){const owner=new EventEmitter();owner.isDestroyed=()=>false;owner.webContents=new EventEmitter();owner.messages=[];owner.webContents.send=(channel,value)=>owner.messages.push({channel,value});return owner;}
test('custom update prompt requires the current identifier and an explicit response',async()=>{
 const target=owner(),dialog=createUpdateDialog(),promise=dialog.showMessageBox(target,{title:'Update ready',message:'Restart?',buttons:['Restart','Later']});
 const prompt=target.messages[0].value;assert.equal(target.messages[0].channel,'updates:prompt');assert.equal(prompt.title,'Update ready');
 assert.equal(dialog.respond('wrong',0),false);assert.equal(dialog.respond(prompt.id,99),false);assert.equal(dialog.respond(prompt.id,0),true);assert.deepEqual(await promise,{response:0});assert.equal(dialog.respond(prompt.id,0),false);
 assert.equal(target.listenerCount('closed'),0);assert.equal(target.webContents.listenerCount('did-start-navigation'),0);
});
test('closing the window or navigating dismisses the prompt without approving installation',async()=>{
 for(const action of ['closed','navigation']){const target=owner(),dialog=createUpdateDialog(),promise=dialog.showMessageBox(target,{title:'Update ready',buttons:['Restart','Later']});if(action==='closed')target.emit('closed');else target.webContents.emit('did-start-navigation',{},'http://localhost',false,true);assert.deepEqual(await promise,{response:1});}
});
test('timed out dialogs are dismissed and stale replies cannot approve an update',async()=>{
 const target=owner(),dialog=createUpdateDialog({timeoutMs:5}),promise=dialog.showMessageBox(target,{title:'Update ready',buttons:['Restart','Later']}),id=target.messages[0].value.id;
 await new Promise(resolve=>setTimeout(resolve,15));assert.deepEqual(await promise,{response:1});assert.equal(target.messages[1].value.dismiss,true);assert.equal(dialog.respond(id,0),false);
});
