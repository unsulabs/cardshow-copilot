import {fail} from './errors.mjs';

export function context(s){
 const show=s.get("SELECT id FROM shows WHERE status='open'");
 return {mode:show?'booth':s.meta('away_mode')||'everyday',showId:show?.id??null};
}
export function setContext(s,a,c){
 if(!s.profile.trade||a.role!=='owner'||a.channel!=='ui')throw fail.forbidden('Owner only');
 if(!['everyday','visiting'].includes(c.mode))throw fail.bad('Select Everyday or Visiting');
 if(context(s).showId||s.get("SELECT id FROM checkout_intents WHERE state='open'"))
   throw fail.conflict('Finish the current checkout and close the booth first');
 s.setMeta('away_mode',c.mode);
 return {result:context(s),summary:'Switched to '+c.mode};
}
export function record(s,a,kind,id,account,amount,date=s.today()){
 if(!s.profile.trade)return;
 if(!['cash','bank','credit','none','drawer'].includes(account))throw fail.bad('Unknown account');
 const {mode,showId}=context(s);
 s.run('INSERT INTO activity(ref,kind,mode,show_id,actor,local_date,account,amount) VALUES(?,?,?,?,?,?,?,?)',
 id,kind,mode,showId,a.id,date,account,amount);
}
export function daily(s){
 const state=context(s);
 const entries=s.all('SELECT * FROM activity WHERE local_date=? AND mode=? AND show_id IS ? ORDER BY rowid DESC',
 s.today(),state.mode,state.showId);
 return {...state,date:s.today(),entries};
}
