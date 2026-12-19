import {accountApi,accountUsage} from '../account/api.js';
import {effectiveParticipants} from '../account/usage.js';
import {saveAccountReport} from '../account/reports.js';
import {unaskedQuestions} from '../quiz/replay.js';
import type {RoomQuizChange} from '../types.js';
// Shared HTTP API. The same handlers run locally and in Cloudflare Workers.
export class HttpError extends Error {
  declare status: number;
  declare databaseCode?: string;

  constructor(status, message) { super(message); this.status = status; }
}
export const json = (body, status = 200) => Response.json(body, {status, headers: {'Cache-Control':'no-store'}});
export function publicConfig(env) {
  const key = env.SUPABASE_PUBLISHABLE_KEY;
  let publishable = typeof key === 'string' && /^sb_publishable_[A-Za-z0-9_-]+$/.test(key);
  if (typeof key === 'string' && key.startsWith('eyJ')) {
    try {
      const payload = key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      publishable = JSON.parse(atob(payload)).role === 'anon';
    } catch { publishable = false; }
  }
  // A deployment mistake must never turn this anonymous endpoint into a secret leak.
  if (!publishable) throw new HttpError(503, 'Public account settings are unavailable.');
  const googleClientId = typeof env.GOOGLE_CLIENT_ID === 'string' && /\.apps\.googleusercontent\.com$/i.test(env.GOOGLE_CLIENT_ID.trim()) ? env.GOOGLE_CLIENT_ID.trim() : '';
  return {supabaseUrl: env.SUPABASE_URL, supabaseKey: key, ...(googleClientId ? {googleClientId} : {})};
}
export function originAllowed(request, env) {
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  const url = new URL(request.url);
  if (origin === url.origin) return true;
  return (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean).includes(origin);
}
export function responseHeaders(request, env, response) {
  if (response.status === 101) return response;
  const headers = new Headers(response.headers);
  const origin = request.headers.get('Origin');
  if (origin && originAllowed(request, env)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Vary', 'Origin');
  }
  headers.set('Access-Control-Expose-Headers', 'Content-Length, Content-Range, ETag, Accept-Ranges');
  headers.set('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, Range, If-Range');
  headers.set('Access-Control-Max-Age', '600');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'no-referrer');
  return new Response(response.body, {status:response.status, headers});
}
export function bearer(request) {
  const token = request.headers.get('Authorization')?.match(/^Bearer ([A-Za-z0-9._-]+)$/i)?.[1];
  if (!token || token.length > 8192) throw new HttpError(401, 'Please sign in to host.');
  return token;
}
export async function readJson(request, max = 16_384) {
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, 'A JSON body is required.');
  let size = 0; const parts = [];
  while (true) {
    const {value, done} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel(); throw new HttpError(413, 'Request is too large.'); }
    parts.push(value);
  }
  const bytes = new Uint8Array(size); let offset=0;
  for (const part of parts) { bytes.set(part,offset); offset+=part.length; }
  try { return JSON.parse(new TextDecoder().decode(bytes)); }
  catch { throw new HttpError(400, 'Invalid JSON.'); }
}
export async function supabase(env, path, token, options: RequestInit = {}) {
  const headers = new Headers(options.headers);
  headers.set('apikey',env.SUPABASE_PUBLISHABLE_KEY);
  headers.set('Authorization',`Bearer ${token}`);
  if (options.body&&!headers.has('Content-Type')) headers.set('Content-Type','application/json');
  let response;
  try { response = await fetch(`${env.SUPABASE_URL}${path}`, {...options, headers, signal:AbortSignal.timeout(12_000)}); }
  catch { throw new HttpError(503, 'The account service is temporarily unavailable. Please retry.'); }
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) throw new HttpError(401,'Your session expired. Please sign in again.');
    const error = new HttpError(502,'The database could not complete this request. Please retry.');
    const detail = await response.json().catch(() => null);
    if (typeof detail?.code === 'string') error.databaseCode = detail.code;
    const usageErrors={GATHER_REQUEST_CLOSED:'New requests are paused. Please try again later.',GATHER_IMAGE_LIMIT:'Image limit reached. Remove unused images or request a higher limit in Settings → Usage.',GATHER_RESULT_LIMIT:'Detailed results limit reached. Delete old results or request a higher limit in Settings → Usage.',GATHER_QUIZ_LIMIT:'Quiz limit reached. Delete old quizzes or request a higher limit in Settings → Usage.',GATHER_IMAGE_IN_USE:'This image is used by a saved quiz or result.',GATHER_REQUEST_PENDING:'You already have a pending request.',GATHER_REQUEST_COOLDOWN:'Please wait seven days after a declined request before applying again.',GATHER_REQUEST_INVALID:'Enter a valid role and explanation.'};
    if((detail?.code==='P0001'||path.startsWith('/storage/v1/'))&&usageErrors[detail?.message])throw new HttpError(409,usageErrors[detail.message]);
    throw error;
  }
  if (response.status === 204) return null;
  return response.json();
}
export async function authenticate(env, token) {
  const user = await supabase(env, '/auth/v1/user', token);
  if (!user?.id || !user.email) throw new HttpError(401,'Please sign in again.');
  return user;
}
async function noteHosted(env,rooms,token,ownerId,quizId){
  const hostedAt=Date.now();
  try{
    if(rooms.recordHosted) await rooms.recordHosted(ownerId,quizId,hostedAt);
    else await supabase(env,'/rest/v1/rpc/giveaway_record_hosted',token,{method:'POST',body:JSON.stringify({quiz:quizId})});
  }catch{/* Hosting remains available if its optional history cannot refresh. */}
  return hostedAt;
}

async function exchangeGoogleOAuth(request, env) {
  const clientId = typeof env.GOOGLE_CLIENT_ID === 'string' && /\.apps\.googleusercontent\.com$/i.test(env.GOOGLE_CLIENT_ID.trim()) ? env.GOOGLE_CLIENT_ID.trim() : '';
  const clientSecret = typeof env.GOOGLE_CLIENT_SECRET === 'string' ? env.GOOGLE_CLIENT_SECRET.trim() : '';
  if (!clientId || !clientSecret || /^(?:YOUR_|REPLACE_|EXAMPLE_)/i.test(clientSecret) || !env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) {
    throw new HttpError(503, 'Google sign-in is not configured on this server.');
  }
  const body = await readJson(request, 4096);
  const code = typeof body?.code === 'string' ? body.code.trim() : '';
  const codeVerifier = typeof body?.codeVerifier === 'string' ? body.codeVerifier.trim() : '';
  const nonce = typeof body?.nonce === 'string' ? body.nonce.trim() : '';
  const redirectRaw = typeof body?.redirectUri === 'string' ? body.redirectUri.trim() : '';
  if (!code || code.length > 2048 || !/^[A-Za-z0-9._~-]{43,128}$/.test(codeVerifier) || !/^[A-Za-z0-9_-]{32,128}$/.test(nonce) || !redirectRaw || redirectRaw.length > 256) {
    throw new HttpError(400, 'Invalid Google sign-in request.');
  }
  let parsedRedirect: URL;
  try { parsedRedirect = new URL(redirectRaw); } catch { throw new HttpError(400, 'Invalid redirect address.'); }
  const localOrigin = parsedRedirect.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(parsedRedirect.hostname);
  const allowedOrigins = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const sameOrigin = parsedRedirect.origin === new URL(request.url).origin;
  if ((parsedRedirect.protocol !== 'https:' && !localOrigin) || parsedRedirect.pathname !== '/' || parsedRedirect.search || parsedRedirect.hash || parsedRedirect.username || parsedRedirect.password || (!sameOrigin && !allowedOrigins.includes(parsedRedirect.origin))) {
    throw new HttpError(400, 'Google sign-in redirect is not allowed.');
  }

  let googleResponse: Response;
  try {
    googleResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: parsedRedirect.href,
        grant_type: 'authorization_code',
        code_verifier: codeVerifier,
      }),
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    throw new HttpError(503, 'Google sign-in is temporarily unavailable. Please retry.');
  }
  const googleData: any = await googleResponse.json().catch(() => null);
  if (!googleResponse.ok || typeof googleData?.id_token !== 'string' || !googleData.id_token) {
    throw new HttpError(401, 'Google sign-in could not be verified. Please try again.');
  }

  let supaResponse: Response;
  try {
    supaResponse = await fetch(`${env.SUPABASE_URL}/auth/v1/token?grant_type=id_token`, {
      method: 'POST',
      headers: {
        apikey: env.SUPABASE_PUBLISHABLE_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ provider: 'google', id_token: googleData.id_token, nonce }),
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    throw new HttpError(503, 'The account service is temporarily unavailable. Please retry.');
  }
  const session: any = await supaResponse.json().catch(() => null);
  if (!supaResponse.ok || typeof session?.access_token !== 'string' || !session.access_token || typeof session?.user?.id !== 'string' || !session.user.id || typeof session?.user?.email !== 'string' || !session.user.email) {
    throw new HttpError(401, 'Could not complete Google sign-in. Please try again.');
  }
  const expires_at = session.expires_at ?? Math.floor(Date.now() / 1000) + Number(session.expires_in || 3600);
  return json({
    access_token: session.access_token,
    refresh_token: session.refresh_token || '',
    expires_in: session.expires_in,
    expires_at,
    user: session.user,
  });
}

export async function handleApi(request, env, rooms) {
  try {
    if (!originAllowed(request,env)) throw new HttpError(403,'This website origin is not allowed.');
    const {pathname} = new URL(request.url);
    if (request.method === 'OPTIONS') return responseHeaders(request,env,new Response(null,{status:204}));
    let response;
    if (pathname === '/' && request.method === 'GET') response=json({service:'Quizze API',ok:true});
    else if (pathname === '/api/config' && request.method === 'GET') response=json(publicConfig(env));
    else if (pathname === '/api/auth/google' && request.method === 'POST') response=await exchangeGoogleOAuth(request,env);
    else if (pathname === '/api/health' && request.method === 'GET') response=json({ok:true,service:'gather',mode:env.LOCAL_DEV ? 'local' : 'cloudflare'});
    else if (pathname === '/api/site/announcement' && request.method === 'GET') response=json(await rooms.announcement());
    else if (/^\/api\/account\/(?:usage|images|quizzes|results)(?:\/|$)/.test(pathname)) {
      const token=bearer(request),user=await authenticate(env,token);
      response=await accountApi(request,env,rooms,user,token);
    }
    else if (pathname === '/api/account/chat/request' && request.method === 'POST') {
      const user=await authenticate(env,bearer(request));
      await readJson(request,1024);
      response=json(await rooms.applyChat(user));
    }
    else if (pathname === '/api/rooms' && request.method === 'POST') {
      const token = bearer(request), user = await authenticate(env,token);
      const body = await readJson(request,131072);
      if (!/^[0-9a-f-]{36}$/i.test(body.quizId || '')) throw new HttpError(400,'Choose a saved quiz.');
      if(body.study!==undefined&&typeof body.study!=='boolean')throw new HttpError(400,'Choose live play or Solo play.');
      const [quizzes,usage] = await Promise.all([
        supabase(env,`/rest/v1/giveaway_quizzes?id=eq.${body.quizId}&owner_id=eq.${user.id}&select=*`,token),
        accountUsage(env,rooms,user,token)
      ]);
      if (!quizzes?.[0]) throw new HttpError(404,'Quiz not found.');
      const quiz=quizzes[0];
      const settings={...quiz.settings,...body.settings};
      settings.participantLimit=effectiveParticipants(settings,usage.limits.participants);
      const study=body.study===true;
      const code=await rooms.create({ownerId:user.id,quiz,settings,capacityLimit:usage.limits.participants,study});
      const hostedAt=study?null:await noteHosted(env,rooms,token,user.id,quiz.id);
      response=json({code,hostedAt,study},201);
    } else if (pathname === '/api/rooms' && request.method === 'GET') {
      const user=await authenticate(env,bearer(request));
      response=json({rooms:await rooms.list(user.id),...(rooms.hosted?{hosted:await rooms.hosted(user.id)}:{})});
    } else if (pathname === '/api/rooms' && request.method === 'DELETE') {
      const user=await authenticate(env,bearer(request)),body=await readJson(request,16_384);
      if(!Array.isArray(body?.rooms)||!body.rooms.length||body.rooms.length>100)throw new HttpError(400,'Choose between 1 and 100 open rooms.');
      const codes=new Set();
      for(const room of body.rooms){
        if(typeof room?.code!=='string'||!/^\d{6}$/.test(room.code)||typeof room?.roomId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(room.roomId)||codes.has(room.code))throw new HttpError(400,'Refresh your open rooms before closing them.');
        codes.add(room.code);
      }
      let closed=0,failed=0;
      for(let i=0;i<body.rooms.length;i+=5){
        const results=await Promise.allSettled(body.rooms.slice(i,i+5).map(room=>rooms.close(room.code,user.id,room.roomId,{unfinishedOnly:true})));
        for(const result of results)if(result.status==='fulfilled')closed++;else failed++;
      }
      response=json({closed,failed});
    } else if (/^\/api\/rooms\/\d{6}$/.test(pathname) && request.method === 'GET') {
      const discovery=rooms.discover?await rooms.discover(pathname.split('/')[3]):{available:await rooms.available(pathname.split('/')[3])};
      response=discovery.available?json(discovery):json({error:'Room is not available.'},404);
    } else if (/^\/api\/rooms\/\d{6}$/.test(pathname) && request.method === 'DELETE') {
      const user=await authenticate(env,bearer(request)),code=pathname.split('/')[3],body=await readJson(request,1024);
      if(typeof body?.roomId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(body.roomId))throw new HttpError(400,'Refresh your rooms before closing one.');
      await rooms.close(code,user.id,body.roomId);
      response=json({closed:true});
    } else if (/^\/api\/rooms\/\d{6}\/schedule$/.test(pathname) && ['GET','POST'].includes(request.method)) {
      const user = await authenticate(env, bearer(request)), code = pathname.split('/')[3];
      const allowed = await rooms.schedulingAccess?.(user.id) === true;
      if (!allowed) {
        if (request.method === 'POST') throw new HttpError(403, 'Schedule hosting is unavailable for this account.');
        response = json({available:false});
      } else {
        const change = request.method === 'POST' ? await readJson(request, 1024) : undefined;
        if (request.method === 'POST' && (!change || typeof change.roomId !== 'string' || !Number.isInteger(change.days)))
          throw new HttpError(400, 'Choose a room duration.');
        response = json(await rooms.scheduleHosting(code, user.id, change));
      }
    } else if (/^\/api\/rooms\/\d{6}\/report$/.test(pathname) && request.method === 'GET') {
      const user=await authenticate(env,bearer(request));
      response=json({report:await rooms.report(pathname.split('/')[3],user.id)});
    } else if (/^\/api\/rooms\/\d{6}\/report$/.test(pathname) && request.method === 'POST') {
      const token=bearer(request), user=await authenticate(env,token), code=pathname.split('/')[3];
      const body=request.body&&request.headers.get('Content-Length')!=='0'?await readJson(request,1024):{};
      const report=await rooms.report(code,user.id,body?.detailed!==true);
      response=json(await saveAccountReport(env,rooms,user,token,{...report,code},body));
    } else if (/^\/api\/rooms\/\d{6}\/quiz$/.test(pathname) && request.method === 'POST') {
      const token=bearer(request),user=await authenticate(env,token),code=pathname.split('/')[3];
      const body=await readJson(request,65_536),uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
      if(!['continue','restart'].includes(body?.mode)||typeof body.quizId!=='string'||!uuid.test(body.quizId)||
         typeof body.reportId!=='string'||!uuid.test(body.reportId))throw new HttpError(400,'Choose a saved quiz.');
      if(body.settingsSource!==undefined&&!['room','saved'].includes(body.settingsSource))throw new HttpError(400,'Choose which settings to use.');
      if(body.mode==='continue'&&(!Array.isArray(body.questionIds)||!body.questionIds.length||body.questionIds.length>500||
         body.questionIds.some(id=>typeof id!=='string'||!id||id.length>80)||new Set(body.questionIds).size!==body.questionIds.length||
         typeof body.atQuestion!=='string'||!body.atQuestion||body.atQuestion.length>117))
        throw new HttpError(400,'Choose which questions to add.');
      const [quiz]=await supabase(env,`/rest/v1/giveaway_quizzes?id=eq.${body.quizId}&owner_id=eq.${user.id}&select=id,title,description,questions,settings`,token);
      if(!quiz)throw new HttpError(404,'Saved quiz not found.');
      let questions=quiz.questions;
      if(!Array.isArray(questions))throw new HttpError(400,'This saved quiz does not have questions.');
      if(body.mode==='continue'){
        const selected=new Set(body.questionIds);
        questions=questions.filter(question=>selected.has(question?.id));
        if(questions.length!==selected.size)throw new HttpError(409,'The saved quiz changed. Select its questions again.');
      }else{
        const report=await rooms.report(code,user.id,true);
        if(report.id!==body.reportId)throw new HttpError(409,'This room has moved to another quiz.');
        await saveAccountReport(env,rooms,user,token,{...report,code},{reportId:body.reportId,automatic:true});
      }
      const change: RoomQuizChange={mode:body.mode,reportId:body.reportId,quiz:{...quiz,questions},settingsSource:body.settingsSource,
        ...(body.mode==='continue'?{questionIds:body.questionIds,atQuestion:body.atQuestion}:{})};
      const result=await rooms.changeSavedQuiz(code,user.id,change);
      response=json({...result,...(body.mode==='restart'?{hostedAt:await noteHosted(env,rooms,token,user.id,quiz.id)}:{})});
    } else if (/^\/api\/rooms\/\d{6}\/replay$/.test(pathname) && request.method === 'POST') {
      const token=bearer(request),user=await authenticate(env,token),code=pathname.split('/')[3];
      const body=await readJson(request,1024);
      if(!['all','remaining'].includes(body?.mode)||typeof body?.reportId!=='string'||
          !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.reportId))throw new HttpError(400,'Choose which questions to play.');
      const report=await rooms.report(code,user.id);
      if(report.id!==body.reportId)throw new HttpError(409,'The room has moved to another game.');
      if(!report.canReplay)throw new HttpError(409,'Finish a live game before playing again.');
      if(body.mode==='remaining'&&!unaskedQuestions(report.results.questions,report.results.questionTimings).length)
        throw new HttpError(409,'There are no unasked questions.');
      await saveAccountReport(env,rooms,user,token,{...report,code},{detailed:true,reportId:body.reportId});
      response=json({...(await rooms.replayGame(code,user.id,body.reportId,body.mode)),reportId:report.id});
    } else if (pathname === '/api/account/chat' && ['GET','POST'].includes(request.method)) {
      const user=await authenticate(env,bearer(request));
      if(request.method==='POST'){
        const body=await readJson(request,1024);
        await rooms.unlockChat(user.id,body?.code);
        response=json({unlocked:true});
      }else response=json({unlocked:await rooms.chatAccess(user.id),...(rooms.chatApplication?{application:await rooms.chatApplication(user.id)}:{})});
    } else if (pathname === '/api/account' && request.method === 'DELETE') {
      const token=bearer(request), user=await authenticate(env,token);
      await rooms.purgeOwner(user.id);
      const result=await fetch(`${env.SUPABASE_URL}/functions/v1/delete-account`,{method:'DELETE',headers:{Authorization:`Bearer ${token}`,apikey:env.SUPABASE_PUBLISHABLE_KEY},signal:AbortSignal.timeout(30_000)});
      if (!result.ok) throw new HttpError(502,'Account deletion could not finish. Your account is still available; please retry.');
      if(rooms.eraseUsage)await rooms.eraseUsage(user.id);
      response=json({deleted:true});
    } else throw new HttpError(404,'Endpoint not found.');
    return responseHeaders(request,env,response);
  } catch (error) {
    const status=error.status || (error.name === 'EngineError' ? 400 : 500);
    if (status >= 500) console.error(JSON.stringify({event:'api_error',status,name:error.name}));
    return responseHeaders(request,env,json({error:status >= 500 && !error.status ? 'Something went wrong. Please retry.' : error.message},status));
  }
}
