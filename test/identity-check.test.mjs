import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyIdentity} from '../scripts/verify-identity.mjs';
const answer={role:'assistant',stopReason:'stop',provider:'opencode-go',model:'deepseek-v4.1-flash',content:[{type:'text',text:'What is the name of your booth?'}]};
function turn(data={},command='cardctl get me'){
 const me={channel:'agent',role:'owner',name:'Marco',business:'Kanto Vault Collectibles',...data};
 return [{role:'assistant',content:[{type:'toolCall',name:'exec',id:'a',arguments:{command}}]},
 {role:'toolResult',toolCallId:'a',toolName:'exec',content:[{type:'text',text:JSON.stringify(me)}]},answer];
}
test('GL-29 exact agent and shop, bound tool and model, isolated onboarding',()=>{
 verifyIdentity('setup',[answer]); verifyIdentity('owner',turn());
 verifyIdentity('cashier',turn({name:'Dana',role:'cashier'}));
 for(const bad of [turn({name:'Dana'}),turn({channel:'ui'}),turn({business:'Wrong Kanto Vault Collectibles'}),turn({},'cardctl get me && false'),[answer],[...turn(),{...answer,model:'other'}]])
   assert.throws(()=>verifyIdentity('owner',bad));
 assert.throws(()=>verifyIdentity('setup',turn()));
});
test('Only the role’s own skill may precede the identity check',()=>{
 const load=name=>[{role:'assistant',content:[{type:'toolCall',name:'dispatch_action',id:'s',arguments:{id:'skills_read',args:{name}}}]},
   {role:'toolResult',toolCallId:'s',toolName:'dispatch_action'},...turn()];
 verifyIdentity('owner',load('cardshow-owner'));
 assert.throws(()=>verifyIdentity('owner',load('cardshow-helper')));
 const bad=load('cardshow-owner');bad[0].content[0].arguments.id='exec';
 assert.throws(()=>verifyIdentity('owner',bad));
});
