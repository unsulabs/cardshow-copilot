// Validate actual tool output, never an identity asserted in chat.
export function verifyIdentity(role,turn) {
 const last=turn.at(-1);
 if(last?.stopReason!=='stop'||last.role!=='assistant'||last.provider!=='opencode-go'||last.model!=='deepseek-v4.1-flash')
   throw Error('Unverified provider response');
 const calls=turn.filter(m=>m.role==='assistant').flatMap(m=>Array.isArray(m.content)?m.content.filter(x=>x.type==='toolCall'):[]);
 const tools=turn.filter(m=>m.role==='toolResult');
 if(role==='setup'){
   if(calls.length||tools.length||!last.content?.some?.(x=>x.type==='text'&&x.text.includes('?')))throw Error('Onboarding isolation mismatch');
   return;
 }
 const name=role==='owner'?'Marco':role==='cashier'?'Dana':null;
 // Flash may load its own instructions before the single identity command.
 const first=calls[0],args=first?.arguments;
 if(calls.length===2&&tools.length===2&&first.name==='dispatch_action'&&
    args?.id==='skills_read'&&Object.keys(args).length===2&&args.args?.name===(role==='owner'?'cardshow-owner':'cardshow-helper')&&
    Object.keys(args.args).length===1&&tools[0].toolName===first.name&&!tools[0].isError&&
    tools[0].toolCallId===first.id&&first.id!==calls[1].id){
   calls.shift();tools.shift();
 }
 if(!name||tools.length!==1||tools[0].isError||tools[0].toolName!=='exec'||calls.length!==1||calls[0].name!=='exec'
   ||(calls[0].arguments?.command??calls[0].arguments?.cmd)?.trim()!=='cardctl get me'||tools[0].toolCallId!==calls[0].id)
   throw Error('Unverified identity command');
 const text=tools[0].content.filter(x=>x.type==='text').map(x=>x.text).join('').trim();
 let info;
 try{info=JSON.parse(text)}catch{throw Error('Invalid sandbox response')}
 if(info.role!==role||info.name!==name||info.business!=='Kanto Vault Collectibles'||info.channel!=='agent')
   throw Error('Identity mismatch');
}
