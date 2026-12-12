package top.sushuheng.seekdeck;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import org.json.*;
import java.time.Instant;
import java.util.*;
import static top.sushuheng.seekdeck.Transport.obj;

/** Local opt-in recorder. Only fixed event vocabulary and bounded numbers may be retained. */
final class DiagnosticLog {
    private static final int LIMIT=300, MAX_STORED=85000;
    static final Set<String> AREAS=words("app feature network web");
    static final Set<String> EVENTS=words("started completed failed cancelled response httpFailure transportFailure rejectedRequest scriptError unhandledRejection processTerminated");
    static final Set<String> METHODS=words("GET POST DELETE PUT");
    static final Set<String> OPS=words("developerMode appForeground appBackground chat turnTitle webSearch speechToText textToSpeech fileUpload fileDelete chatNew chatOpen chatBranch chatRename chatDelete chatPin chatEdit chatRetry chatContinue chatResume historyImport historyExport historyClear searchSettings imageSettings documentSettings modelSettings settingsOpen codeRenderSettings attachmentAdd attachmentRemove attachmentRetry modelConnectionSave modelConnectionCatalog modelConnectionProbe providerSave magpieJoin magpieImageModels magpieImageRun providerBudget magpieBillingRead publicPricing androidTurnStart androidTurnEnd codePreviewShow codeArtifactShare codeArtifactCopyImage saveGeneratedImage exportGeneratedImage appUpdateCheck appUpdateDownload parseMinerUDocument prepareVisionFile pickAttachment");
    static final Set<String> BRIDGE_OPS=words("chatSyncConnect chatSyncJournalList chatSyncGet chatSyncPut modelConnectionSave modelConnectionCatalog modelConnectionProbe providerSave magpieJoin magpieImageModels magpieImageRun providerBudget magpieBillingRead publicPricing androidTurnStart androidTurnEnd codePreviewShow codeArtifactShare codeArtifactCopyImage saveGeneratedImage exportGeneratedImage appUpdateCheck appUpdateDownload parseMinerUDocument prepareVisionFile pickAttachment");
    private static final Set<String> FEATURE_OPS=words("chatNew chatOpen chatBranch chatRename chatDelete chatPin chatEdit chatRetry chatContinue chatResume historyImport historyExport historyClear searchSettings imageSettings documentSettings modelSettings settingsOpen codeRenderSettings attachmentAdd attachmentRemove attachmentRetry");
    private static final Set<String> FEATURE_PHASES=words("started completed failed cancelled");
    private static Set<String> words(String string){return Collections.unmodifiableSet(new HashSet<>(Arrays.asList(string.split(" "))));}

    private final SharedPreferences preferences;
    private final ArrayDeque<JSONObject> entries=new ArrayDeque<>();
    private boolean enabled;
    private int generation;
    DiagnosticLog(Context c, boolean previousSetting){
        preferences=c.getSharedPreferences("local_diagnostics",Context.MODE_PRIVATE);
        enabled=preferences.getBoolean("enabled",previousSetting);
        String raw=preferences.getString("entries","");
        if(raw==null||raw.isEmpty()||raw.length()>MAX_STORED)return;
        try{
            JSONArray old=new JSONArray(raw);
            for(int i=Math.max(0,old.length()-LIMIT);i<old.length();i++){
                JSONObject row=old.optJSONObject(i);if(row==null)continue;
                JSONObject clean=safe(row.optLong("time"),row.optString("area"),row.optString("event"),row.optString("operation"),row.optString("method"),row.optInt("status"),row.optLong("elapsedMs",-1));
                if(clean!=null)entries.addLast(clean);
            }
        } catch(JSONException ignored){}
    }
    private static JSONObject safe(long t,String area,String event,String op,String method,int status,long elapsed){
        if(t<=0||t>253402300799000L||!AREAS.contains(area)||!EVENTS.contains(event)||(!op.isEmpty()&&!OPS.contains(op)))return null;
        return obj("time",t,"area",area,"event",event,
            "operation",op.isEmpty()?null:op,"method",METHODS.contains(method)?method:null,
            "status",status>=100&&status<=599?status:null,"elapsedMs",elapsed>=0&&elapsed<=86_400_000?elapsed:null);
    }
    private JSONArray copy(){return new JSONArray(new ArrayList<>(entries));}
    private void persist(){preferences.edit().putBoolean("enabled",enabled).putString("entries",copy().toString()).apply();}
    synchronized JSONObject snapshot(){return obj("enabled",enabled,"entries",copy());}
    synchronized boolean setEnabled(boolean value){
        if(enabled!=value){
            generation++;
            enabled=value;
            if(value)add("app","completed","developerMode","",0,-1);
            else persist();
        }
        return true;
    }
    synchronized int ticket(){return enabled?generation:-1;}
    synchronized boolean clear(){entries.clear();generation++;persist();return true;}
    synchronized void add(String area,String event,String operation){add(area,event,operation,"",0,-1);}
    synchronized void add(String area,String event,String operation,String method,int status,long elapsed){
        if(!enabled)return;
        JSONObject row=safe(System.currentTimeMillis(),area,event,operation,method,status,elapsed);
        if(row==null)return;
        if(entries.size()>=LIMIT)entries.removeFirst();
        entries.addLast(row);persist();
    }
    synchronized void addIfCurrent(int token,String area,String event,String operation,String method,int status,long elapsed){
        if(token>=0&&token==generation)add(area,event,operation,method,status,elapsed);
    }
    void feature(String op,String phase){if(FEATURE_OPS.contains(op)&&FEATURE_PHASES.contains(phase))add("feature",phase,op);}
    void script(String kind){
        if("error".equals(kind))add("web","scriptError","");
        if("rejection".equals(kind))add("web","unhandledRejection","");
    }
    synchronized String exportText(){
        if(!enabled||entries.isEmpty())return null;
        StringBuilder out=new StringBuilder("ShuHeng Chat Android diagnostic log (API "+Build.VERSION.SDK_INT+")\nLocal structured events; no chat content or credentials.\n");
        for(JSONObject row:entries){
            out.append(Instant.ofEpochMilli(row.optLong("time"))).append(' ').append(row.optString("area")).append('.').append(row.optString("event"));
            for(String k:new String[]{"operation","method","status","elapsedMs"})if(row.has(k))out.append(' ').append(k).append('=').append(row.optString(k));
            out.append('\n');
        }
        return out.toString();
    }
}
