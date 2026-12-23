import {fail} from './errors.mjs';

export const references=s=>JSON.parse(s.meta('market_reference_v1')||'[]');
export function requireFresh(s,c){
 const ref=c.referenceId?references(s).find(x=>x.id===c.referenceId):null;
 const date=ref?(ref.date||ref.source?.split('|')[2]):(c.compDate??s.today());
 const age=(Date.parse(s.today())-Date.parse(date))/86400000;
 if(!Number.isFinite(age)||age<0||age>Number(s.meta('reference_days')||7)||
   (ref?.currency||c.currency||s.profile.business.currency)!==s.profile.business.currency)
   throw fail.conflict('Check reference date and currency. Enter a current manual value.');
 return {...c,compDate:date};
}
export function applyReference(s,c){
 if(!c.referenceId)return c;
 const ref=references(s).find(r=>r.id===c.referenceId);
 if(!ref)throw fail.bad('Unknown market reference');
 const {name,setName,setCode,cardNumber,variant,grading,grader,grade,condition,marketCompCents}=ref;
 const identity={name,setName,setCode,cardNumber,variant,grading,grader,grade,condition,language:'EN'};
 for(const [k,v] of Object.entries(identity)){
  if(c[k]!=null&&String(c[k])!==String(v))throw fail.conflict('Card details changed. Reselect the reference or enter a manual value.');
 }
 for(const amount of [c.compCents,c.marketCompCents]){
  if(amount!=null&&amount!==marketCompCents)throw fail.conflict('Market value changed. Review the reference.');
 }
 return {...c,...identity,marketCompCents,compCents:marketCompCents};
}
export function sourceFor(s,c){
 return c.referenceId?references(s).find(r=>r.id===c.referenceId):null;
}
