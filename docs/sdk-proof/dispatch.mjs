import assert from 'node:assert/strict';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
const {Agent}=await import(pathToFileURL(join(process.env.PK,'dist/plugin-sdk/agent-core.js')));

// Explicit local test driver. No inference provider. The SDK owns tool dispatch.
export async function dispatch(id,name,execute,record){
  let step=0, count=0;
  const model={id:'scripted',name:'scripted',api:'fixture',provider:'local-test',input:['text'],reasoning:false,contextWindow:16384,maxTokens:256};
  const streamFn=()=>{
    assert(step<2);
    const first=step++===0;
    const message={role:'assistant',api:model.api,provider:model.provider,model:model.id,
      usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},
      timestamp:Date.now(),stopReason:first?'toolUse':'stop',
      content:first?[{type:'toolCall',id,name,arguments:{}}]:[{type:'text',text:'End of scripted turn.'}]};
    return {async *[Symbol.asyncIterator](){
      yield {type:'start',partial:{...message,content:[]}};
      yield {type:'done',reason:message.stopReason,message};
    },result:async()=>message};
  };
  const agent=new Agent({streamFn,initialState:{model,tools:[{
    name,label:name,description:'Fixed synthetic operation',parameters:{type:'object',properties:{},additionalProperties:false},
    async execute(callId){
      assert.equal(callId,id);assert.equal(++count,1);
      const value=await execute();
      return {content:[{type:'text',text:value}],details:{}};
    }
  }]}});
  const events=[];
  agent.subscribe(event=>{
    if(['tool_execution_start','tool_execution_end'].includes(event.type)){
      events.push(event.type);
      record({id,name,event:event.type,time:Date.now(),error:!!event.isError});
    }
  });
  await agent.prompt('Run the fixed integration check '+id);
  assert.equal(count,1);assert.equal(step,2);
  assert.deepEqual(events,['tool_execution_start','tool_execution_end']);
  const tool=agent.state.messages.find(m=>m.role==='toolResult');
  assert(tool&&!tool.isError);
  return tool.content[0].text;
}
