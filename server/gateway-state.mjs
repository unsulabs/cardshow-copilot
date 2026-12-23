// A local readiness check cannot prove a model, sandbox or mobile session.
export async function gatewayState(request=fetch,timeout=2500,shared=false){
 const check=async port=>{
   try {
     const r=await request('http://127.0.0.1:'+port+'/readyz',{method:'GET',redirect:'error',credentials:'omit',signal:AbortSignal.timeout(timeout)});
     if(![200,503].includes(r.status))return 'unknown';
     const body=await r.json();
     if(shared&&port===18790){
       if(body.agentDatabases?.some(x=>!['shop-owner','shop-cashier'].includes(x.agentId)))return 'unknown';
       return body.ready===true&&r.ok?'online':body.ready===false?'starting':'unknown';
     }
     const expected={18789:'shop-setup',18790:'shop-owner',18791:'shop-cashier'}[port];
     if(body.agentDatabases&&(body.agentDatabases?.length!==1||body.agentDatabases[0].agentId!==expected))return 'unknown';
     if(body.ready===false)return 'starting';
     return r.ok&&body.ready===true?'online':'unknown';
   }catch(e){return e.name==='TimeoutError'?'slow':'unavailable'}
 };
 if(shared)return {operations:await check(18790),setup:'on demand'};
 const [setup,owner,helper]=await Promise.all([18789,18790,18791].map(check));
 return {setup,owner,helper};
}
