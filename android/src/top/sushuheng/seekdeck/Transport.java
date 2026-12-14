package top.sushuheng.seekdeck;
import android.content.*;
import android.os.*;
import android.util.Base64;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Pattern;

final class Transport {
    static final ExecutorService pool=Executors.newFixedThreadPool(4);
    // Readbacks must not wait behind long provider requests on the network pool.
    static final ExecutorService replayReads=Executors.newSingleThreadExecutor();
    static final ConcurrentHashMap<String,HttpURLConnection> sockets=new ConcurrentHashMap<>();
    static final Set<String> active=ConcurrentHashMap.newKeySet();
    static final ConcurrentHashMap<String,String> cancelled=new ConcurrentHashMap<>();
    static final Set<String> turns=ConcurrentHashMap.newKeySet();
    static boolean wholeTurn(){return !turns.isEmpty();}
    static final int MAX=20*1024*1024;
    static JSONObject obj(Object... x){
        JSONObject o=new JSONObject();try{for(int i=0;i<x.length;i+=2)o.put((String)x[i],x[i+1]);}catch(JSONException e){throw new IllegalArgumentException(e);}return o;
    }
    static String base(String raw)throws Exception{
        String s=raw.trim();if(!s.contains("://"))s="https://"+s;
        URI u=new URI(s);if(!"https".equals(u.getScheme())||u.getHost()==null||u.getRawUserInfo()!=null||u.getRawQuery()!=null||u.getRawFragment()!=null
            ||!u.getRawPath().matches("(/[a-zA-Z0-9_.~-]*)*")||!u.normalize().getPath().equals(u.getPath()))throw new Exception("connection-invalid");
        return s.replaceAll("/+$","");
    }
    static String origin(String raw)throws Exception{
        URI u=new URI(base(raw));return u.getScheme()+"://"+u.getRawAuthority();
    }
    static String route(JSONObject c,String tail)throws Exception{
        String b=base(c.getString("base")).replaceFirst("/(chat/completions|messages|responses)$","");
        if(!new URI(b).getPath().isEmpty())return b+"/"+tail;
        return b+"/v1/"+tail;
    }
    // Same gateway root as iOS: retain any deployment prefix, not the model API suffix.
    static String magpieSearchRoute(String raw)throws Exception{
        URI u=new URI(base(raw));
        String path=u.getRawPath().replaceFirst("/(chat/completions|messages|responses)$","").replaceFirst("/v1$","");
        return u.getScheme()+"://"+u.getRawAuthority()+path+"/mcp/magpie/web-search";
    }
    static byte[] magpieSearchPayload(byte[] input)throws Exception{
        if(input.length>48000)throw new Exception("request-invalid");
        Object value=new JSONObject(new String(input,StandardCharsets.UTF_8)).opt("question");
        if(!(value instanceof String))throw new Exception("request-invalid");
        String question=(String)value;
        if(question.trim().isEmpty()||question.getBytes(StandardCharsets.UTF_8).length>32000)
            throw new Exception("request-invalid");
        return obj("jsonrpc","2.0","id",1,"method","tools/call",
            "params",obj("name","web_search","arguments",obj("query",question,"count",8)))
            .toString().getBytes(StandardCharsets.UTF_8);
    }
    static HttpURLConnection http(String url,String method)throws Exception{
        HttpURLConnection h=(HttpURLConnection)new URL(url).openConnection();
        h.setInstanceFollowRedirects(false);h.setConnectTimeout(25000);h.setReadTimeout(180000);
        h.setUseCaches(false);h.setRequestMethod(method);
        return h;
    }
    static void auth(HttpURLConnection h,String key,boolean anthropic){
        if(anthropic){h.setRequestProperty("anthropic-version","2023-06-01");if(!key.isEmpty())h.setRequestProperty("x-api-key",key);}
        else if(!key.isEmpty())h.setRequestProperty("Authorization","Bearer "+key);
    }
    static void json(HttpURLConnection h,JSONObject body)throws Exception{write(h,body.toString().getBytes(StandardCharsets.UTF_8),"application/json");}
    static void write(HttpURLConnection h,byte[] body,String type)throws Exception{
        if(body.length==0)return;h.setDoOutput(true);h.setRequestProperty("Content-Type",type);
        h.setFixedLengthStreamingMode(body.length);
        try(OutputStream out=h.getOutputStream()){out.write(body);}
    }
    static byte[] limited(InputStream in,int max)throws Exception{
        try(InputStream close=in;ByteArrayOutputStream out=new ByteArrayOutputStream()){
            byte[] b=new byte[16384];int n;while((n=in.read(b))!=-1){if(out.size()+n>max)throw new IOException();out.write(b,0,n);}return out.toByteArray();
        }
    }
    static JSONObject readObject(HttpURLConnection h,int max)throws Exception{
        try{int code=h.getResponseCode();if(code<200||code>=300)throw new Exception("http-"+code);
            return new JSONObject(new String(limited(h.getInputStream(),max),StandardCharsets.UTF_8));}
        finally{h.disconnect();}
    }
    static boolean valid(String id){return id.matches("[0-9a-fA-F-]{36}");}
    static File journal(Context c,String id){
        if(!valid(id))throw new IllegalArgumentException();
        File dir=new File(c.getNoBackupFilesDir(),"chat-streams");dir.mkdirs();
        return new File(dir,id+".stream");
    }
    static void prune(Context c){
        File[] fs=new File(c.getNoBackupFilesDir(),"chat-streams").listFiles();
        if(fs!=null)for(File f:fs)if(f.lastModified()<System.currentTimeMillis()-86400000L&&f.getName().endsWith(".stream")&&!active.contains(f.getName().replace(".stream","")))f.delete();
    }
    static JSONObject poll(Context c,String id,int cursor)throws Exception{
        if(!valid(id)||cursor<0)return obj("state","missing");
        File f=journal(c,id);if(!f.exists())return obj("state","missing");
        JSONArray events=new JSONArray();boolean terminal=false;
        synchronized(Transport.class){
            try(BufferedReader in=new BufferedReader(new InputStreamReader(new FileInputStream(f),StandardCharsets.UTF_8))){
                String l;int i=0;while((l=in.readLine())!=null){
                    if(i++<cursor)continue;
                    JSONObject event=new JSONObject(l);events.put(event);
                    if(event.optString("type").matches("end|error"))terminal=true;
                    if(events.length()>=32)break;
                }
                if(events.length()==0&&i<cursor)return obj("state","missing");
            }
            // The writer appends terminal frames under this same monitor. Do
            // not infer an interruption after unlocking between read and check.
            if(!terminal&&events.length()<32&&!active.contains(id)){
                events.put(obj("type","error","message","background-chat-interrupted"));terminal=true;
            }
        }
        return obj("state",terminal?"done":"running","cursor",cursor+events.length(),"events",events);
    }
    static void record(File f,JSONObject event)throws Exception{
        synchronized(Transport.class){
            if(!f.exists())throw new StreamFailure("replayWriteFailed");
            if(f.length()>32L*1024*1024)throw new StreamFailure("replayByteLimit");
            try(FileOutputStream out=new FileOutputStream(f,true)){out.write((event+"\n").getBytes(StandardCharsets.UTF_8));}
            catch(IOException failure){throw new StreamFailure("replayWriteFailed");}
        }
    }
    static void cancel(String id){cancel(id,"bridgeCancelled");}
    private static void cancel(String id,String reason){
        if(active.contains(id)){cancelled.putIfAbsent(id,reason);HttpURLConnection h=sockets.get(id);if(h!=null)h.disconnect();}
    }
    static void interrupt(){turns.clear();for(String id:active)cancel(id,"serviceStopped");}
    static void stopWhenIdle(Context c){
        if(!wholeTurn()&&active.isEmpty())c.stopService(new Intent(c,GenerationService.class));
    }
    private static final class StreamFailure extends IOException{
        final String reason;
        StreamFailure(String reason){this.reason=reason;}
    }
    private static String failureReason(Exception error){
        if(error instanceof StreamFailure)return ((StreamFailure)error).reason;
        if(error instanceof SocketTimeoutException)return "readOrConnectTimeout";
        if(error instanceof javax.net.ssl.SSLException)return "tlsFailed";
        if(error instanceof ConnectException||error instanceof UnknownHostException)return "connectionFailed";
        if(error instanceof EOFException)return "unexpectedEOF";
        return error instanceof IOException?"ioFailure":"internalFailure";
    }
    static void request(MainActivity ui,JSONObject q)throws Exception{
        String id=q.getString("id");
        String path=q.getString("route"), method=q.getString("method"), purpose=q.optString("purpose");
        if(!valid(id)||active.size()>=8||!q.optString("epoch").equals(ui.vault.epoch))throw new Exception("request-invalid");
        JSONObject t=q.optJSONObject("target");
        String binding=t==null?"deepseek":t.getString("connectionId");
        JSONObject c=ui.vault.config(binding);
        String model=t==null?"deepseek-flash":t.optString("modelId");
        String fmt=c.getString("format");
        boolean chat="/anthropic/v1/messages".equals(path)&&method.equals("POST");
        if(t!=null&&(!chat||!fmt.equals(q.optString("format"))))throw new Exception("request-invalid");
        boolean official=c.getString("kind").equals("official");
        String tail=fmt.equals("messages")?"messages":fmt.equals("responses")?"responses":"chat/completions";
        String url=official?Vault.OFFICIAL+"/anthropic/v1/messages":route(c,tail);
        boolean anthropic=official||fmt.equals("messages");
        String key=ui.vault.secret(binding);
        if(official&&key.isEmpty())throw new Exception("connection-key-required");
        String type=q.optString("contentType");
        if(!type.matches("[ -~]{0,255}"))throw new Exception("request-invalid");
        String base64=q.optString("body");if(base64.length()>28_000_000)throw new Exception("request-invalid");
        byte[] payload=Base64.decode(base64,Base64.NO_WRAP);
        if(!chat){
            if(t!=null||!purpose.equals("default")||!((method.equals("POST")&&path.matches("/v1/tools/(asr|tts)|/anthropic/v1/files"))||
                (method.equals("DELETE")&&path.matches("/anthropic/v1/files/[a-zA-Z0-9_-]+"))))throw new Exception("request-invalid");
            url=Vault.OFFICIAL+path;anthropic=path.startsWith("/anthropic/");
        }else if(purpose.equals("magpieSearch")){
            if(!c.getString("kind").equals("magpie")||key.isEmpty())throw new Exception("request-invalid");
            url=magpieSearchRoute(c.getString("base"));anthropic=false;
            payload=magpieSearchPayload(payload);
        }else if(purpose.equals("deepSeekSearch")){
            key=ui.vault.secret("deepseek");if(key.isEmpty())throw new Exception("connection-key-required");
            String question=new JSONObject(new String(payload,StandardCharsets.UTF_8)).getString("question");
            if(question.trim().isEmpty()||question.length()>32000)throw new Exception("request-invalid");
            url=Vault.OFFICIAL+"/anthropic/v1/messages";anthropic=true;
            payload=obj("model","deepseek-flash","stream",false,"max_tokens",256,"thinking",obj("type","disabled"),
                "tools",new JSONArray().put(obj("type","deepseek_web_search","name","deepseek_web_search")),
                "system","Always use deepseek_web_search to look up the user topic.",
                "messages",new JSONArray().put(obj("role","user","content",question))).toString().getBytes(StandardCharsets.UTF_8);
        }else {
            if(!model.matches("[a-zA-Z0-9][a-zA-Z0-9._/+:@-]{0,159}"))throw new Exception("request-invalid");
            JSONObject body=new JSONObject(new String(payload,StandardCharsets.UTF_8));body.put("model",model);
            payload=body.toString().getBytes(StandardCharsets.UTF_8);
        }
        if(chat)type="application/json";
        final boolean durable=chat&&purpose.equals("default")&&q.optBoolean("durableChat");
        final boolean beta=official&&q.optBoolean("filesBeta");
        final HttpURLConnection h=http(url,method);
        h.setRequestProperty("Accept",purpose.equals("magpieSearch")?"application/json, text/event-stream":chat?"text/event-stream, application/json":"*/*");
        auth(h,key,anthropic);if(beta)h.setRequestProperty("anthropic-beta","files-api-2025-04-14");
        if(purpose.equals("magpieSearch")){
            h.setRequestProperty("MCP-Protocol-Version","2025-06-18");
            h.setReadTimeout(60000);
        }
        if(purpose.equals("turnTitle")){h.setConnectTimeout(14000);h.setReadTimeout(22000);}
        final Context app=ui.getApplicationContext();
        final File log=durable?journal(app,id):null;
        if(!active.add(id))throw new Exception("request-invalid");
        if(durable){
            try{if(!log.createNewFile())throw new IOException();ui.startGeneration();}
            catch(Exception err){active.remove(id);throw err;}
        }
        final byte[] body=payload;final String ct=type;
        final String diagOp=purpose.equals("turnTitle")?"turnTitle":purpose.equals("deepSeekSearch")||purpose.equals("magpieSearch")?"webSearch":
            chat?"chat":path.endsWith("/asr")?"speechToText":path.endsWith("/tts")?"textToSpeech":method.equals("DELETE")?"fileDelete":"fileUpload";
        final int ticket=ui.diagnostics.ticket(),trace=ui.diagnostics.networkTrace();
        pool.execute(()->{
            sockets.put(id,h);
            int total=0,frames=0,status=0;
            long started=SystemClock.elapsedRealtime(),last=-1;
            ui.diagnostics.stream(ticket,"started",diagOp,method,0,-1,"",trace,-1,-1,-1);
            try{
                if(cancelled.containsKey(id))throw new InterruptedIOException();
                write(h,body,ct);
                status=h.getResponseCode();
                ui.diagnostics.stream(ticket,status>=300?"httpFailure":"response",diagOp,method,status,SystemClock.elapsedRealtime()-started,"",trace,-1,-1,-1);
                if(status>=300&&status<400)throw new IOException();
                send(ui,id,log,obj("type","response","status",status,"contentType",h.getContentType()));
                InputStream stream=status>=400?h.getErrorStream():h.getInputStream();
                if(stream!=null)try(InputStream in=stream){
                    byte[] buf=new byte[8192];int n;while((n=in.read(buf))!=-1){
                        if(n==0)continue;
                        last=SystemClock.elapsedRealtime();
                        if(frames==0&&durable)ui.diagnostics.stream(ticket,"streamFirstBytes",diagOp,method,status,last-started,"",trace,-1,-1,-1);
                        frames++;total+=n;
                        if(total>MAX)throw new StreamFailure("responseByteLimit");
                        if(cancelled.containsKey(id))throw new InterruptedIOException();
                        send(ui,id,log,obj("type","data","data",Base64.encodeToString(buf,0,n,Base64.NO_WRAP)));
                    }
                }
                send(ui,id,log,obj("type","end"));
                long now=SystemClock.elapsedRealtime();
                ui.diagnostics.stream(ticket,"finished",diagOp,method,status,now-started,"",trace,total,frames,last<0?-1:now-last);
            }catch(Exception e){
                long now=SystemClock.elapsedRealtime();
                String reason=cancelled.get(id);
                ui.diagnostics.stream(ticket,reason==null?"transportFailure":"cancelled",diagOp,method,status,now-started,
                    reason==null?failureReason(e):reason,trace,total,frames,last<0?-1:now-last);
                try{send(ui,id,log,obj("type","error","message",reason!=null?"请求已停止。":"网络请求中断。"));}catch(Exception ignored){}}
            finally{h.disconnect();sockets.remove(id);cancelled.remove(id);active.remove(id);stopWhenIdle(app);}
        });
    }
    private static void send(MainActivity ui,String id,File f,JSONObject event)throws Exception{
        event.put("id",id);if(f!=null)record(f,event);else ui.event(event);
    }
}
