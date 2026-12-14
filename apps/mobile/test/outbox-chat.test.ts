/// <reference types="node" />
import { DatabaseSync } from 'node:sqlite';
import type { Bootstrap, ChatMessage, ClosureResponse, DiscussionResponse, MessageResponse, RefreshResponse, VoiceUploadResponse } from '@unsaid/contracts';
import { ApiFailure, type RequestOptions, type Transport } from '../src/api/client';
import { SessionStore } from '../src/auth/session-store';
import { OutboxCoordinator, type OutboxScope } from '../src/features/outbox/coordinator';
import { SqliteOutboxStorage, type DurableVoice, type OutboxDatabase } from '../src/features/outbox/storage';

const accountId='11111111-1111-4111-8111-111111111111',partnerId='22222222-2222-4222-8222-222222222222',coupleId='33333333-3333-4333-8333-333333333333';
const discussionId='44444444-4444-4444-8444-444444444444',otherDiscussion='55555555-5555-4555-8555-555555555555',noteId='66666666-6666-4666-8666-666666666666';
const operation=(n=1)=>`77777777-7777-4777-8777-${String(n).padStart(12,'0')}`;
const stamp=()=>new Date(Date.now()).toISOString();
const bootstrap:Bootstrap={self:{id:accountId,email:'test@example.test'},gate:'READY',serverNow:'2026-11-07T16:00:00.000Z',version:1,invitation:null,couple:{id:coupleId,status:'ACTIVE',partner:{id:partnerId},givenNickname:{value:'Soleil',version:1},receivedNickname:{value:'Lune'}}};
const tokens=():RefreshResponse=>({accessToken:'A'.repeat(43),refreshToken:'R'.repeat(43),serverNow:stamp(),accessExpiresAt:new Date(Date.now()+3600000).toISOString(),refreshExpiresAt:new Date(Date.now()+86400000).toISOString()});
const known=(id=discussionId):DiscussionResponse=>({coupleId,version:1,serverNow:stamp(),discussion:{id,noteId,createdAt:stamp(),openedAt:stamp(),state:'OPEN',lastSequence:'0',note:{id:noteId,ownership:'AUTHOR',operationId:operation(90),visibility:'SHARED',version:1,createdAt:stamp(),updatedAt:stamp(),revealAt:stamp(),discussionId:id,shareRequest:null,excerpt:'Shared',content:'Shared'}}});
const voice=():DurableVoice=>({accountId,coupleId,discussionId,operationId:operation(),token:'a'.repeat(64),mime:'audio/ogg',codec:'opus',channels:1,byteSize:4,durationMs:100,sha256:'b'.repeat(64),chunks:[{index:0,byteSize:4,sha256:'b'.repeat(64)}]});
function deferred<T>() { let resolve!:(value:T)=>void,reject!:(error:unknown)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject}; }
const fixtures:{database:DatabaseSync;coordinator:OutboxCoordinator}[]=[];
async function setup(options?:{listDurable?:()=>Promise<DurableVoice[]>;removeAcknowledged?:(scope:unknown,token:string)=>Promise<boolean>}){
 const database=new DatabaseSync(':memory:');const adapter:OutboxDatabase={execAsync:async sql=>{database.exec(sql);},runAsync:async(sql,...args)=>database.prepare(sql).run(...args),getFirstAsync:async<T,>(sql:string,...args:(string|number|null)[])=>(database.prepare(sql).get(...args)as T|undefined)??null,getAllAsync:async<T,>(sql:string,...args:(string|number|null)[])=>database.prepare(sql).all(...args)as T[],closeAsync:async()=>undefined};
 const storage=new SqliteOutboxStorage(async()=>adapter);let state:Bootstrap|undefined=bootstrap;let next=100,sequence=0;
 const message=(id:string,key:string,content:string):MessageResponse=>({coupleId,discussionId:id,serverNow:stamp(),lastSequence:String(++sequence),message:{id:operation(++next),discussionId:id,authorUserId:accountId,ownership:'AUTHOR',operationId:key,kind:'TEXT',content,sequence:String(sequence),createdAt:stamp()}});
 const post=jest.fn<Promise<unknown>,[string,RequestOptions]>();post.mockImplementation(async(path,options)=>message(path.includes(otherDiscussion)?otherDiscussion:discussionId,options.key!,(options.body as{content:string}).content));
 const readDiscussion=jest.fn(async(id:string)=>known(id));
 const readClosure=jest.fn<Promise<ClosureResponse>,[string]>(async(id:string)=>({coupleId,discussionId:id,serverNow:stamp(),closure:{state:'OPEN',consentVersion:1}}));
 const transport:Transport=async<T,>(path:string,options:RequestOptions={})=>{if(path==='/me/bootstrap')return state as T;if(path.endsWith('/closure'))return await readClosure(path.split('/').at(-2)!)as T;if(path.endsWith('/'+discussionId))return await readDiscussion(discussionId)as T;if(path.endsWith('/'+otherDiscussion))return await readDiscussion(otherDiscussion)as T;return await post(path,options)as T;};
 let saved:string|null=null;const session=new SessionStore(transport,{get:async()=>saved,set:async value=>{saved=value;},remove:async()=>{saved=null;}},()=>operation(++next));await session.accept(tokens(),0,accountId);
 const readRange=jest.fn(async()=>({base64:'T2dnUw==',byteSize:4,sha256:'b'.repeat(64)}));const remove=jest.fn(async()=>undefined),purgeScope=jest.fn(async()=>undefined),confirmedMessage=jest.fn(async(_r:MessageResponse,_s:OutboxScope,_c:()=>boolean)=>undefined),clearDiscussion=jest.fn();
 const coordinator=new OutboxCoordinator({session,storage:async()=>storage,uuid:()=>operation(++next),now:Date.now,getBootstrap:()=>state,setBootstrap:value=>{state=value;},clearBootstrap:()=>{state=undefined;},clearNotes:jest.fn(),confirmed:async()=>undefined,confirmedMessage,clearDiscussion,voice:{readRange,remove,purgeScope,...options}});
 await coordinator.scopeChanged();await coordinator.rememberDiscussion(known(),0);await coordinator.rememberDiscussion(known(otherDiscussion),0);fixtures.push({database,coordinator});
 return{database,coordinator,storage,session,post,readDiscussion,readClosure,readRange,remove,purgeScope,confirmedMessage,clearDiscussion,message};
}
const tick=async(ms=0)=>{await jest.advanceTimersByTimeAsync(ms);};
beforeEach(()=>{jest.useFakeTimers();jest.setSystemTime(new Date('2026-11-07T16:00:00.000Z'));});
afterEach(async()=>{for(const f of fixtures.splice(0)){f.coordinator.setEnvironment(false,false);await tick();f.database.close();}jest.clearAllTimers();jest.useRealTimers();});

test('durable text only enters a known scoped discussion after explicit enqueue; plaintext draft is not stored',async()=>{
 const f=await setup();expect(await f.storage.list(accountId)).toEqual([]);
 await expect(f.coordinator.enqueueText(operation(99),'Unknown',operation())).rejects.toMatchObject({code:'DISCUSSION_UNAVAILABLE'});
 await f.coordinator.enqueueText(discussionId,'Explicit send',operation());expect(f.post).not.toHaveBeenCalled();
 expect(f.coordinator.snapshot().pendingNotes).toEqual([]);expect(f.coordinator.snapshot().pendingMessages).toEqual([expect.objectContaining({operationId:operation(),kind:'TEXT',content:'Explicit send'})]);
 expect((await f.coordinator.loadKnownDiscussion(discussionId))?.discussion.id).toBe(discussionId);
});

test('a server read arriving before a lost HTTP ACK settles one operation without resurrection',async()=>{
 const f=await setup(),http=deferred<unknown>();f.post.mockReturnValue(http.promise);
 await f.coordinator.enqueueText(discussionId,'Once',operation());f.coordinator.setEnvironment(true,true);await tick();expect(f.post).toHaveBeenCalledTimes(1);
 const canonical=f.message(discussionId,operation(),'Once');await f.coordinator.reconcileMessages([canonical.message],f.coordinator.scope()!);
 expect(f.coordinator.snapshot().pendingMessages).toEqual([]);http.reject(new ApiFailure('NETWORK_UNAVAILABLE'));await tick(60000);
 expect(f.post).toHaveBeenCalledTimes(1);expect((await f.storage.list(accountId))[0].state).toBe('ACKNOWLEDGED');expect(f.coordinator.snapshot().failure).toBeNull();
});

test('a denied discussion purges its pending sends and prevents both a late ACK and a late known-cache response',async()=>{
 const f=await setup(),http=deferred<unknown>();f.post.mockReturnValue(http.promise);
 await f.coordinator.enqueueText(discussionId,'Revoked',operation());f.coordinator.setEnvironment(true,true);await tick();
 const scope=f.coordinator.scope()!,revision=f.coordinator.revision();await f.coordinator.handleDiscussionFailure(new ApiFailure('DISCUSSION_UNAVAILABLE',404),discussionId,scope,revision);
 expect(f.coordinator.allowsDiscussion(discussionId)).toBe(false);expect(f.coordinator.allowsDiscussion(otherDiscussion)).toBe(true);
 http.resolve(f.message(discussionId,operation(),'Revoked'));await tick();
 await expect(f.coordinator.rememberDiscussion(known(),0)).rejects.toMatchObject({code:'STALE_SESSION'});
 expect(await f.coordinator.loadKnownDiscussion(discussionId)).toBeNull();expect(f.confirmedMessage).not.toHaveBeenCalled();expect(f.coordinator.snapshot().pendingMessages).toEqual([]);expect(f.purgeScope).toHaveBeenCalledWith({accountId,coupleId,discussionId});
});

test('an authenticated closure tombstone silently purges its lane and cannot be undone by a late ACK or cache write',async()=>{
 const f=await setup(),http=deferred<unknown>();f.post.mockReturnValue(http.promise);
 await f.coordinator.enqueueText(discussionId,'Deleted intent',operation());f.coordinator.setEnvironment(true,true);await tick();
 const scope=f.coordinator.scope()!,revision=f.coordinator.revision();
 await f.coordinator.acceptDiscussionClosure({coupleId,discussionId,serverNow:stamp(),closure:{state:'DELETED',consentVersion:1}},discussionId,scope,revision);
 expect(f.coordinator.discussionWasClosed(discussionId)).toBe(true);expect(f.coordinator.allowsDiscussion(discussionId)).toBe(false);
 expect(f.coordinator.allowsDiscussion(otherDiscussion)).toBe(true);expect(f.coordinator.snapshot().failure).toBeNull();
 http.resolve(f.message(discussionId,operation(),'Deleted intent'));await tick();
 expect(f.confirmedMessage).not.toHaveBeenCalled();expect(await f.storage.list(accountId)).toEqual([]);
 await expect(f.coordinator.rememberDiscussion(known(),0)).rejects.toMatchObject({code:'STALE_SESSION'});
 expect(await f.storage.loadDiscussion(accountId,coupleId,discussionId)).toBeNull();
 expect(await f.storage.loadDiscussion(accountId,coupleId,otherDiscussion)).not.toBeNull();
 expect(f.purgeScope).toHaveBeenCalledWith({accountId,coupleId,discussionId});
});

test('a generic discussion refusal becomes silent only after a current authenticated deletion proof',async()=>{
 const f=await setup();f.coordinator.setEnvironment(true,true);await tick();
 f.readClosure.mockResolvedValue({coupleId,discussionId,serverNow:stamp(),closure:{state:'DELETED',consentVersion:1}});
 await f.coordinator.handleDiscussionFailure(new ApiFailure('DISCUSSION_UNAVAILABLE',404),discussionId,f.coordinator.scope(),f.coordinator.revision());
 expect(f.readClosure).toHaveBeenCalledWith(discussionId);expect(f.coordinator.discussionWasClosed(discussionId)).toBe(true);
 expect(f.coordinator.snapshot().failure).toBeNull();expect(f.coordinator.allowsDiscussion(otherDiscussion)).toBe(true);
});

test.each(['couple','discussion','generation'] as const)('a deletion proof for a different %s cannot clear the current data',async mismatch=>{
 const f=await setup();const scope=f.coordinator.scope()!;
 const proof={coupleId:mismatch==='couple'?operation(99):coupleId,discussionId:mismatch==='discussion'?otherDiscussion:discussionId,serverNow:stamp(),closure:{state:'DELETED',consentVersion:1}};
 await expect(f.coordinator.acceptDiscussionClosure(proof,discussionId,mismatch==='generation'?{...scope,generation:99}:scope,f.coordinator.revision())).rejects.toMatchObject({code:mismatch==='generation'?'STALE_SESSION':'INVALID_RESPONSE'});
 expect(f.coordinator.discussionWasClosed(discussionId)).toBe(false);expect(f.coordinator.allowsDiscussion(discussionId)).toBe(true);expect(f.clearDiscussion).not.toHaveBeenCalled();
});

test('foreground reconciliation continues past its first bounded page and removes a deletion discovered after restart',async()=>{
 const f=await setup();
 const ids=Array.from({length:25},(_,index)=>`99999999-9999-4999-8999-${String(index+1).padStart(12,'0')}`);
 for(const id of ids)await f.coordinator.rememberDiscussion(known(id),0);
 const deleted=ids[0];f.readClosure.mockImplementation(async id=>({coupleId,discussionId:id,serverNow:stamp(),closure:{state:id===deleted?'DELETED':'OPEN',consentVersion:1}}));
 f.coordinator.setEnvironment(true,true);await tick();
 await f.coordinator.reconcileDiscussionClosures();expect(f.readClosure).toHaveBeenCalledTimes(20);expect(f.readClosure).not.toHaveBeenCalledWith(deleted);
 await f.coordinator.reconcileDiscussionClosures();expect(f.readClosure).toHaveBeenCalledTimes(27);expect(f.readClosure).toHaveBeenCalledWith(deleted);
 expect(f.coordinator.discussionWasClosed(deleted)).toBe(true);expect(await f.storage.loadDiscussion(accountId,coupleId,deleted)).toBeNull();
 expect(f.coordinator.snapshot().failure).toBeNull();expect(f.coordinator.allowsDiscussion(discussionId)).toBe(true);
 f.coordinator.setEnvironment(false,false);f.readClosure.mockClear();await f.coordinator.reconcileDiscussionClosures();expect(f.readClosure).not.toHaveBeenCalled();
});

test.each(['COUPLE_ACCESS_REVOKED','COUPLE_NOT_READY'] as const)('a discussion read reporting %s purges the whole relationship and rejects late ACKs',async code=>{
 const f=await setup(),first=deferred<unknown>(),second=deferred<unknown>();
 f.post.mockImplementation(path=>path.includes(otherDiscussion)?second.promise:first.promise);
 const purge=jest.spyOn(f.storage,'purgeCouple');
 await f.coordinator.enqueueText(discussionId,'First revoked send',operation());
 await f.coordinator.enqueueText(otherDiscussion,'Second revoked send',operation(2));
 f.coordinator.setEnvironment(true,true);await tick();expect(f.post).toHaveBeenCalledTimes(2);
 const scope=f.coordinator.scope()!,revision=f.coordinator.revision();
 const canonicalFirst=f.message(discussionId,operation(),'First revoked send');
 const canonicalSecond=f.message(otherDiscussion,operation(2),'Second revoked send');
 await f.coordinator.handleDiscussionFailure(new ApiFailure(code,403),discussionId,scope,revision);
 expect(purge).toHaveBeenCalledTimes(1);expect(purge).toHaveBeenCalledWith(accountId,coupleId);
 expect(f.purgeScope).toHaveBeenCalledWith({accountId,coupleId});
 expect(f.coordinator.scope()).toBeNull();expect(f.coordinator.allowsDiscussion(discussionId)).toBe(false);expect(f.coordinator.allowsDiscussion(otherDiscussion)).toBe(false);
 expect(f.coordinator.snapshot()).toMatchObject({ready:false,pendingMessages:[],pendingNotes:[]});
 expect(await f.storage.list(accountId)).toEqual([]);expect(await f.storage.loadBootstrap(accountId)).toBeNull();
 expect(await f.storage.loadDiscussion(accountId,coupleId,discussionId)).toBeNull();expect(await f.storage.loadDiscussion(accountId,coupleId,otherDiscussion)).toBeNull();
 first.resolve(canonicalFirst);second.resolve(canonicalSecond);await tick(60000);
 expect(f.confirmedMessage).not.toHaveBeenCalled();expect(f.post).toHaveBeenCalledTimes(2);expect(f.coordinator.snapshot().pendingMessages).toEqual([]);
 await expect(f.coordinator.rememberDiscussion(known(),scope.generation)).rejects.toMatchObject({code:'STALE_SESSION'});
});

test.each((['COUPLE_ACCESS_REVOKED','COUPLE_NOT_READY'] as const).flatMap(code=>(['scope','revision'] as const).map(stale=>({code,stale}))))('a $code refusal for a stale $stale cannot purge the current relationship',async({code,stale})=>{
 const f=await setup();await f.coordinator.enqueueText(discussionId,'Current scope send',operation());
 const scope=f.coordinator.scope()!,revision=f.coordinator.revision(),purge=jest.spyOn(f.storage,'purgeCouple');
 const expected=stale==='scope'?{...scope,generation:scope.generation+1}:scope;
 await f.coordinator.handleDiscussionFailure(new ApiFailure(code,403),discussionId,expected,stale==='revision'?revision+1:revision);
 expect(purge).not.toHaveBeenCalled();expect(f.purgeScope).not.toHaveBeenCalled();expect(f.coordinator.scope()).toEqual(scope);
 expect(f.coordinator.allowsDiscussion(discussionId)).toBe(true);expect(f.coordinator.allowsDiscussion(otherDiscussion)).toBe(true);
 expect(f.coordinator.snapshot().pendingMessages).toEqual([expect.objectContaining({operationId:operation(),content:'Current scope send'})]);
 expect((await f.storage.list(accountId))[0]).toMatchObject({state:'PENDING',content:'Current scope send'});
 expect((await f.coordinator.loadKnownDiscussion(otherDiscussion))?.discussion.id).toBe(otherDiscussion);expect(f.post).not.toHaveBeenCalled();
});

function upload(message:ChatMessage|null=null,missing=[0]):VoiceUploadResponse{return{coupleId,discussionId,serverNow:stamp(),lastSequence:message?.sequence??'0',upload:{id:'88888888-8888-4888-8888-888888888888',operationId:operation(),status:message?'ACCEPTED':'UPLOADING',missingChunks:missing,message}};}
function voiceMessage():ChatMessage{return{id:operation(98),discussionId,authorUserId:accountId,ownership:'AUTHOR',operationId:operation(),kind:'VOICE',sequence:'1',createdAt:stamp(),voice:{id:operation(97),contentType:'audio/ogg',codec:'opus',channels:1,byteSize:4,durationMs:100,sha256:'b'.repeat(64)}};}

test('an ACK keeps a playing local voice and its durable cleanup job without blocking later sends',async()=>{
 const removeAcknowledged=jest.fn(async()=>false);const f=await setup({removeAcknowledged});
 await f.coordinator.enqueueVoice(discussionId,voice());
 const canonical=voiceMessage();
 await f.coordinator.reconcileMessages([canonical],f.coordinator.scope()!);
 expect(f.remove).not.toHaveBeenCalled();expect(removeAcknowledged).toHaveBeenCalled();
 expect(await f.storage.listVoiceCleanup(accountId)).toHaveLength(1);
 expect(f.coordinator.snapshot().pendingMessages).toEqual([]);
 await f.coordinator.enqueueText(discussionId,'After ACK',operation(2));
 f.coordinator.setEnvironment(true,true);await tick(20);
 expect(f.post).toHaveBeenCalledTimes(1);
 expect((await f.storage.list(accountId)).find(row=>row.operationId===operation(2))?.state).toBe('ACKNOWLEDGED');
 removeAcknowledged.mockResolvedValue(true);
 await f.coordinator.cleanupVoiceFiles();
 expect(await f.storage.listVoiceCleanup(accountId)).toEqual([]);
 expect(f.remove).not.toHaveBeenCalled();
});

test('recovery of an acknowledged voice in use stays ready and never resends it',async()=>{
 const removeAcknowledged=jest.fn(async()=>false);let durable:DurableVoice[]=[];
 const f=await setup({removeAcknowledged,listDurable:async()=>durable});
 await f.coordinator.enqueueVoice(discussionId,voice());
 await f.coordinator.reconcileMessages([voiceMessage()],f.coordinator.scope()!);
 durable=[voice()];await f.coordinator.scopeChanged();
 expect(f.coordinator.snapshot().ready).toBe(true);expect(f.coordinator.snapshot().failure).toBeNull();
 expect(f.coordinator.snapshot().pendingMessages).toEqual([]);
 expect(await f.storage.listVoiceCleanup(accountId)).toHaveLength(1);
 expect(f.post).not.toHaveBeenCalled();expect(f.remove).not.toHaveBeenCalled();
});

test('a failed voice still uses forced cleanup instead of the ACK playback exemption',async()=>{
 const removeAcknowledged=jest.fn(async()=>false);const f=await setup({removeAcknowledged});
 await f.coordinator.enqueueVoice(discussionId,voice());await f.storage.markFailed(operation(),'DISCUSSION_UNAVAILABLE');
 await f.coordinator.cleanupVoiceFiles();
 expect(f.remove).toHaveBeenCalledTimes(1);expect(removeAcknowledged).not.toHaveBeenCalled();
 expect(await f.storage.listVoiceCleanup(accountId)).toEqual([]);
});

test('an ACK committed while cleanup reads its jobs never forces removal of a playing voice',async()=>{
 const removeAcknowledged=jest.fn(async()=>false);const f=await setup({removeAcknowledged});
 await f.coordinator.enqueueVoice(discussionId,voice());
 const list=f.storage.listVoiceCleanup.bind(f.storage);
 jest.spyOn(f.storage,'listVoiceCleanup').mockImplementationOnce(async account=>{
   await f.storage.acknowledge(operation());
   return list(account);
 });
 await f.coordinator.cleanupVoiceFiles();
 expect(f.remove).not.toHaveBeenCalled();expect(removeAcknowledged).toHaveBeenCalledTimes(1);
 expect(await f.storage.listVoiceCleanup(accountId)).toHaveLength(1);
});

test('a slow voice cannot be overtaken by text in its lane while another discussion advances independently',async()=>{
 const f=await setup(),range=deferred<{base64:string;byteSize:number;sha256:string}>(),events:string[]=[];f.readRange.mockReturnValue(range.promise);
 f.post.mockImplementation(async(path,options)=>{
  if(path.endsWith('/voice-uploads'))return upload();
  if(path.includes('/chunks/'))return upload(null,[]);
  if(path.endsWith('/finalize')){events.push('voice');return upload(voiceMessage(),[]);}
  const id=path.includes(otherDiscussion)?otherDiscussion:discussionId;events.push(id===discussionId?'same-text':'other-text');return f.message(id,options.key!,(options.body as{content:string}).content);
 });
 await f.coordinator.enqueueVoice(discussionId,voice());await f.coordinator.enqueueText(discussionId,'After voice',operation(2));await f.coordinator.enqueueText(otherDiscussion,'Independent',operation(3));f.coordinator.setEnvironment(true,true);await tick();
 expect(events).toEqual(['other-text']);expect(f.readRange).toHaveBeenCalledTimes(1);
 range.resolve({base64:'T2dnUw==',byteSize:4,sha256:'b'.repeat(64)});await tick(20);
 expect(events).toEqual(['other-text','voice','same-text']);expect(f.coordinator.snapshot().pendingMessages).toEqual([]);expect(f.remove).toHaveBeenCalledTimes(1);
});

test('a future backoff in one discussion does not delay a new independent send or retry the first early',async()=>{
 const f=await setup(),start=Date.now(),deadline=start+60000;let firstAttempts=0;
 f.post.mockImplementation(async(path,options)=>{
  const id=path.includes(otherDiscussion)?otherDiscussion:discussionId;
  if(id===discussionId && ++firstAttempts===1)throw new ApiFailure('RATE_LIMITED',429,new Date(deadline).toISOString(),new Date(start).toISOString());
  return f.message(id,options.key!,(options.body as{content:string}).content);
 });
 await f.coordinator.enqueueText(discussionId,'Backoff lane',operation());f.coordinator.setEnvironment(true,true);await tick();
 expect(firstAttempts).toBe(1);expect((await f.storage.list(accountId))[0]).toMatchObject({state:'PENDING'});
 await tick(1000);await f.coordinator.enqueueText(otherDiscussion,'Independent now',operation(2));await tick();
 expect(Date.now()).toBe(start+1000);expect(firstAttempts).toBe(1);
 expect(f.post.mock.calls.filter(([path])=>path.includes(otherDiscussion))).toHaveLength(1);
 expect((await f.storage.list(accountId)).find(row=>row.operationId===operation(2))?.state).toBe('ACKNOWLEDGED');
 expect(f.coordinator.snapshot().pendingMessages).toEqual([expect.objectContaining({operationId:operation(),content:'Backoff lane'})]);
 await tick(58999);expect(Date.now()).toBe(deadline-1);expect(firstAttempts).toBe(1);
 await tick(1);expect(firstAttempts).toBe(2);expect(f.coordinator.snapshot().pendingMessages).toEqual([]);
});

test('a chunk whose ACK was lost resumes status/missing chunks using the same UUID without reuploading accepted data',async()=>{
 const f=await setup();let chunkAccepted=false,initCount=0,statusCount=0,chunks=0;
 f.post.mockImplementation(async(path,options)=>{
  if(path.endsWith('/voice-uploads')){initCount++;expect(options.key).toBe(operation());return upload();}
  if(path.includes('/chunks/')){chunks++;chunkAccepted=true;throw new ApiFailure('NETWORK_UNAVAILABLE');}
  if(path.endsWith('/finalize')){expect(options.key).toBe(operation());return upload(voiceMessage(),[]);}
  statusCount++;expect(chunkAccepted).toBe(true);return upload(null,[]);
 });
 await f.coordinator.enqueueVoice(discussionId,voice());f.coordinator.setEnvironment(true,true);await tick();
 expect(f.coordinator.snapshot().pendingMessages).toHaveLength(1);expect(f.remove).not.toHaveBeenCalled();await tick(5000);
 expect([initCount,statusCount,chunks]).toEqual([1,1,1]);expect(f.readRange).toHaveBeenCalledTimes(1);expect(f.remove).toHaveBeenCalledTimes(1);expect(f.coordinator.snapshot().pendingMessages).toEqual([]);expect((await f.storage.list(accountId))[0].state).toBe('ACKNOWLEDGED');
});

test('a native durable-write failure is never shown as a queued chat message',async()=>{
 const f=await setup();jest.spyOn(f.storage,'enqueueMessage').mockRejectedValueOnce(new Error('synthetic disk full'));
 await expect(f.coordinator.enqueueText(discussionId,'Keep in composer',operation())).rejects.toMatchObject({code:'LOCAL_STORAGE_UNAVAILABLE'});
 expect(f.coordinator.snapshot().pendingMessages).toEqual([]);expect(f.post).not.toHaveBeenCalled();expect(await f.storage.list(accountId)).toEqual([]);
});

test.each(['TEXT','VOICE'] as const)('a %s SQL commit with a lost local reply is recovered once with the same UUID and one server ACK',async kind=>{
 const f=await setup(),write=f.storage.enqueueMessage.bind(f.storage);
 jest.spyOn(f.storage,'enqueueMessage').mockImplementationOnce(async input=>{await write(input);throw new Error('synthetic committed reply lost');});
 if(kind==='VOICE')f.post.mockImplementation(async path=>path.endsWith('/voice-uploads')?upload():path.includes('/chunks/')?upload(null,[]):upload(voiceMessage(),[]));
 if(kind==='TEXT')await expect(f.coordinator.enqueueText(discussionId,'Committed once',operation())).resolves.toBeUndefined();
 else await expect(f.coordinator.enqueueVoice(discussionId,voice())).resolves.toBeUndefined();
 expect(await f.storage.list(accountId)).toHaveLength(1);
 expect(f.coordinator.snapshot().pendingMessages).toEqual([expect.objectContaining({operationId:operation(),kind})]);
 expect(f.post).not.toHaveBeenCalled();expect(f.remove).not.toHaveBeenCalled();
 f.coordinator.setEnvironment(true,true);await tick(60000);
 expect(f.confirmedMessage).toHaveBeenCalledTimes(1);expect(f.confirmedMessage.mock.calls[0][0].message).toMatchObject({operationId:operation(),kind});
 expect(f.coordinator.snapshot().pendingMessages).toEqual([]);expect((await f.storage.list(accountId))[0]).toMatchObject({operationId:operation(),state:'ACKNOWLEDGED'});
 const sends=kind==='TEXT'?f.post.mock.calls:f.post.mock.calls.filter(([path])=>path.endsWith('/finalize'));
 expect(sends).toHaveLength(1);expect(sends[0][1].key).toBe(operation());
});

test('an unreadable confirmation after an ambiguous commit does not invent a successful local save',async()=>{
 const f=await setup(),write=f.storage.enqueueMessage.bind(f.storage),read=jest.spyOn(f.storage,'list');
 jest.spyOn(f.storage,'enqueueMessage').mockImplementationOnce(async input=>{
  await write(input);read.mockRejectedValueOnce(new Error('synthetic verification unavailable'));throw new Error('synthetic committed reply lost');
 });
 await expect(f.coordinator.enqueueText(discussionId,'Unconfirmed commit',operation())).rejects.toMatchObject({code:'LOCAL_STORAGE_UNAVAILABLE'});
 expect(f.coordinator.snapshot().pendingMessages).toEqual([]);expect(f.post).not.toHaveBeenCalled();
 expect((await f.storage.list(accountId))[0]).toMatchObject({operationId:operation(),state:'PENDING',content:'Unconfirmed commit'});
});

test.each(['payload','scope','state'] as const)('a mismatched %s row cannot confirm an ambiguous commit',async corruption=>{
 const f=await setup(),write=f.storage.enqueueMessage.bind(f.storage),read=jest.spyOn(f.storage,'list');
 jest.spyOn(f.storage,'enqueueMessage').mockImplementationOnce(async input=>{
  const row=await write(input);
  read.mockResolvedValueOnce([{...row,...(corruption==='payload'?{content:'Different payload'}:corruption==='scope'?{coupleId:operation(80)}:{state:'FAILED' as const,content:null})}]);
  throw new Error('synthetic committed reply lost');
 });
 await expect(f.coordinator.enqueueText(discussionId,'Exact payload only',operation())).rejects.toMatchObject({code:'LOCAL_STORAGE_UNAVAILABLE'});
 expect(f.coordinator.snapshot().pendingMessages).toEqual([]);expect(f.post).not.toHaveBeenCalled();
});

test.each(['DISCUSSION_UNAVAILABLE','COUPLE_ACCESS_REVOKED'] as const)('a %s barrier during an ambiguous commit prevents late recovery from republishing it',async code=>{
 const f=await setup(),write=f.storage.enqueueMessage.bind(f.storage),written=deferred<void>(),reply=deferred<void>();
 jest.spyOn(f.storage,'enqueueMessage').mockImplementationOnce(async input=>{await write(input);written.resolve();await reply.promise;throw new Error('synthetic committed reply lost');});
 const enqueue=f.coordinator.enqueueText(discussionId,'Must remain purged',operation()).catch((error:unknown)=>error);
 await written.promise;const scope=f.coordinator.scope()!,revision=f.coordinator.revision();
 const observed:number[]=[];const unsubscribe=f.coordinator.subscribe(()=>observed.push(f.coordinator.snapshot().pendingMessages.length));
 const denied=f.coordinator.handleDiscussionFailure(new ApiFailure(code,code==='DISCUSSION_UNAVAILABLE'?404:403),discussionId,scope,revision);
 reply.resolve();expect(await enqueue).toMatchObject({code:'STALE_SESSION'});await denied;unsubscribe();
 expect(observed.every(count=>count===0)).toBe(true);expect(f.coordinator.snapshot().pendingMessages).toEqual([]);
 expect(await f.storage.list(accountId)).toEqual([]);expect(f.coordinator.allowsDiscussion(discussionId)).toBe(false);expect(f.post).not.toHaveBeenCalled();
});

test('cleanup failure after server acceptance retains a cleanup token, not a message awaiting resend',async()=>{
 const f=await setup();f.remove.mockRejectedValueOnce(new Error('synthetic unlink failure'));
 f.post.mockImplementation(async(path)=>path.endsWith('/voice-uploads')?upload():path.includes('/chunks/')?upload(null,[]):upload(voiceMessage(),[]));
 await f.coordinator.enqueueVoice(discussionId,voice());f.coordinator.setEnvironment(true,true);await tick();
 expect(f.coordinator.snapshot().pendingMessages).toEqual([]);expect((await f.storage.list(accountId))[0].state).toBe('ACKNOWLEDGED');expect(await f.storage.listVoiceCleanup(accountId)).toHaveLength(1);
 const requests=f.post.mock.calls.length;await f.coordinator.scopeChanged();await tick();
 expect(await f.storage.listVoiceCleanup(accountId)).toEqual([]);expect(f.post).toHaveBeenCalledTimes(requests);
});

test('malformed authenticated media is a permanent send failure and encrypted file cleanup, not endless network waiting',async()=>{
 const f=await setup();f.readRange.mockRejectedValueOnce(new Error('VOICE_INVALID_FILE'));f.post.mockResolvedValue(upload());
 await f.coordinator.enqueueVoice(discussionId,voice());f.coordinator.setEnvironment(true,true);await tick();
 expect((await f.storage.list(accountId))[0]).toMatchObject({state:'FAILED',voiceJson:null,lastError:'VOICE_INVALID'});expect(f.remove).toHaveBeenCalledTimes(1);expect(f.coordinator.snapshot().pendingMessages).toEqual([]);expect(f.coordinator.snapshot().failure).not.toBeNull();
});

test.each(['hash','length','base64'] as const)('an invalid native %s range is rejected permanently before uploading bytes',async corruption=>{
 const f=await setup();f.post.mockResolvedValue(upload());
 f.readRange.mockResolvedValueOnce({base64:corruption==='base64'?'!!!!': 'T2dnUw==',byteSize:corruption==='length'?3:4,sha256:corruption==='hash'?'c'.repeat(64):'b'.repeat(64)});
 await f.coordinator.enqueueVoice(discussionId,voice());f.coordinator.setEnvironment(true,true);await tick(60_000);
 expect((await f.storage.list(accountId))[0]).toMatchObject({state:'FAILED',voiceJson:null,lastError:'VOICE_INVALID'});
 expect(f.readRange).toHaveBeenCalledTimes(1);expect(f.post.mock.calls.filter(([path])=>path.includes('/chunks/'))).toHaveLength(0);
 expect(f.remove).toHaveBeenCalledTimes(1);expect(f.coordinator.snapshot().pendingMessages).toEqual([]);
});

test('generic preflight authorization refusal preserves the payload until explicit access recovery',async()=>{
 const f=await setup();f.readDiscussion.mockRejectedValue(new ApiFailure('REQUEST_FAILED',403));
 await f.coordinator.enqueueText(discussionId,'Not proven rejected',operation());f.coordinator.setEnvironment(true,true);await tick(60000);
 expect(f.post).not.toHaveBeenCalled();expect(f.readDiscussion).toHaveBeenCalledTimes(1);expect((await f.storage.list(accountId))[0]).toMatchObject({state:'PENDING',content:'Not proven rejected'});
 await f.coordinator.acceptBootstrap(bootstrap,0);await tick(60000);expect(f.readDiscussion).toHaveBeenCalledTimes(1);
 f.readDiscussion.mockImplementation(async(id)=>known(id));f.coordinator.resume();await tick();expect(f.post).toHaveBeenCalledTimes(1);expect(f.coordinator.snapshot().pendingMessages).toEqual([]);
});

test('revocation cancels encrypted native media even when the SQLite purge cannot commit',async()=>{
 const f=await setup();await f.coordinator.enqueueVoice(discussionId,voice());jest.spyOn(f.storage,'purgeDiscussion').mockRejectedValueOnce(new Error('synthetic disk-full commit'));
 await expect(f.coordinator.handleDiscussionFailure(new ApiFailure('DISCUSSION_UNAVAILABLE',404),discussionId,f.coordinator.scope(),f.coordinator.revision())).rejects.toThrow('synthetic disk-full commit');
 expect(f.purgeScope).toHaveBeenCalledWith({accountId,coupleId,discussionId});expect(f.coordinator.allowsDiscussion(discussionId)).toBe(false);expect(f.coordinator.snapshot().pendingMessages).toEqual([]);expect(f.post).not.toHaveBeenCalled();
});

test('logout attempts native account purge even when the SQL purge fails, keeping access paused',async()=>{
 const f=await setup();await f.coordinator.enqueueVoice(discussionId,voice());jest.spyOn(f.storage,'purgeAccount').mockRejectedValueOnce(new Error('synthetic disk-full account purge'));
 await expect(f.coordinator.purgeAccount(accountId)).rejects.toThrow('synthetic disk-full account purge');
 expect(f.purgeScope).toHaveBeenCalledWith({accountId});expect(f.coordinator.scope()).toBeNull();
 expect(f.coordinator.snapshot().pendingMessages).toEqual([]);expect(f.post).not.toHaveBeenCalled();
});

test('an in-flight hydration cannot republish a pending message after the thread barrier was installed',async()=>{
 const f=await setup();await f.coordinator.enqueueText(discussionId,'Must stay hidden',operation());
 const entries=await f.storage.list(accountId),waiting=deferred<typeof entries>();
 jest.spyOn(f.storage,'list').mockReturnValueOnce(waiting.promise);
 const published:number[]=[];const unsubscribe=f.coordinator.subscribe(()=>published.push(f.coordinator.snapshot().pendingMessages.length));
 const hydration=f.coordinator.scopeChanged();await Promise.resolve();await Promise.resolve();
 published.length=0;
 const refusal=f.coordinator.handleDiscussionFailure(new ApiFailure('DISCUSSION_UNAVAILABLE',404),discussionId,f.coordinator.scope(),f.coordinator.revision());
 waiting.resolve(entries);await Promise.all([hydration,refusal]);unsubscribe();
 expect(published.length).toBeGreaterThan(0);expect(published.every(count=>count===0)).toBe(true);
 expect(f.coordinator.snapshot().pendingMessages).toEqual([]);
});

test('a voice explicitly committed before a crash in SQL enqueue recovers once with its original UUID, never after ACK',async()=>{
 const native=jest.fn<Promise<DurableVoice[]>,[]>(async()=>[]);const f=await setup({listDurable:native});
 native.mockResolvedValue([voice()]);await f.coordinator.scopeChanged();
 expect(f.coordinator.snapshot().ready).toBe(true);expect(f.coordinator.snapshot().pendingMessages).toEqual([expect.objectContaining({operationId:operation(),kind:'VOICE'})]);
 await f.coordinator.scopeChanged();expect(await f.storage.list(accountId)).toHaveLength(1);expect(f.post).not.toHaveBeenCalled();
 await f.storage.acknowledge(operation());await f.coordinator.scopeChanged();
 expect(f.coordinator.snapshot().pendingMessages).toEqual([]);expect((await f.storage.list(accountId))[0].state).toBe('ACKNOWLEDGED');
 expect(f.remove).toHaveBeenCalled();expect(f.post).not.toHaveBeenCalled();
});

test('native enumeration is completed before the composer becomes ready, preserving recovered voice-before-text order',async()=>{
 const native=jest.fn<Promise<DurableVoice[]>,[]>(async()=>[]);const f=await setup({listDurable:native});
 const pending=deferred<DurableVoice[]>();native.mockReturnValueOnce(pending.promise);
 const recovery=f.coordinator.scopeChanged();expect(f.coordinator.snapshot().ready).toBe(false);
 pending.resolve([voice()]);await recovery;expect(f.coordinator.snapshot().ready).toBe(true);
 await f.coordinator.enqueueText(discussionId,'After recovered voice',operation(2));
 expect(f.coordinator.snapshot().pendingMessages.map(message=>message.kind)).toEqual(['VOICE','TEXT']);
});

test('a successful bootstrap cannot reopen chat sends after native recovery failed; successful recovery resumes automatically',async()=>{
 const native=jest.fn<Promise<DurableVoice[]>,[]>(async()=>[]);const f=await setup({listDurable:native});
 await f.coordinator.enqueueText(discussionId,'Wait for encrypted recovery',operation());
 native.mockRejectedValue(new Error('synthetic native storage unavailable'));
 await f.coordinator.scopeChanged();expect(f.coordinator.snapshot().ready).toBe(false);
 f.coordinator.setEnvironment(true,true);await tick(60000);
 await f.coordinator.acceptBootstrap(bootstrap,0);await tick(60000);
 expect(f.coordinator.snapshot().ready).toBe(false);expect(f.coordinator.snapshot().failure).not.toBeNull();
 expect(f.post).not.toHaveBeenCalled();expect(f.readDiscussion).not.toHaveBeenCalled();
 native.mockResolvedValue([]);await f.coordinator.scopeChanged();await tick();
 expect(f.coordinator.snapshot()).toMatchObject({ready:true,failure:null,pendingMessages:[]});
 expect(f.post).toHaveBeenCalledTimes(1);expect(f.confirmedMessage).toHaveBeenCalledTimes(1);
 expect((await f.storage.list(accountId))[0].state).toBe('ACKNOWLEDGED');
});

test('concurrent recovery checks stay closed until their shared native enumeration completes',async()=>{
 const native=jest.fn<Promise<DurableVoice[]>,[]>(async()=>[]);const f=await setup({listDurable:native});native.mockClear();
 const pending=deferred<DurableVoice[]>();native.mockReturnValueOnce(pending.promise);
 const first=f.coordinator.scopeChanged(),second=f.coordinator.scopeChanged();
 await f.coordinator.acceptBootstrap(bootstrap,0);
 expect(f.coordinator.snapshot().ready).toBe(false);expect(native).toHaveBeenCalledTimes(1);
 pending.resolve([]);await Promise.all([first,second]);
 expect(f.coordinator.snapshot()).toMatchObject({ready:true,failure:null});
});

test('a late recovery failure before account purge cannot block or contaminate a verified new revision',async()=>{
 const native=jest.fn<Promise<DurableVoice[]>,[]>(async()=>[]);const f=await setup({listDurable:native});
 const pending=deferred<DurableVoice[]>();native.mockReturnValueOnce(pending.promise);
 const old=f.coordinator.scopeChanged();
 await f.coordinator.purgeAccount(accountId);f.coordinator.resume();await tick();
 expect(f.coordinator.snapshot()).toMatchObject({ready:true,failure:null});
 pending.reject(new Error('late old native failure'));await old;
 expect(f.coordinator.snapshot()).toMatchObject({ready:true,failure:null});
});

test('an old SQL hydration failure after the purge barrier cannot publish a storage alert in that newer revision',async()=>{
 const native=jest.fn<Promise<DurableVoice[]>,[]>(async()=>[]);const f=await setup({listDurable:native});
 const pending=deferred<import('../src/features/outbox/storage').OutboxEntry[]>();
 const read=jest.spyOn(f.storage,'list').mockReturnValueOnce(pending.promise);
 const old=f.coordinator.scopeChanged();await tick();expect(read).toHaveBeenCalledTimes(1);
 const purging=f.coordinator.purgeAccount(accountId);
 const failures:(string|null)[]=[];const unsubscribe=f.coordinator.subscribe(()=>failures.push(f.coordinator.snapshot().failure));
 pending.reject(new Error('old SQL read failed after the new barrier'));
 await Promise.all([old,purging]);unsubscribe();
 expect(failures.every(failure=>failure===null)).toBe(true);
 expect(f.coordinator.snapshot()).toMatchObject({ready:false,failure:null,pendingMessages:[]});
});

test('logout counts a native release interrupted before SQL, deduplicates it after enqueue, and excludes an accepted operation',async()=>{
 const native=jest.fn<Promise<DurableVoice[]>,[]>(async()=>[]);const f=await setup({listDurable:native});native.mockResolvedValue([voice()]);
 expect(await f.coordinator.pendingCount(accountId)).toBe(1);
 await f.coordinator.enqueueVoice(discussionId,voice());expect(await f.coordinator.pendingCount(accountId)).toBe(1);
 await f.storage.acknowledge(operation());expect(await f.coordinator.pendingCount(accountId)).toBe(0);
});

test('a native committed descriptor for a denied thread cannot recreate a send',async()=>{
 const native=jest.fn<Promise<DurableVoice[]>,[]>(async()=>[]);const f=await setup({listDurable:native});
 await f.coordinator.handleDiscussionFailure(new ApiFailure('DISCUSSION_UNAVAILABLE',404),discussionId,f.coordinator.scope(),f.coordinator.revision());
 native.mockResolvedValue([voice()]);await f.coordinator.scopeChanged();
 expect(f.coordinator.snapshot().pendingMessages).toEqual([]);expect(f.remove).toHaveBeenCalledWith(expect.objectContaining({accountId,coupleId,discussionId}),voice().token);
 expect(f.post).not.toHaveBeenCalled();
});

test('a READY read begun before a canonical couple denial cannot restore its encrypted bootstrap',async()=>{
 const f=await setup();await f.coordinator.acceptBootstrap(bootstrap,0);
 expect(await f.storage.loadBootstrap(accountId)).toMatchObject({gate:'READY'});
 const response=deferred<Bootstrap>();const late=response.promise.then(value=>f.coordinator.acceptBootstrap(value,0));
 await f.coordinator.handleDiscussionFailure(new ApiFailure('COUPLE_ACCESS_REVOKED',403),discussionId,f.coordinator.scope(),f.coordinator.revision());
 expect(await f.storage.loadBootstrap(accountId)).toBeNull();
 response.resolve(bootstrap);await expect(late).rejects.toMatchObject({code:'STALE_SESSION'});
 expect(await f.storage.loadBootstrap(accountId)).toBeNull();
 await f.coordinator.scopeChanged();expect(f.coordinator.snapshot().ready).toBe(false);
 await expect(f.coordinator.enqueueNote('Cannot re-enable the revoked relationship')).rejects.toMatchObject({code:'STALE_SESSION'});
});

test('a canonical404 followed by a temporary closure failure purges fail-closed without a final alert, then resolves silently',async()=>{
 const f=await setup();await f.coordinator.enqueueText(discussionId,'Must not survive',operation());
 f.coordinator.setEnvironment(true,true);await tick();
 f.readClosure.mockRejectedValueOnce(new ApiFailure('SERVICE_UNAVAILABLE',503)).mockResolvedValue({coupleId,discussionId,serverNow:stamp(),closure:{state:'DELETED',consentVersion:1}});
 await f.coordinator.handleDiscussionFailure(new ApiFailure('DISCUSSION_UNAVAILABLE',404),discussionId,f.coordinator.scope(),f.coordinator.revision());
 expect(f.coordinator.allowsDiscussion(discussionId)).toBe(false);expect(f.coordinator.discussionWasClosed(discussionId)).toBe(false);
 expect(f.coordinator.checkingDiscussionClosure(discussionId)).toBe(true);expect(f.coordinator.snapshot().failure).toBeNull();
 expect(await f.storage.loadDiscussion(accountId,coupleId,discussionId)).toBeNull();expect(await f.storage.list(accountId)).toEqual([]);
 const posts=f.post.mock.calls.length;
 await f.coordinator.reconcileDiscussionClosures();
 expect(f.coordinator.discussionWasClosed(discussionId)).toBe(true);expect(f.coordinator.checkingDiscussionClosure(discussionId)).toBe(false);
 expect(f.coordinator.snapshot().failure).toBeNull();expect(f.post).toHaveBeenCalledTimes(posts);
 expect(f.coordinator.allowsDiscussion(otherDiscussion)).toBe(true);
});

test('a deferred cause check retains the useful refusal notice when REST proves the discussion was not closed',async()=>{
 const f=await setup();f.coordinator.setEnvironment(true,true);await tick();
 f.readClosure.mockRejectedValueOnce(new ApiFailure('NETWORK_UNAVAILABLE'));
 await f.coordinator.handleDiscussionFailure(new ApiFailure('DISCUSSION_UNAVAILABLE',404),discussionId,f.coordinator.scope(),f.coordinator.revision());
 expect(f.coordinator.snapshot().failure).toBeNull();expect(f.coordinator.checkingDiscussionClosure(discussionId)).toBe(true);
 await f.coordinator.reconcileDiscussionClosures();
 expect(f.coordinator.discussionWasClosed(discussionId)).toBe(false);expect(f.coordinator.checkingDiscussionClosure(discussionId)).toBe(false);
 expect(f.coordinator.snapshot().failure).toMatch(/Certains envois ne sont plus possibles/);
});
