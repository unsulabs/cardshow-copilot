// Only read commands may be repeated here. An accepted chat is never re-submitted.
export async function identityHistory(rpc,{sessionKey,agentId},pause,note){
 const data={sessionKey,agentId,limit:40};
 try{return await rpc('chat.history',data)}
 catch(err){
   if(!/worker task timed out|session history read timed out|gateway timeout|ETIMEDOUT/i.test(String(err?.message)))throw err;
   note('History timed out. Checking the same turn without resending.');
   await pause(5000);
   const result=await rpc('chat.history',data);
   note('History recovered');
   return result;
 }
}
