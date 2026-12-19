import {normalizeRoute} from '../../core/route.js';
export function settingsDestination(origin){
 if(typeof origin!=='string')return '/';
 const path=normalizeRoute(origin);
 if(/^\/host(?:\/(?:login|signup))?$/.test(path))return '/dashboard';
 return /^\/(?:dashboard|edit(?:\/[a-f0-9-]{36})?|results(?:\/(?:saved\/[a-f0-9-]{36}|live\/\d{6}))?|join(?:\/\d{6})?)?$/.test(path)?path:'/';
}
export function settingsBackLabel(destination){
 const path=normalizeRoute(destination);
 return path==='/dashboard'?'My quizzes':path==='/edit'||path.startsWith('/edit/')?'Quiz editor':path==='/results'||path.startsWith('/results/')?'Results':path.startsWith('/join')?'Join quiz':'Home';
}
