import type {RoomIdentity, RoomPhase, RoomPlayer, ChatSettings, ChatMessage, ChatTypingEvent, Announcement, DataRecord} from '../types.js';
import {announcementCountdown,announcementSchedule} from './announcements.js';
import {announcementPoll} from '../../client/core/announcement-poll.js';
import {mentionMembers,messageMentions} from './mentions.js';
// Room-only text conversation. Never part of quiz scoring or saved reports.
export const CONVERSATION_COMMANDS = new Set(['chat_members','chat_send','chat_react','chat_delete','chat_clear','chat_settings','chat_unlock','announce','announce_vote']);
export const CHAT_MODES = new Set(['off','lobby','breaks','rounds']);
export const REACTIONS = ['👍','❤️','😂','🎉','👏','😮'];
const TYPING_DURATION_MS = 6500;
const TYPING_REFRESH_MIN_MS = 2500;
export type ConversationPhase = RoomPhase | 'disabled';
const fail = (message) => { const error = new Error(message); error.name = 'EngineError'; throw error; };
const copy = value => JSON.parse(JSON.stringify(value));
const text = (value, max) => {
  if(typeof value!=='string'||value.length>max||!value.trim()||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value))fail(`Use 1–${max} characters.`);
  return value.trim();
};
export function chatSettings(raw: Partial<ChatSettings> = {}): ChatSettings {
  const chatMode=raw.chatMode??'off';
  if(!CHAT_MODES.has(chatMode))fail('Choose a valid chat setting.');
  for(const key of ['chatReplies','chatReactions','chatMentions'])if(raw[key]!=null&&typeof raw[key]!=='boolean')fail('Chat options must be true or false.');
  return {chatMode,chatReplies:raw.chatReplies??true,chatReactions:raw.chatReactions??true,chatMentions:raw.chatMentions??false};
}
export class RoomConversation {
  declare unlocked: boolean;
  declare config: ChatSettings;
  declare messages: ChatMessage[];
  declare announcement: Announcement | null;
  declare revision: number;
  declare pollVotes: Map<string, number>;
  declare rates: Map<string, {at: number; count: number; last: number}>;
  declare roomRate: {at: number; count: number};

  constructor(settings = {}, saved = null, {unlocked=false}={}) {
    this.unlocked=unlocked===true;
    this.config=chatSettings(saved?.config??settings);
    this.messages=copy(saved?.messages??[]).slice(-60);
    this.announcement=copy(saved?.announcement??null);
    this.revision=saved?.revision??0;
    this.pollVotes=new Map(this.announcement?.poll ? saved?.pollVotes??[] : []);
    this.rates=new Map();this.roomRate={at:0,count:0};
  }
  serialize() { return copy({config:this.config,messages:this.messages,announcement:this.announcement,revision:this.revision,...(this.pollVotes.size?{pollVotes:[...this.pollVotes]}:{})}); }
  finish() {if(this.announcement){this.announcement=null;this.pollVotes.clear();this.revision++;}}
  visibleAnnouncement(phase: ConversationPhase, host = false): Announcement | null {
    if (['countdown','question','disabled'].includes(phase) || !this.announcement) return null;
    const item: Announcement = copy(this.announcement);
    if (item.poll && (host || item.poll.showResults)) {
      item.poll.counts = item.poll.options.map(() => 0);
      for (const vote of this.pollVotes.values()) if (vote >= 0 && vote < item.poll.counts.length) item.poll.counts[vote]++;
    }
    return item;
  }
  metadata(phase: ConversationPhase) {
    const mode=this.config.chatMode;
    const open=this.unlocked&&mode!=='off'&&!['countdown','question','disabled'].includes(phase)&&
      (phase==='lobby'||phase==='finished'||mode==='breaks'||mode==='rounds'&&phase==='round_results');
    return {...this.config,unlocked:this.unlocked,open,revision:this.revision,typingIndicators:true};
  }
  // Typing activity belongs to the live connection and expires without a room timer.
  updateTyping(identity: RoomIdentity, message: DataRecord, phase: ConversationPhase, players: ReadonlyMap<string, RoomPlayer>, now: number): ChatTypingEvent | null {
    if (!identity.role || identity.conversationVersion !== 1) return null;
    if (typeof message.viewing === 'boolean') {
      identity.chatViewing = message.viewing && this.metadata(phase).open;
      return identity.chatViewing ? null : this.stopTyping(identity, now);
    }
    if (message.active === false) return this.stopTyping(identity, now);
    if (message.active !== true || !identity.chatViewing || identity.chatSubscribed === false || !this.metadata(phase).open) return null;
    const remaining = (identity.chatTypingUntil ?? 0) - now;
    if (remaining > TYPING_DURATION_MS - TYPING_REFRESH_MIN_MS) return null;
    identity.chatTypingUntil = now + TYPING_DURATION_MS;
    return this.typingStatus(identity, players, now);
  }
  typingStatus(identity: RoomIdentity, players: ReadonlyMap<string, RoomPlayer>, now: number): ChatTypingEvent | null {
    const remainingMs = (identity.chatTypingUntil ?? 0) - now;
    if (remainingMs <= 0 || !identity.chatViewing || identity.chatSubscribed === false || identity.superseded) return null;
    if (identity.role === 'host') return {type: 'chat_typing', senderId: 'host', senderName: 'Host', remainingMs};
    const player = identity.role === 'player' ? players.get(identity.playerId) : null;
    if (!player?.connected || player.kicked) return null;
    return {type: 'chat_typing', senderId: player.id, senderName: player.name, remainingMs};
  }
  stopTyping(identity: RoomIdentity, now = Date.now()): ChatTypingEvent | null {
    const senderId = identity.role === 'host' ? 'host' : identity.playerId;
    const wasTyping = (identity.chatTypingUntil ?? 0) > now;
    delete identity.chatTypingUntil;
    return senderId && wasTyping ? {type: 'chat_typing', senderId, remainingMs: 0} : null;
  }
  actor(identity, players, hostAvatar) {
    if(identity.role==='host')return {id:'host',name:'Host',role:'host',avatar:hostAvatar};
    const player=identity.role==='player'&&players.get(identity.playerId);
    if(!player)fail('Join the room before chatting.');
    return {id:player.id,name:player.name,role:'player',avatar:player.avatar};
  }
  publicMessage(message, actorId) {
    const {requestId,reactions,...result}=message;
    return {...copy(result),reactions:this.counts(message),myReaction:reactions[actorId]??null};
  }
  counts(message: ChatMessage) {
    const counts={};for(const emoji of Object.values(message.reactions))counts[emoji]=(counts[emoji]??0)+1;return counts;
  }
  snapshot(identity: RoomIdentity, phase: ConversationPhase, announcementPhase=phase) {
    const actorId=identity.role==='host'?'host':identity.playerId;
    const announcement=this.visibleAnnouncement(announcementPhase,identity.role==='host');
    const pollVote=announcement?.poll?this.pollVotes.get(actorId):undefined;
    return {revision:this.revision,meta:this.metadata(phase),announcement,pollVote,messages:identity.chatSubscribed===false||!this.unlocked||phase==='disabled'?[]:this.messages.map(message=>this.publicMessage(message,actorId))};
  }
  rate(actor, kind, now) {
    const key=actor.id+':'+kind,entry=this.rates.get(key)??{at:now,count:0,last:-Infinity};
    const window=kind==='chat_send'?60000:10000,limit=kind==='chat_send'?15:16;
    if(now-entry.at>=window){entry.at=now;entry.count=0;}
    if(now-entry.last<(kind==='chat_send'?700:200)||entry.count>=limit)fail('Please wait a moment before sending again.');
    if(kind!=='announce_vote'){
      if(now-this.roomRate.at>=1000)this.roomRate={at:now,count:0};
      if(this.roomRate.count>=25)fail('Chat is busy. Try again in a moment.');
      this.roomRate.count++;
    }
    entry.last=now;entry.count++;this.rates.set(key,entry);
  }
  command(identity: RoomIdentity, message: DataRecord, {phase,announcementPhase=phase,players,now,hostPlayerId=null,hostAvatar=null,extendedUntil=undefined as number|undefined,expiresAt=now+86_400_000}): DataRecord {
    const actor=this.actor(identity,players,hostAvatar),host=actor.role==='host';
    const requestId=typeof message.requestId==='string'&&/^[a-zA-Z0-9-]{1,80}$/.test(message.requestId)?message.requestId:null;
    if(!requestId)fail('A message reference is required.');
    if(phase==='disabled'||phase==='finished'&&['chat_settings','chat_unlock'].includes(message.type))fail('This action is unavailable in this room.');
    let event, vote: number | undefined;
    if(['chat_send','chat_react'].includes(message.type)&&!this.metadata(phase).open)fail('Chat is closed for this part of the quiz.');
    if(message.type==='chat_members'){
      if(identity.chatSubscribed===false||!this.metadata(phase).open)fail('Chat is closed for this part of the quiz.');
      if(!host&&!this.config.chatMentions)fail('Participant mentions are turned off.');
      return {channel:'conversation',type:'chat_ack',requestId,members:mentionMembers(message.query??'',players,actor,hostPlayerId)};
    }
    if(message.type==='chat_send'){
      const duplicate=this.messages.find(item=>item.senderId===actor.id&&item.requestId===requestId);
      if(duplicate)return {channel:'conversation',type:'chat_ack',requestId,messageId:duplicate.id};
      const body=text(message.text,400);
      const mentions=messageMentions(message.mentions,body,{host,enabled:this.config.chatMentions,players,hostPlayerId});
      let replyTo=null;
      if(message.replyTo!=null){
        if(!this.config.chatReplies)fail('Replies are turned off.');
        const parent=this.messages.find(item=>item.id===message.replyTo&&!item.deleted);
        if(!parent)fail('That message is no longer available.');
        replyTo=parent.id;
      }
      this.rate(actor,message.type,now);
      const item={id:crypto.randomUUID(),senderId:actor.id,senderName:actor.name,role:actor.role,text:body,mentions,replyTo,at:now,requestId,reactions:{},...(actor.avatar?{senderAvatar:actor.avatar}:{})};
      this.messages.push(item);if(this.messages.length>60)this.messages.shift();
      event={type:'chat_message',message:this.publicMessage(item,null)};
    }else if(message.type==='announce_vote'){
      const item=this.announcement, player=players.get(identity.playerId);
      if(host||!player?.connected||player.kicked||player.id===hostPlayerId)fail('Join as a participant to vote.');
      if(!item?.poll||item.id!==message.announcementId||['disabled','countdown','question'].includes(announcementPhase))fail('This poll is no longer available.');
      vote=message.option;
      if(!Number.isSafeInteger(vote)||vote<0||vote>=item.poll.options.length)fail('Choose an option in this poll.');
      if(this.pollVotes.get(actor.id)===vote)return {channel:'conversation',type:'chat_ack',requestId,vote};
      this.rate(actor,message.type,now);
      this.pollVotes.set(actor.id,vote);
      event={type:'announcement_poll',announcement:this.visibleAnnouncement(announcementPhase,true)};
    }else if(message.type==='chat_react'){
      if(!this.config.chatReactions||!REACTIONS.includes(message.emoji))fail('Choose an available reaction.');
      const item=this.messages.find(item=>item.id===message.messageId&&!item.deleted);
      if(!item)fail('That message is no longer available.');
      this.rate(actor,message.type,now);
      if(item.reactions[actor.id]===message.emoji)delete item.reactions[actor.id];
      else{
        if(!Object.hasOwn(item.reactions,actor.id)&&Object.keys(item.reactions).length>=1000)fail('This message has reached its reaction limit.');
        item.reactions[actor.id]=message.emoji;
      }
      event={type:'chat_reaction',messageId:item.id,actorId:actor.id,selected:item.reactions[actor.id]??null,reactions:this.counts(item)};
    }else{
      if(!host)fail('Only the host can do that.');
      if(message.type==='announce'){
        if(['countdown','question'].includes(announcementPhase))fail('Send announcements between questions.');
        const {body,options}=message.text===''?{body:'',options:null}:announcementPoll(text(message.text,240));
        if(phase==='finished'&&body&&!options)fail('This action is unavailable after the quiz. Add a poll to ask participants a question.');
        if(message.scheduledAt!=null&&phase!=='lobby')fail('Choose a date and time from the lobby.');
        if(message.showPollResults!=null&&typeof message.showPollResults!=='boolean')fail('Choose who can see poll results.');
        const schedule=body?announcementSchedule(body,message.scheduledAt,now,expiresAt):null;
        const countdown=body?announcementCountdown(body,now,extendedUntil):null;
        if(schedule&&countdown)fail('Use a countdown or a date and time.');
        this.rate(actor,'announce',now);
        this.pollVotes.clear();
        this.announcement=body?{id:crypto.randomUUID(),text:body,at:now,...(countdown?{countdown}:{}),...(schedule?{schedule}:{}),...(options?{poll:{options,showResults:message.showPollResults===true}}:{}),...(phase==='lobby'&&message.removeOnStart===true?{removeOnStart:true}:{})}:null;
        event={type:'announcement',announcement:this.visibleAnnouncement(announcementPhase,true)};
      }else if(message.type==='chat_settings'){
        const config=chatSettings(message.settings);
        if(!this.unlocked&&config.chatMode!=='off')fail('Unlock chat for your account with a 12-digit code.');
        this.config=config;
        event={type:'chat_settings',meta:this.metadata(phase)};
      }else if(message.type==='chat_delete'){
        const item=this.messages.find(item=>item.id===message.messageId);
        if(!item)fail('That message is no longer available.');
        Object.assign(item,{text:'',mentions:[],replyTo:null,reactions:{},deleted:true});
        event={type:'chat_deleted',messageId:item.id};
      }else if(message.type==='chat_clear'){
        this.messages=[];event={type:'chat_cleared'};
      }else fail('Chat command is unsupported.');
    }
    this.revision++;
    return {channel:'conversation',type:'chat_ack',requestId,...(vote===undefined?{}:{vote}),event:{...event,revision:this.revision}};
  }
}

// Persist each vote, but combine tally broadcasts when many participants vote together.
export class AnnouncementTally {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private latest: DataRecord | null = null;
  queue(event: DataRecord, send: (event: DataRecord) => void) {
    this.latest=event;
    if(this.timer)return;
    this.timer=setTimeout(()=>{
      const update=this.latest;
      this.latest=null;this.timer=null;
      if(update)send(update);
    },250);
  }
}

// Announcements reach people who hide chat. Private totals stay on the host connection.
export function conversationPacket(event: DataRecord, host: boolean) {
  const poll=event.announcement?.poll;
  if(poll&&!host&&!poll.showResults){
    if(event.type==='announcement_poll')return null;
    const {counts,...visible}=poll;
    return JSON.stringify({...event,announcement:{...event.announcement,poll:visible}});
  }
  return JSON.stringify(event);
}
