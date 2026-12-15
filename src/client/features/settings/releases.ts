export const RELEASES=[
 {version:'1.10.5',date:'2026-12-15',title:'Google sign-in, room QR codes, and faster reloads',changes:[
   'Sign in or create an account with Google, and set a password anytime in Account settings.',
   'Keep your My quizzes, Open rooms, or Results tab across page refreshes with instant loading and background updates.',
   'Click any room code to display a scannable QR code popup for faster participant joining.',
   'Restored the startup loading screen while keeping static overview details accessible without JavaScript.'
 ]},
 {version:'1.10.0',date:'2026-12-02',title:'Faster browsing and room controls',changes:[
   'Open recent quiz lists right away and refresh them in the background.',
   'Post room polls and announce a start date and time.',
   'Add questions or host another saved quiz in the same room.',
   'Use advanced game settings and assign teams in the lobby.',
   'Save a basic results grid automatically, with points and lives when used.'
 ]},
 {version:'1.9.0',date:'2026-11-30',title:'Scheduled hosting and Blog',changes:[
   'Approved hosts can keep a room open for up to seven days and schedule longer announcements.',
   'Find the Blog in Settings › About Gather.',
   'Browse and preview avatar styles before play.',
   'Open quiz lists faster and continue straight to the next step after a question with zero submissions.'
 ]},
 {version:'1.8.0',date:'2026-11-29',title:'Live game replays',changes:[
   'Replay all or unasked questions in the same room. Detailed results are saved before the next lobby opens.',
   'Type starting lives and adjust lives during play with Undo and Redo.',
   'Selected players appear first in Just for fun.'
 ]},
 {version:'1.7.0',date:'2026-11-28',title:'Just for fun',changes:['Choose players who can take part without appearing in standings, reports or prize draws.','Change the selection in Room Settings until final results appear.']},
 {version:'1.6.0',date:'2026-11-27',title:'Answer review and final standings',changes:['Approve or reject answers in bulk, use quick replies, or import AI decisions.','See numbered elimination standings and scroll to spectator cards below players.','Keep enabled chat open for 15 minutes after the quiz.','Undo or redo avatar shuffles.']},
 {version:'1.5.0',date:'2026-11-27',title:'Live games and Autoplay',changes:['Play elimination and team games with avatars and live answer reveals.','Schedule and pause Autoplay, or practise solo and resume later.','See points and lives together in results and downloads.','Reuse question settings and undo or redo quiz edits.']},
 {version:'1.4.0',date:'2026-11-20',title:'Live typing indicators',changes:['See who is typing just above the message box in room chat.']},
 {version:'1.3.0',date:'2026-11-10',title:'Clearer pin answers and safer rooms',changes:['Correct dots with circle or box accepted areas, resize handles and a size slider.','Optional join verification in waiting-room Settings, with clearer save feedback.','Stronger room protection, reconnect recovery and more efficient image loading.','Smaller photo uploads and marked-image PDF/HTML reports.','Removed Learn to keep Gather focused on quizzes.']},
 {version:'1.2.0',date:'2026-11-05',title:'A simpler quiz space',changes:['Collapsible search, sorting and hosting filters.','Quieter search, filters and quiz tools.','Simpler usage requests with account messages.','Clearer navigation, refresh feedback and a way to support Gather.']},
 {version:'1.1.0',date:'2026-11-05',title:'Settings, usage and tags',changes:['Account, Usage and About now live in Settings.','Track uploaded images, saved quizzes and detailed results.','Request higher limits and manage saved data.','Organise quizzes with tags.']},
 {version:'1.0.0',date:'2026-11-04',title:'Live quizzes',changes:['Live quizzes with rounds and optional rewards.','Detailed results and downloadable reports.','Room chat, mentions and countdown announcements.']}
];
export const APP_VERSION=RELEASES[0].version;
export const REPOSITORY_URL='https://github.com/GatherLive/gatherlive.github.io';
