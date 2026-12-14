package top.sushuheng.seekdeck;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.AtomicFile;
import org.json.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;
import static top.sushuheng.seekdeck.Transport.obj;

/** Opt-in, allowlisted diagnostic log. The no-backup file stores whole JSON lines. */
final class DiagnosticLog {
    static final int MAX_BYTES=1_000_000;
    // Allow the report header and compact in batches rather than rewrite the
    // entire journal for each new row after it reaches capacity.
    private static final int ROW_BUDGET=MAX_BYTES-512, COMPACT_HEADROOM=64*1024;
    static final Set<String> AREAS=words("app feature network web");
    static final Set<String> EVENTS=words("started completed failed cancelled response httpFailure transportFailure rejectedRequest scriptError unhandledRejection processTerminated streamFirstBytes streamStopped streamRecovery finished");
    static final Set<String> METHODS=words("GET POST DELETE PUT");
    static final Set<String> OPS=words("developerMode appForeground appBackground chat turnTitle webSearch speechToText textToSpeech fileUpload fileDelete chatNew chatOpen chatBranch chatRename chatDelete chatPin chatEdit chatRetry chatContinue chatResume historyImport historyExport historyClear searchSettings imageSettings documentSettings modelSettings settingsOpen codeRenderSettings attachmentAdd attachmentRemove attachmentRetry modelConnectionSave modelConnectionCatalog modelConnectionProbe providerSave magpieJoin magpieImageModels magpieImageRun providerBudget magpieBillingRead publicPricing androidTurnStart androidTurnEnd codePreviewShow codeArtifactShare codeArtifactCopyImage saveGeneratedImage exportGeneratedImage appUpdateCheck appUpdateDownload parseMinerUDocument prepareVisionFile pickAttachment chatSyncConnect chatSyncJournalList chatSyncGet chatSyncPut");
    static final Set<String> BRIDGE_OPS=words("chatSyncConnect chatSyncJournalList chatSyncGet chatSyncPut modelConnectionSave modelConnectionCatalog modelConnectionProbe providerSave magpieJoin magpieImageModels magpieImageRun providerBudget magpieBillingRead publicPricing androidTurnStart androidTurnEnd codePreviewShow codeArtifactShare codeArtifactCopyImage saveGeneratedImage exportGeneratedImage appUpdateCheck appUpdateDownload parseMinerUDocument prepareVisionFile pickAttachment");
    private static final Set<String> FEATURE_OPS=words("chatNew chatOpen chatBranch chatRename chatDelete chatPin chatEdit chatRetry chatContinue chatResume historyImport historyExport historyClear searchSettings imageSettings documentSettings modelSettings settingsOpen codeRenderSettings attachmentAdd attachmentRemove attachmentRetry");
    private static final Set<String> FEATURE_PHASES=words("started completed failed cancelled");
    private static final Set<String> DETAILS=words("bridgeCancelled serviceStopped replayPaused replayResumed replayMissing replayInvalidCursor replayBridgeFailed replayWriteFailed replayByteLimit responseByteLimit readOrConnectTimeout connectionFailed tlsFailed unexpectedEOF ioFailure internalFailure");
    private static final Set<String> RECOVERY=words("replayPaused replayResumed replayMissing replayInvalidCursor replayBridgeFailed");
    private static final String[] EXPORT_KEYS={"operation","method","status","elapsedMs","detail","trace","bytes","frames","lastDataAgoMs"};
    private static Set<String> words(String string){return Collections.unmodifiableSet(new HashSet<>(Arrays.asList(string.split(" "))));}

    private final SharedPreferences preferences;
    private final AtomicFile journal;
    private final ArrayDeque<Row> entries=new ArrayDeque<>();
    private boolean enabled, needsRewrite;
    private int generation, usedBytes, storedBytes;
    private long revision=new Random().nextInt(1_000_000_000)+1L;
    private int nextTrace=new Random().nextInt(500_000_000)+1;

    private static final class Row {
        final JSONObject object;
        final byte[] wire;
        final int budget;
        Row(JSONObject object){
            this.object=object;
            wire=(object.toString()+"\n").getBytes(StandardCharsets.UTF_8);
            budget=Math.max(wire.length,line(object).getBytes(StandardCharsets.UTF_8).length);
        }
    }
    private static DiagnosticLog processLog;
    static synchronized DiagnosticLog shared(Context context,boolean previousSetting){
        if(processLog==null)processLog=new DiagnosticLog(context,previousSetting);
        return processLog;
    }
    private DiagnosticLog(Context c, boolean previousSetting){
        this(c.getSharedPreferences("local_diagnostics",Context.MODE_PRIVATE),c.getNoBackupFilesDir(),previousSetting);
    }
    DiagnosticLog(SharedPreferences preferences,File directory,boolean previousSetting){
        this.preferences=preferences;
        journal=new AtomicFile(new File(directory,"shuheng-diagnostics-v2.jsonl"));
        enabled=preferences.getBoolean("enabled",previousSetting);
        boolean read=false;
        try(FileInputStream f=journal.openRead()){
            read=true;
            if(f.getChannel().size()>MAX_BYTES)needsRewrite=true;
            else try(BufferedReader in=new BufferedReader(new InputStreamReader(f,StandardCharsets.UTF_8))){
                String row;while((row=in.readLine())!=null){
                    try{
                        Row clean=decode(new JSONObject(row));
                        if(clean==null){needsRewrite=true;continue;}
                        if(!clean.object.toString().equals(row))needsRewrite=true;
                        addRow(clean);
                    }catch(JSONException malformed){needsRewrite=true;}
                }
                // Truncate a partial last line (readLine also returns EOF without newline).
                long expected=storedBytes;
                if(f.getChannel().size()!=expected)needsRewrite=true;
            }
        }catch(IOException ignored){if(read)needsRewrite=true;}
        if(!read){
            String raw=preferences.getString("entries","");
            if(raw!=null&&!raw.isEmpty()&&raw.getBytes(StandardCharsets.UTF_8).length<=MAX_BYTES)try{
                JSONArray old=new JSONArray(raw);
                for(int i=0;i<old.length();i++){
                    JSONObject row=old.optJSONObject(i);if(row==null)continue;
                    Row clean=decode(row);if(clean!=null)addRow(clean);
                }
            }catch(JSONException ignored){}
            if(preferences.contains("entries"))needsRewrite=true;
        }
        // After successful migration only one log copy remains. If storage is
        // unavailable the old data is untouched for a future startup retry.
        if(needsRewrite)rewrite();
        if(!needsRewrite&&preferences.contains("entries"))preferences.edit().remove("entries").commit();
    }
    private static Row decode(JSONObject row){
        JSONObject clean=safe(row.optLong("time"),row.optString("area"),row.optString("event"),row.optString("operation"),row.optString("method"),
            row.optInt("status"),row.optLong("elapsedMs",-1),row.optString("detail"),row.optInt("trace"),row.optLong("bytes",-1),row.optLong("frames",-1),row.optLong("lastDataAgoMs",-1));
        return clean==null?null:new Row(clean);
    }
    private static Long bounded(long n,long max){return n>=0&&n<=max?n:null;}
    private static JSONObject safe(long t,String area,String event,String op,String method,int status,long elapsed,String detail,int trace,long bytes,long frames,long last){
        if(t<=0||t>253402300799000L||!AREAS.contains(area)||!EVENTS.contains(event)||(!op.isEmpty()&&!OPS.contains(op)))return null;
        return obj("time",t,"area",area,"event",event,"operation",op.isEmpty()?null:op,"method",METHODS.contains(method)?method:null,
            "status",status>=100&&status<=599?status:null,"elapsedMs",bounded(elapsed,86_400_000),
            "detail",DETAILS.contains(detail)?detail:null,"trace",trace>0&&trace<=1_000_000_000?trace:null,
            "bytes",bounded(bytes,200_000_000),"frames",bounded(frames,1_000_000),"lastDataAgoMs",bounded(last,86_400_000));
    }
    private void addRow(Row row){
        if(usedBytes+row.budget>ROW_BUDGET){
            while(!entries.isEmpty()&&usedBytes+row.budget>ROW_BUDGET-COMPACT_HEADROOM){
                Row dropped=entries.removeFirst();usedBytes-=dropped.budget;storedBytes-=dropped.wire.length;
            }
            needsRewrite=true;
        }
        entries.addLast(row);usedBytes+=row.budget;storedBytes+=row.wire.length;
    }
    private void rewrite(){
        FileOutputStream out=null;
        try{
            out=journal.startWrite();
            for(Row row:entries)out.write(row.wire);
            journal.finishWrite(out);needsRewrite=false;
        }catch(IOException e){if(out!=null)journal.failWrite(out);needsRewrite=true;}
    }
    private void persist(Row row){
        if(needsRewrite){rewrite();return;}
        try(FileOutputStream out=new FileOutputStream(journal.getBaseFile(),true)){out.write(row.wire);}
        catch(IOException ignored){needsRewrite=true;}
    }
    synchronized JSONObject snapshot(long known){
        if(known==revision)return obj("enabled",enabled,"revision",revision,"storedBytes",enabled?storedBytes:0,"maxBytes",MAX_BYTES,"unchanged",true);
        JSONArray rows=new JSONArray();if(enabled)for(Row row:entries)try{
            // No mutable JSONObject from the recorder crosses the bridge.
            rows.put(new JSONObject(new String(row.wire,StandardCharsets.UTF_8)));
        }catch(JSONException ignored){}
        return obj("enabled",enabled,"entries",rows,"revision",revision,"storedBytes",enabled?storedBytes:0,"maxBytes",MAX_BYTES);
    }
    synchronized boolean setEnabled(boolean value){
        if(enabled!=value){
            generation++;revision++;
            enabled=value;
            preferences.edit().putBoolean("enabled",enabled).apply();
            if(value)add("app","completed","developerMode","",0,-1);
        }
        return true;
    }
    synchronized int ticket(){return enabled?generation:-1;}
    synchronized int networkTrace(){nextTrace=nextTrace>=1_000_000_000?1:nextTrace+1;return nextTrace;}
    synchronized boolean clear(){
        entries.clear();usedBytes=0;storedBytes=0;generation++;revision++;
        journal.delete();preferences.edit().remove("entries").commit();
        needsRewrite=false;return true;
    }
    synchronized void add(String area,String event,String operation){add(area,event,operation,"",0,-1);}
    synchronized void add(String area,String event,String operation,String method,int status,long elapsed){
        record(area,event,operation,method,status,elapsed,"",0,-1,-1,-1);
    }
    private void record(String area,String event,String operation,String method,int status,long elapsed,String detail,int trace,long bytes,long frames,long last){
        if(!enabled)return;
        JSONObject safe=safe(System.currentTimeMillis(),area,event,operation,method,status,elapsed,detail,trace,bytes,frames,last);
        if(safe==null)return;
        Row row=new Row(safe);
        addRow(row);persist(row);revision++;
    }
    synchronized void addIfCurrent(int token,String area,String event,String operation,String method,int status,long elapsed){
        if(token>=0&&token==generation)add(area,event,operation,method,status,elapsed);
    }
    synchronized void stream(int token,String event,String operation,String method,int status,long elapsed,String detail,int trace,long bytes,long frames,long last){
        if(token>=0&&token==generation)record("network",event,operation,method,status,elapsed,detail,trace,bytes,frames,last);
    }
    synchronized void recovery(String kind){if(RECOVERY.contains(kind))record("network","streamRecovery","chat","",0,-1,kind,0,-1,-1,-1);}
    void feature(String op,String phase){if(FEATURE_OPS.contains(op)&&FEATURE_PHASES.contains(phase))add("feature",phase,op);}
    void script(String kind){
        if("error".equals(kind))add("web","scriptError","");
        if("rejection".equals(kind))add("web","unhandledRejection","");
    }
    private static String line(JSONObject row){
        StringBuilder out=new StringBuilder();
        out.append(Instant.ofEpochMilli(row.optLong("time"))).append(' ').append(row.optString("area")).append('.').append(row.optString("event"));
        for(String k:EXPORT_KEYS)if(row.has(k))out.append(' ').append(k).append('=').append(row.optString(k));
        return out.append('\n').toString();
    }
    synchronized String exportText(){
        if(!enabled||entries.isEmpty())return null;
        StringBuilder out=new StringBuilder("ShuHeng Chat Android diagnostic log (API "+Build.VERSION.SDK_INT+")\nLocal structured events; no chat content, URLs or credentials.\n");
        for(Row row:entries)out.append(line(row.object));
        return out.toString();
    }
}
