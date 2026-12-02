import {HttpError,supabase} from '../http/api.js';
import {accountUsage} from './api.js';
const detailed=results=>Array.isArray(results?.questions)&&Array.isArray(results?.players);
export async function saveAccountReport(env,rooms,user,token,report,body){
 if(!body||typeof body!=='object'||Array.isArray(body))throw new HttpError(400,'Choose a valid result format.');
 if(body.detailed!=null&&typeof body.detailed!=='boolean')throw new HttpError(400,'Choose a valid result format.');
 if(body.automatic!=null&&(typeof body.automatic!=='boolean'||body.automatic&&body.detailed===true))throw new HttpError(400,'Choose a valid result format.');
 if(body.reportId!=null&&body.reportId!==report.id)throw new HttpError(409,'This room changed. Refresh the results.');
 const work=async()=>{
  const fields=body.automatic?'basicVersion:results->basic->version,detailVersion:results->detailVersion,firstQuestion:results->questions->0->id':'results';
  const [previous]=await supabase(env,'/rest/v1/giveaway_reports?id=eq.'+report.id+'&owner_id=eq.'+user.id+'&select='+fields,token);
  if(body.automatic&&(previous?.basicVersion===1||previous?.detailVersion===1||previous?.firstQuestion!=null))return {report:{id:report.id}};
  let results=report.results;
  if(body.detailed!==true){
   const {players,questions,questionTimings,detailVersion,...summary}=results;
   results=detailed(previous?.results)?{...previous.results,...summary}:summary;
  }else if(previous?.results?.basic)results={...results,basic:previous.results.basic};
  if(detailed(results)&&!detailed(previous?.results)){
   const usage=await accountUsage(env,rooms,user,token);
   if(usage.used.results>=usage.limits.results)throw new HttpError(409,'Detailed results limit reached. Delete old results or request a higher limit in Settings → Usage.');
  }
  // A legacy summary may be upgraded, but a concurrent detailed save always wins.
  if(body.automatic&&previous){
   const path='/rest/v1/giveaway_reports?id=eq.'+report.id+'&owner_id=eq.'+user.id+
    '&results->basic=is.null&results->questions=is.null&select=id';
   await supabase(env,path,token,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({results})});
   return {report:{id:report.id}};
  }
  const quizzes=report.quizId?await supabase(env,'/rest/v1/giveaway_quizzes?id=eq.'+report.quizId+'&select=id',token):[];
  const payload={id:report.id,owner_id:user.id,quiz_id:quizzes[0]?.id||null,room_code:report.code,quiz_title:report.title,results};
  const save=()=>supabase(env,'/rest/v1/giveaway_reports?on_conflict=id'+(body.automatic?'&select=id':''),token,{method:'POST',headers:{Prefer:`resolution=${body.automatic?'ignore':'merge'}-duplicates,return=representation`},body:JSON.stringify(payload)});
  let rows;try{rows=await save();}catch(error){if(error.databaseCode!=='23503'||!payload.quiz_id)throw error;payload.quiz_id=null;rows=await save();}
  return {report:rows?.[0]||{id:report.id}};
 };
 return rooms.accountMutation?rooms.accountMutation(user.id,work):work();
}
