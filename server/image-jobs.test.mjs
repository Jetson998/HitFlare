import test from "node:test";
import assert from "node:assert/strict";
import {mkdir,mkdtemp,readFile,rm} from "node:fs/promises";
import {join} from "node:path";
import {createHash,randomUUID} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {createApp} from "./index.mjs";
import {createGenerationStore} from "./generation-store.mjs";
import {createWorkspaceStore} from "./workspace-store.mjs";
import {png,testChannel,testKeyring} from "./serviceization-fixtures.mjs";
import {imageOutputRequest} from "./image-jobs.mjs";
import sharp from "sharp";

const channel={...testChannel,models:[{name:"gpt-image-2",capability:"image"}]};
const banana = "gemini-nano-banana-3";
const bananaImage = {candidates: [{content: {parts: [{text: "generated"}, {inlineData: {mimeType: "image/png", data: png.toString("base64")}}]}}], usageMetadata: {totalTokenCount: 12}};
function deferred(){let resolve,reject;const promise=new Promise((res,rej)=>{resolve=res;reject=rej;});return {promise,resolve,reject};}
async function lab(t,imageFetch,agentModel){
    const root=new URL("../.local/serviceization/",import.meta.url);await mkdir(root,{recursive:true});const dir=await mkdtemp(join(root.pathname,"image-jobs-"));
    const server=await createApp({dataDir:dir,keyring:testKeyring,imageFetch,agentModel});await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));const base=`http://127.0.0.1:${server.address().port}`;
    const db=new DatabaseSync(join(dir,"hitflare.sqlite"));
    for(const owner of ["bill","admin"])db.prepare("INSERT INTO users(id,tenant_id,email,username,password_salt,password_hash,role,status,created_at) VALUES(?,'default',?,?,'salt','hash',?,'active','2020-01-01')").run(owner,`${owner}@example.test`,owner,owner==="admin"?"admin":"user");
    for(const owner of ["bill","admin"])db.prepare("INSERT INTO sessions VALUES(?,?, '2020-01-01',?,?, 'default')").run(createHash("sha256").update(owner).digest("hex"),owner,new Date(Date.now()+86400000).toISOString(),owner);
    db.close();
    t.after(async()=>{server.closeAllConnections();if(server.listening)await new Promise(resolve=>server.close(resolve));await server.storageClosed;await rm(dir,{recursive:true,force:true});});
    const api=async(path,method="GET",body,owner="bill")=>{const response=await fetch(base+path,{method,signal:AbortSignal.timeout(8000),headers:{cookie:`hitflare_session=${owner}`,"x-hitflare-user":owner,...(body?{"content-type":body instanceof Uint8Array?"image/png":"application/json"}:{})},body:body instanceof Uint8Array?body:body?JSON.stringify(body):undefined});return {status:response.status,data:await response.json().catch(()=>({}))};};
    assert.equal((await api("/api/workspace/channels","POST",channel)).status,200);
    return {api,dir,server,base};
}
test("server image dispatch survives the browser response, cancel aborts, and a second dispatch does not call upstream again",async t=>{
    const upstream=[];
    const imageFetch=(url,options)=>{
        const pending=deferred();
        const abort=()=>pending.reject(Object.assign(new Error("aborted"),{name:"AbortError"}));
        if(options.signal?.aborted) abort(); else options.signal?.addEventListener("abort",abort,{once:true});
        const call={url,options,pending};upstream.push(call);return pending.promise.then(value=>new Response(JSON.stringify(value.body),{status:value.status||200,headers:{"content-type":"application/json","x-request-id":value.requestId||"req-image"}}));
    };
    const {api,dir,server}=await lab(t,imageFetch);
    const media=(await api("/api/workspace/media?kind=image","POST",png)).data.media;
    const created=(await api("/api/generations","POST",{clientRequestId:randomUUID(),kind:"image",channelId:channel.id,model:"gpt-image-2",prompt:"private-prompt-marker",requestedCount:1,params:{quality:"low",size:"1024x1024",systemPrompt:"private-system-marker"},references:[{id:"ref-1",name:"protein.png",type:"image/png",storageKey:media.id}]})).data.task;
    const first=await api(`/api/generations/${created.taskId}/dispatch`,"POST",{slotIndex:0,size:"1024x1024",quality:"low"});
    assert.equal(first.status,202);assert.equal(first.data.reused,false);
    for(let i=0;i<50 && !upstream.length;i++) await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(upstream.length,1);
    assert.equal(upstream[0].options.signal.aborted,false);
    assert.equal(upstream[0].url,"https://provider.example/v1/images/edits");
    const form=upstream[0].options.body;assert.equal(form.get("n"),"1");assert.equal(form.get("response_format"),null);assert.equal(form.get("output_format"),"png");
    assert.match(String(form.get("prompt")),/private-system-marker[\s\S]*参考图片编号：图片1[\s\S]*private-prompt-marker/);
    assert.equal(form.get("image") instanceof Blob,true);
    const waitUpstream=async count=>{for(let i=0;i<50 && upstream.length<count;i++) await new Promise(resolve=>setTimeout(resolve,10));assert.equal(upstream.length,count);};
    const again=await api(`/api/generations/${created.taskId}/dispatch`,"POST",{slotIndex:0,size:"1024x1024",quality:"low"});
    assert.equal(again.status,202);assert.equal(again.data.reused,true);assert.equal(again.data.call.callId,first.data.call.callId);assert.equal(upstream.length,1);
    upstream[0].pending.resolve({requestId:"req-held",body:{data:[{b64_json:png.toString("base64")}],usage:{total_tokens:3}}});
    let detail;for(let i=0;i<50;i++){detail=(await api(`/api/generations/${created.taskId}`)).data.task;if(detail.status==="succeeded")break;await new Promise(resolve=>setTimeout(resolve,10));}
    assert.equal(detail.status,"succeeded");assert.equal(detail.calls[0].executionMode,"server");assert.equal(detail.calls[0].reportSource,"server_observed");assert.equal(detail.calls[0].usage.total_tokens,3);assert.equal(detail.calls[0].usageSource,"server_observed");assert.equal(detail.outputs[0].saveStatus,"saved");
    const admin=await api(`/api/admin/request-logs?taskId=${created.taskId}`,"GET",null,"admin");
    const logged=JSON.stringify(admin.data);for(const marker of ["private-prompt-marker","private-system-marker",channel.apiKey])assert.equal(logged.includes(marker),false);
    assert.equal(admin.data.calls[0].executionMode,"server");assert.equal(admin.data.calls[0].upstreamRequestId,"req-held");
    const assets=await api("/api/workspace/assets");assert.equal(assets.data.assets.length,1);
    const generated=(await api("/api/generations","POST",{clientRequestId:randomUUID(),kind:"image",channelId:channel.id,model:"gpt-image-2",prompt:"text-only-private",requestedCount:1,params:{},references:[]})).data.task;
    const textCall=await api(`/api/generations/${generated.taskId}/dispatch`,"POST",{slotIndex:0});
    await waitUpstream(2);
    assert.equal(textCall.status,202);assert.equal(upstream.at(-1).url,"https://provider.example/v1/images/generations");
    assert.equal(JSON.parse(upstream.at(-1).options.body).n,1);assert.equal(JSON.parse(upstream.at(-1).options.body).response_format,undefined);
    const denied=(await api("/api/generations","POST",{clientRequestId:randomUUID(),kind:"image",channelId:channel.id,model:"gpt-image-2",prompt:"denied-private",requestedCount:1,params:{},references:[]})).data.task;
    const deniedDispatch=await api(`/api/generations/${denied.taskId}/dispatch`,"POST",{slotIndex:0});
    await waitUpstream(3);
    upstream.at(-1).pending.resolve({status:403,requestId:"req-403",body:{error:{code:"MODEL_DENIED",type:"permission_error",message:"denied-private synthetic-only-key"}}});
    let failed;for(let i=0;i<50;i++){failed=(await api(`/api/generations/${denied.taskId}`)).data.task;if(failed.calls[0].status==="failed")break;await new Promise(resolve=>setTimeout(resolve,10));}
    assert.equal(failed.calls[0].upstreamHttpStatus,403);assert.equal(failed.calls[0].upstreamErrorCode,"MODEL_DENIED");assert.equal(failed.calls[0].upstreamErrorType,"permission_error");assert.equal(failed.calls[0].upstreamRequestId,"req-403");
    const cancelled=(await api("/api/generations","POST",{clientRequestId:randomUUID(),kind:"image",channelId:channel.id,model:"gpt-image-2",prompt:"cancel-private",requestedCount:1,params:{},references:[]})).data.task;
    await api(`/api/generations/${cancelled.taskId}/dispatch`,"POST",{slotIndex:0});
    await waitUpstream(4);
    const pending=upstream.at(-1);
    assert.equal((await api(`/api/generations/${cancelled.taskId}/cancel`,"POST",{})).status,200);
    assert.equal(pending.options.signal.aborted,true);
    assert.equal((await api(`/api/generations/${cancelled.taskId}`)).data.task.calls[0].status,"cancelled");
    const orphan=(await api("/api/generations","POST",{clientRequestId:randomUUID(),kind:"image",channelId:channel.id,model:"gpt-image-2",prompt:"shutdown-private",requestedCount:1,params:{},references:[]})).data.task;
    await api(`/api/generations/${orphan.taskId}/dispatch`,"POST",{slotIndex:0});
    await waitUpstream(5);
    const browser=(await api(`/api/generations/${orphan.taskId}/calls`,"POST",{callId:randomUUID(),slotIndex:0})).status;
    assert.equal(browser,409);
    server.closeAllConnections();if(server.listening)await new Promise(resolve=>server.close(resolve));await server.storageClosed;
    let database=new DatabaseSync(join(dir,"hitflare-generations.sqlite"));
    const shutdown=JSON.parse(database.prepare("SELECT metadata_json FROM calls WHERE task_id=?").get(orphan.taskId).metadata_json);
    assert.equal(shutdown.status,"unknown");assert.equal(shutdown.appErrorCode,"TRANSPORT_ERROR");assert.notEqual(shutdown.status,"cancelled");
    database.prepare("UPDATE calls SET metadata_json=? WHERE task_id=?").run(JSON.stringify({...shutdown,status:"running",finishedAt:null}),orphan.taskId);
    database.close();
    const workspace=await createWorkspaceStore(dir,testKeyring);const store=await createGenerationStore(dir,workspace);
    assert.equal(store.detail("bill",orphan.taskId).calls[0].status,"unknown");
    store.close();workspace.close();
    assert.equal(deniedDispatch.status,202);
});

test("GIF pixel budget uses effective frames and preserves static size limits", () => {
    const limit = "总像素超限（已超过 8,294,400），请调整尺寸或帧数";
    for (const model of ["gpt-image-2.6-flare", "gpt-image-2.6-sunburst"]) {
        const gif = input => imageOutputRequest(model, {outputFormat:"gif", ...input});
        for (const input of [{size:"1024x1024"}, {size:"1024x1024", frameCount:"9"}, {size:"976x960"}, {size:"1024x1024", frameCount:"8"}, {size:"2880x2880", frameCount:"2"}]) {
            assert.throws(() => gif(input), error => error.status === 400 && error.message === limit);
        }
        for (const input of [{size:"512x512",frameCount:"7",frameDurationMs:"120"}, {size:"512x512",frameCount:""}, {size:"512x512",frameCount:"9"}, {size:"512x512",frameCount:"16"}, {size:"256x256",frameCount:"2"}, {size:"16x16",frameCount:"2"}, {size:"960x960"}, {size:"960x960",frameCount:"9"}, {size:"960x864",frameCount:"10"}, {size:"1024x1024",frameCount:"7"}, {}]) assert.doesNotThrow(() => gif(input));
        assert.equal(gif({size:"512x512",frameCount:"9",frameDurationMs:"200"}).frameCount, undefined);
        assert.equal(gif({size:"512x512",frameCount:"9",frameDurationMs:"200"}).frameDuration, undefined);
        for (const outputFormat of [undefined, "png", "jpeg", "webp"]) {
            for (const size of ["640x1024", "2880x2880"]) assert.doesNotThrow(() => imageOutputRequest(model, {outputFormat,size}));
            for (const size of ["512x512", "624x1024"]) assert.throws(() => imageOutputRequest(model, {outputFormat,size}), error => error.status === 400 && error.message === "图像总像素不能小于 655,360，请调整尺寸");
            assert.throws(() => imageOutputRequest(model, {outputFormat,size:"2896x2880"}), error => error.message === limit);
        }
        for (const input of [{frameCount:"0"}, {frameCount:"1"}, {frameCount:"17"}, {frameCount:"2.5"}, {frameDurationMs:"10"}, {frameDurationMs:"2010"}, {frameDurationMs:"25"}, {background:"transparent"}, {size:"0x512"}, {size:"-16x512"}, {size:"512.5x512"}, {size:"513x512"}, {size:"3856x1296"}, {size:"1024x256"}]) assert.throws(() => gif(input));
        assert.throws(() => imageOutputRequest(model, {outputFormat:"png",frameCount:"2"}), /帧参数仅用于 GIF/);
        assert.throws(() => imageOutputRequest(model, {outputFormat:"png",frameDurationMs:"120"}), /帧参数仅用于 GIF/);
    }
    for (const model of ["gpt-image-2", "gpt-image-2.5-flare", "gpt-image-2.5-sunburst"]) {
        for (const outputFormat of ["png", "jpeg", "webp"]) {
            assert.doesNotThrow(() => imageOutputRequest(model, {outputFormat,size:"640x1024"}));
            assert.throws(() => imageOutputRequest(model, {outputFormat,size:"624x1024"}), /655,360/);
        }
    }
    for (const model of ["gpt-image-2", "gpt-image-2.5-flare", "gpt-image-2.6-other"]) assert.throws(() => imageOutputRequest(model, {outputFormat:"gif",size:"512x512"}), /只支持 Image 2.6/);
});

test("GIF dispatch rejects before upstream and sends correct JSON/form fields, saves animated bytes and prefers URL", async t => {
    const rgba = Buffer.alloc(8 * 16 * 4);
    for (let i = 0; i < rgba.length; i += 4) { rgba[i < rgba.length / 2 ? i : i + 1] = 255; rgba[i + 3] = 255; }
    const gif = await sharp(rgba, {raw:{width:8,height:16,channels:4,pageHeight:8}}).gif({loop:0,delay:[100,100]}).toBuffer();
    assert.equal((await sharp(gif, {animated:true}).metadata()).pages, 2);
    const requests = [];
    const {api,base} = await lab(t, async (url, options) => {
        requests.push({url, options});
        if (options.method === "POST") return Response.json({data:[{url:"https://provider.example/result.gif", b64_json:png.toString("base64")}]});
        return new Response(gif, {headers:{"content-type":"image/gif"}});
    });
    const models = ["gpt-image-2", "gpt-image-2.6-flare", "gpt-image-2.6-sunburst"].map(name => ({name,capability:"image"}));
    assert.equal((await api("/api/workspace/channels", "POST", {...channel, models})).status, 200);
    const create = async (model, references = []) => {
        const response = await api("/api/generations", "POST", {clientRequestId:randomUUID(),kind:"image",channelId:channel.id,model,prompt:"synthetic animated test",requestedCount:1,params:{},references});
        assert.equal(response.status, 201); return response.data.task;
    };
    const task = await create("gpt-image-2.6-flare");
    const invalid = [{size:"1024x1024"}, {size:"1024x1024",frameCount:"9"}, {frameCount:"17"}, {frameDurationMs:"25"}, {background:"transparent"}, {outputFormat:"png",size:"512x512"}];
    for (const fields of invalid) {
        const response = await api(`/api/generations/${task.taskId}/dispatch`, "POST", {slotIndex:0,outputFormat:"gif",...fields});
        assert.equal(response.status, 400);
        if (fields.size === "1024x1024") assert.equal(response.data.error, "总像素超限（已超过 8,294,400），请调整尺寸或帧数");
        if (fields.outputFormat === "png") assert.equal(response.data.error, "图像总像素不能小于 655,360，请调整尺寸");
    }
    assert.equal(requests.length, 0);
    assert.equal((await api(`/api/generations/${task.taskId}`)).data.task.calls.length, 0);
    const wait = async id => {
        for (let i=0; i<100; i++) {
            const current = (await api(`/api/generations/${id}`)).data.task;
            if (current.status === "succeeded") return current;
            await new Promise(resolve => setTimeout(resolve, 10));
        }
        assert.fail("mock GIF task did not finish");
    };
    assert.equal((await api(`/api/generations/${task.taskId}/dispatch`, "POST", {slotIndex:0,outputFormat:"gif",size:"512x512",frameCount:"9",frameDurationMs:"200",quality:"max"})).status, 202);
    const done = await wait(task.taskId);
    const fields = JSON.parse(requests[0].options.body);
    assert.deepEqual(fields, {model:"gpt-image-2.6-flare",prompt:"synthetic animated test",n:1,output_format:"gif",quality:"max",size:"512x512"});
    const media = done.outputs[0].media;
    assert.equal(media.mimeType, "image/gif");
    const saved = await fetch(`${base}/api/workspace/media/${media.id}/content`, {headers:{cookie:"hitflare_session=bill"}});
    assert.equal(saved.status, 200);
    assert.equal(saved.headers.get("content-type"), "image/gif");
    assert.deepEqual(Buffer.from(await saved.arrayBuffer()), gif);
    assert.equal(media.bytes, gif.length);
    assert.equal(requests[1].url, "https://provider.example/result.gif");
    const custom = await create("gpt-image-2.6-flare");
    assert.equal((await api(`/api/generations/${custom.taskId}/dispatch`, "POST", {slotIndex:0,outputFormat:"gif",size:"512x512",frameCount:"7",frameDurationMs:"120"})).status, 202);
    await wait(custom.taskId);
    assert.deepEqual(JSON.parse(requests[2].options.body), {model:"gpt-image-2.6-flare",prompt:"synthetic animated test",n:1,output_format:"gif",size:"512x512",frame_count:7,frame_duration_ms:120});
    const reference = (await api("/api/workspace/media?kind=image", "POST", png)).data.media;
    const edit = await create("gpt-image-2.6-sunburst", [{id:"ref",name:"reference.png",type:"image/png",storageKey:reference.id}]);
    assert.equal((await api(`/api/generations/${edit.taskId}/dispatch`, "POST", {slotIndex:0,outputFormat:"gif",size:"512x512",frameCount:"7",frameDurationMs:"120"})).status, 202);
    await wait(edit.taskId);
    const edited = requests.find(request => request.url.endsWith("/images/edits"));
    assert.ok(edited);
    for (const [key, value] of Object.entries({model:"gpt-image-2.6-sunburst",n:"1",output_format:"gif",frame_count:"7",frame_duration_ms:"120",size:"512x512"})) assert.equal(edited.options.body.get(key), value);
    assert.ok(edited.options.body.get("image[]") instanceof Blob);
    assert.equal(edited.options.body.get("image"), null);
    for (const key of ["background", "response_format", "output_compression", "stream", "partial_images", "mask"]) assert.equal(edited.options.body.get(key), null);
    const legacy = await create("gpt-image-2");
    const before = requests.length;
    assert.equal((await api(`/api/generations/${legacy.taskId}/dispatch`, "POST", {slotIndex:0,outputFormat:"gif"})).status, 400);
    assert.equal(requests.length, before);
});

test("Agent rejects pixel violations before creating a generation and accepts small 2.6 GIFs", async t => {
    const requests = [];
    const agentModel = {configured:true, model:"test-model", generate:async () => ({type:"creative_plan",goal:"GIF 验收",prompt:"synthetic animated plan",references:[]})};
    const {api} = await lab(t, async (url, options) => {
        requests.push(JSON.parse(options.body));
        return Response.json({data:[{b64_json:png.toString("base64")}]});
    }, agentModel);
    const models = [{name:"test-model",capability:"text"},{name:"gpt-image-2.6-flare",capability:"image"}];
    assert.equal((await api("/api/workspace/channels", "POST", {...channel, models})).status, 200);
    const thread = (await api("/api/agent/threads", "POST", {})).data.thread;
    const sent = await api(`/api/agent/threads/${thread.id}/turns`, "POST", {requestId:randomUUID(),draftVersion:thread.draft.version,message:"GIF 验收",referenceIds:[],agent:{channelId:channel.id,model:"test-model"}});
    assert.equal(sent.status, 202);
    let card;
    for (let i=0; i<100 && !card; i++) {
        card = (await api(`/api/agent/threads/${thread.id}`)).data.thread.messages.find(item => item.content?.type === "creative_plan");
        if (!card) await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.ok(card);
    const path = `/api/agent/threads/${thread.id}/plans/${card.itemId}/generate`;
    const fields = {version:card.version,image:{channelId:channel.id,model:"gpt-image-2.6-flare"},outputFormat:"gif",size:"1024x1024"};
    const rejected = await api(path, "POST", fields);
    assert.equal(rejected.status, 400);
    assert.equal(rejected.data.error, "总像素超限（已超过 8,294,400），请调整尺寸或帧数");
    assert.equal((await api("/api/generations?kind=image")).data.tasks.length, 0);
    assert.equal(requests.length, 0);
    assert.equal((await api(`/api/agent/threads/${thread.id}`)).data.thread.messages.find(item => item.itemId === card.itemId).imageTask, undefined);
    for (const outputFormat of ["png", "jpeg", "webp"]) {
        const underflow = await api(path, "POST", {...fields,outputFormat,size:"512x512"});
        assert.equal(underflow.status, 400);
        assert.equal(underflow.data.error, "图像总像素不能小于 655,360，请调整尺寸");
        assert.equal((await api("/api/generations?kind=image")).data.tasks.length, 0);
        assert.equal(requests.length, 0);
    }
    const accepted = await api(path, "POST", {...fields,size:"512x512",frameCount:"7",frameDurationMs:"120"});
    assert.equal(accepted.status, 202);
    const task = accepted.data.thread.messages.find(item => item.itemId === card.itemId).imageTask;
    let current;
    for (let i=0; i<100; i++) {
        current = (await api(`/api/generations/${task.taskId}`)).data.task;
        if (current.status === "succeeded") break;
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(current.status, "succeeded");
    assert.equal((await api("/api/generations?kind=image")).data.tasks.length, 1);
    assert.deepEqual(requests, [{model:"gpt-image-2.6-flare",prompt:"synthetic animated plan",n:1,output_format:"gif",size:"512x512",frame_count:7,frame_duration_ms:120}]);
});

test("Banana image dispatch keeps video inputs on the task and retries on the server", async t => {
    const requests = [];
    const {api} = await lab(t, async (url, options) => {
        let body = options.body;
        if (typeof body !== "string") {
            const chunks = [];
            for await (const chunk of body) chunks.push(Buffer.from(chunk));
            body = Buffer.concat(chunks).toString("utf8");
            assert.equal(Number(options.headers["Content-Length"]), Buffer.byteLength(body));
        }
        requests.push({url, options, body: JSON.parse(body)});
        if (requests.length === 1) return Response.json({error: {status: "UNAVAILABLE", message: "Try again"}}, {status: 503});
        return Response.json(bananaImage, {headers: {"x-request-id": "req-banana"}});
    });
    assert.equal((await api("/api/workspace/channels", "POST", {...channel, models: [...channel.models, {name: banana, capability: "image"}]})).status, 200);
    const videoBytes = await readFile(new URL("./fixtures/serviceization/video.webm", import.meta.url));
    const stored = await api("/api/workspace/media?kind=video", "POST", videoBytes);
    assert.equal(stored.status, 201);
    const image = (await api("/api/workspace/media?kind=image", "POST", png)).data.media;
    const video = {storageKey: stored.data.media.id, name: "sample.webm"};
    const create = (overrides = {}) => api("/api/generations", "POST", {clientRequestId: randomUUID(), kind: "image", channelId: channel.id, model: banana, prompt: "video poster 香蕉", requestedCount: 1, params: {systemPrompt: "Keep the scene"}, references: [], ...overrides});
    assert.equal((await create({model: "gpt-image-2", video})).status, 400);
    assert.equal((await create({video: {storageKey: image.id}})).status, 415);
    assert.equal((await create({video: {uri: "http://127.0.0.1/video.mp4"}})).status, 400);
    const task = (await create({video, references: [{id: "reference", name: "picture.png", type: "image/png", storageKey: image.id}]})).data.task;
    const path = `/api/generations/${task.taskId}`;
    assert.equal((await api(`${path}/calls`, "POST", {slotIndex: 0, callId: randomUUID()})).status, 409);
    assert.equal((await api(`${path}/dispatch`, "POST", {slotIndex: 0, size: "1024x1024"})).status, 400);
    assert.equal(requests.length, 0);
    const params = {slotIndex: 0, size: "2k 16:9", background: "transparent"};
    assert.equal((await api(`${path}/dispatch`, "POST", params)).status, 202);
    const failed = await waitImageTask(api, path);
    assert.equal(failed.status, "failed");
    assert.equal(failed.calls[0].upstreamHttpStatus, 503);
    assert.deepEqual(failed.video, video);
    assert.equal((await api(`/api/workspace/media/${video.storageKey}`, "DELETE")).status, 409);
    assert.equal((await api(`${path}/dispatch`, "POST", {...params, retryOfCallId: failed.calls[0].callId})).status, 202);
    const done = await waitImageTask(api, path);
    assert.equal(done.status, "succeeded");
    assert.equal(done.calls[1].retryOfCallId, done.calls[0].callId);
    assert.equal(done.calls[1].executionMode, "server");
    assert.equal(done.calls[1].reportSource, "server_observed");
    assert.equal(done.calls[1].provider, "gemini");
    assert.equal(done.calls[1].usage.totalTokenCount, 12);
    assert.equal(done.outputs[0].media.mimeType, "image/png");
    assert.equal(requests.length, 2);
    const [first, retry] = requests;
    assert.deepEqual(retry.body, first.body);
    assert.equal(retry.url, `https://provider.example/v1/models/${banana}:generateContent`);
    assert.equal(retry.options.headers["x-goog-api-key"], channel.apiKey);
    assert.deepEqual(retry.body.generationConfig, {responseModalities: ["TEXT", "IMAGE"], imageConfig: {imageSize: "2K", aspectRatio: "16:9", background: "transparent"}});
    const [clip, reference, prompt] = retry.body.contents[0].parts;
    assert.deepEqual(clip, {inlineData: {mimeType: "video/webm", data: videoBytes.toString("base64")}});
    assert.deepEqual(reference, {inlineData: {mimeType: "image/png", data: png.toString("base64")}});
    assert.match(prompt.text, /参考图片编号.*图片1[\s\S]*video poster 香蕉/);
    assert.deepEqual(retry.body.systemInstruction, {parts: [{text: "Keep the scene"}]});

    const uri = "https://www.youtube.com/watch?v=UTdfxFyOQTI";
    const linked = (await create({video: {uri}})).data.task;
    const linkPath = `/api/generations/${linked.taskId}`;
    assert.equal((await api(`${linkPath}/dispatch`, "POST", {slotIndex: 0, size: "4k"})).status, 202);
    assert.equal((await waitImageTask(api, linkPath)).status, "succeeded");
    assert.deepEqual(requests.at(-1).body.contents[0].parts[0], {fileData: {fileUri: uri, mimeType: "video/mp4"}});
    assert.deepEqual(requests.at(-1).body.generationConfig.imageConfig, {imageSize: "4K"});
});

test("Agent Banana plan uses the same server image jobs with a Gemini channel", async t => {
    const requests = [];
    const model = {configured: true, model: "test-model", generate: async () => ({type: "creative_plan", goal: "Banana 验收", prompt: "mock poster", references: []})};
    const {api} = await lab(t, async (url, options) => {
        requests.push({url, body: JSON.parse(options.body)});
        return Response.json(bananaImage);
    }, model);
    await api("/api/workspace/channels", "POST", {...channel, models: [{name: "test-model", capability: "text"}]});
    for (const [id, baseUrl] of [["gemini-lab", "https://provider.example"], ["gemini-private", "http://127.0.0.1:9999"]]) {
        assert.equal((await api("/api/workspace/channels", "POST", {...channel, id, baseUrl, apiFormat: "gemini", models: [{name: banana, capability: "image"}]})).status, 200);
    }
    const thread = (await api("/api/agent/threads", "POST", {})).data.thread;
    assert.equal((await api(`/api/agent/threads/${thread.id}/turns`, "POST", {requestId: randomUUID(), draftVersion: thread.draft.version, message: "test plan", referenceIds: [], agent: {channelId: channel.id, model: "test-model"}})).status, 202);
    let card;
    for (let i = 0; i < 100 && !card; i++) {
        card = (await api(`/api/agent/threads/${thread.id}`)).data.thread.messages.find(item => item.content?.type === "creative_plan");
        if (!card) await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.ok(card);
    const path = `/api/agent/threads/${thread.id}/plans/${card.itemId}/generate`;
    const fields = {version: card.version, image: {channelId: "gemini-lab", model: banana}, size: "1:4"};
    assert.equal((await api(path, "POST", {...fields, image: {...fields.image, channelId: "gemini-private"}})).status, 403);
    assert.equal((await api("/api/generations?kind=image")).data.tasks.length, 0);
    assert.equal(requests.length, 0);
    const response = await api(path, "POST", fields);
    assert.equal(response.status, 202);
    const item = response.data.thread.messages.find(item => item.itemId === card.itemId);
    const done = await waitImageTask(api, `/api/generations/${item.imageTask.taskId}`);
    assert.equal(done.status, "succeeded");
    assert.equal(done.calls[0].executionMode, "server");
    assert.equal(done.calls[0].reportSource, "server_observed");
    assert.equal(done.outputs[0].saveStatus, "saved");
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, `https://provider.example/v1beta/models/${banana}:generateContent`);
    assert.deepEqual(requests[0].body.generationConfig.imageConfig, {aspectRatio: "1:4"});
});

async function waitImageTask(api, path) {
    for (let i = 0; i < 100; i++) {
        const {data: {task}} = await api(path);
        if (task.status !== "running") return task;
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail("image task did not finish");
}
